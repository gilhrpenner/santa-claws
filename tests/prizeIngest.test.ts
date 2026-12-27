// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { slotTiers } from "../shared/machine";

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const product = "https://toys.example/stocking/mug";
const auth = { playerKey: "d".repeat(64) };
const drafts = { status: "pending" as const, paginationOpts: { numItems: 10, cursor: null } };
const response = (name: string, price: number, currency: string) =>
  Response.json({
    success: true,
    data: { json: { name, price, currency }, metadata: { statusCode: 200, sourceURL: product } },
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("no Firecrawl requests without a deployment key, upstream errors are sanitized", async () => {
  const t = convexTest(schema, modules);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response("private upstream detail", { status: 429 }));
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("FIRECRAWL_API_KEY", "");
  const pages = () => t.action(internal.prizeIngest.pages, { urls: [product] });
  await expect(pages()).rejects.toThrow("Set FIRECRAWL_API_KEY");
  expect(fetch).not.toHaveBeenCalled();
  vi.stubEnv("FIRECRAWL_API_KEY", "fixture");
  await expect(pages()).rejects.toThrow("Firecrawl request failed (429)");
  expect((await t.query(internal.prizes.list, drafts)).page).toEqual([]);
});

test("v2 search and pages extract one USD product, skip invalid prices, dedupe and require review", async () => {
  const t = convexTest(schema, modules);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        success: true,
        data: { web: [{ url: product, title: "Winter collection" }, { url: product }] },
      }),
    )
    .mockResolvedValueOnce(response("Star mug", 12.29, "USD"))
    .mockResolvedValueOnce(response("Star mug", 19.95, "USD"))
    .mockResolvedValueOnce(response("Wrong currency", 10, "CAD"))
    .mockResolvedValueOnce(response("Broken", -5, "USD"))
    .mockResolvedValueOnce(Response.json({ success: true, data: { json: {} } }));
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("FIRECRAWL_API_KEY", "fixture");
  const ids = await t.action(internal.prizeIngest.search, { phrase: "holiday mugs" });
  expect(fetch.mock.calls[0][0]).toBe("https://api.firecrawl.dev/v2/search");
  expect(JSON.parse(fetch.mock.calls[0][1].body).query).toBe("holiday mugs");
  expect(fetch.mock.calls[1][0]).toBe("https://api.firecrawl.dev/v2/scrape");
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    url: product,
    formats: [{ type: "json" }],
  });
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe("Bearer fixture");
  expect(
    await t.action(internal.prizeIngest.pages, {
      urls: [product, product + "2", product + "3", product + "4"],
    }),
  ).toEqual(ids);
  const { page } = await t.query(internal.prizes.list, drafts);
  expect(page).toHaveLength(1);
  expect(page[0]).toMatchObject({
    name: "Star mug",
    cents: 1229,
    tier: 1,
    color: "#d74450",
    shape: "mug",
    sourceUrl: product,
    checkedAt: expect.any(Number),
    status: "pending",
  });
  const id = ids[0];
  await t.mutation(internal.prizes.reject, { id });
  expect((await t.query(internal.prizes.list, drafts)).page).toHaveLength(0);
  await t.mutation(internal.prizes.edit, {
    id,
    name: "Lantern",
    shape: "box",
    color: "#5555bb",
    cents: 5000,
  });
  await t.mutation(internal.prizes.approve, { id });
  const approved = await t.query(internal.prizes.list, { ...drafts, status: "approved" });
  expect(approved.page[0]).toMatchObject({ name: "Lantern", tier: 2, cents: 5000 });
  await expect(t.mutation(internal.slots.publish)).rejects.toThrow("Need stock");
});

test("publish switches every slot, run, offer and feed together, never fills a gap with samples", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  const t = convexTest(schema, modules);
  await t.mutation(internal.slots.seedSamples);
  await t.mutation(internal.slots.seedSamples);
  const sample = (await t.query(internal.prizes.list, { ...drafts, status: "sample" })).page[0];
  await expect(t.mutation(internal.prizes.approve, { id: sample._id })).rejects.toThrow();
  await t.mutation(api.players.join, auth);
  const before = await t.mutation(api.turns.startTurn, auth);
  const log = [
    { kind: "hold" as const, level: 1, seq: 0 },
    { kind: "word" as const, word: "grab" as const, seq: 1 },
  ].map((event) => ({ ...event, tick: 0, yell: 1, player: 0, control: "keys" as const }));
  const finish = (turnId: typeof before.id) =>
    t.mutation(api.turns.finishSolo, { ...auth, turnId, log });
  expect(await finish(before.id)).toMatchObject({
    prize: { name: expect.stringMatching(/^Sample/) },
  });
  for (const cents of [4900, 5000, 50000, 250001, 10000]) {
    const id = await t.mutation(internal.prizes.submit, {
      name: "Fixture " + cents,
      sourceUrl: product + cents,
      cents,
      shape: "box",
      color: "#123456",
    });
    if (cents !== 10000) await t.mutation(internal.prizes.approve, { id });
  }
  await t.mutation(internal.slots.publish);
  await expect(t.mutation(internal.slots.seedSamples)).rejects.toThrow("Real pile");
  await vi.advanceTimersByTimeAsync(3100);
  await t.finishInProgressScheduledFunctions();
  const live = await t.query(api.slots.live, auth);
  expect(live).toMatchObject({
    sample: false,
    grabs: [],
    filled: Array(slotTiers.length).fill(true),
  });
  const next = await t.mutation(api.turns.startTurn, auth);
  expect(next).toMatchObject({ canes: 9, haul: 0, decision: null });
  expect(next.id).not.toBe(before.id);
  expect(await finish(next.id)).toMatchObject({ prize: { name: "Fixture 4900" }, offer: null });
  await expect(t.mutation(api.turns.startRisk, { ...auth, turnId: next.id })).rejects.toThrow(
    "No upgrade",
  );
});
