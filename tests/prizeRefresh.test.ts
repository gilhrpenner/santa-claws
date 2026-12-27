// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import crons from "../convex/crons";
import { DAILY_CREDITS, suitable, trusted } from "../convex/prizes";
import schema from "../convex/schema";
import { firstTarget, grab } from "./soloFixture";

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const alice = { playerKey: "a".repeat(64) };
const bob = { playerKey: "b".repeat(64) };
const shop = "https://www.uncommongoods.com/product/";
const HOUR = 3_600_000;

type Page = { name?: string; price?: number; currency?: string; url?: string; status?: number };
/** A fake Firecrawl. Pages are looked up by address, and anything else is a dead link. */
function firecrawl(pages: Record<string, Page | number>, hits: string[] | number = []) {
  const calls: { endpoint: string; body: any }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (address: string, init: { body: string }) => {
      const endpoint = address.split("/").pop()!;
      const body = JSON.parse(init.body);
      calls.push({ endpoint, body });
      if (endpoint === "search")
        return typeof hits === "number"
          ? new Response("private detail", { status: hits })
          : Response.json({ success: true, data: { web: hits.map((url) => ({ url, title: "Gift" })) } });
      const page = pages[body.url] ?? { status: 404 };
      if (typeof page === "number") return new Response("private detail", { status: page });
      const { url = body.url, status = 200, currency = "USD", ...product } = page;
      const passed = { singleProduct: true, familyFriendly: true, funGift: true };
      const json = { ...passed, currency, ...product };
      const rawHtml = '<script type="application/ld+json">' + JSON.stringify({
        "@type": "Product", name: product.name, offers: { priceCurrency: currency, price: product.price },
      }) + "</script>";
      return Response.json({ success: true, data: { ...(body.formats[0] === "rawHtml" ? { rawHtml } : { json }), metadata: { statusCode: status, url } } });
    }),
  );
  return calls;
}

async function setup(perTier = 5, enabled = true) {
  const t = convexTest(schema, modules);
  const add = async (name: string, cents: number) => {
    const args = { name, cents, sourceUrl: shop + name.replaceAll(" ", "-") };
    const id = await t.mutation(internal.prizes.submit, { ...args, shape: "box", color: "#123456" });
    await t.mutation(internal.prizes.approve, { id });
    return id;
  };
  const ids: Id<"prizes">[][] = [];
  for (const [tier, base] of [2000, 10000, 100000, 300000].entries()) {
    ids.push([]);
    for (let i = 0; i < perTier; i++) ids[tier].push(await add(`Thing ${tier + 1} ${i}`, base + i));
  }
  await t.mutation(internal.slots.publish);
  if (enabled) await t.mutation(internal.prizes.configure, { enabled: true });
  const get = (id: Id<"prizes">) => t.run((ctx) => ctx.db.get("prizes", id));
  const slots = () => t.run((ctx) => ctx.db.query("slots").collect());
  const hourly = () => t.action(internal.prizeIngest.hourly);
  /** Makes these the only products due a price check. */
  const only = (...due: Id<"prizes">[]) =>
    t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("prizes").collect())
        await ctx.db.patch("prizes", _id, { attemptedAt: due.includes(_id) ? 0 : Date.now() });
    });
  const all = () => t.run((ctx) => ctx.db.query("prizes").collect());
  return { t, add, ids, get, slots, hourly, only, all };
}
const at = (name: string) => shop + name.replaceAll(" ", "-");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-27T01:00Z"));
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("FIRECRAWL_API_KEY", "fixture");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("the cron runs hourly", () => {
  expect(Object.values(crons.crons)).toMatchObject([
    { name: "prizeIngest:hourly", schedule: { type: "hourly" } },
  ]);
});

test("spends nothing until it has both a key and the switch", async () => {
  const { t, hourly } = await setup(1, false);
  const calls = firecrawl({});
  expect(await hourly()).toBeNull();
  await t.mutation(internal.prizes.configure, { enabled: true });
  vi.stubEnv("FIRECRAWL_API_KEY", "");
  expect(await hourly()).toBeNull();
  expect(calls).toEqual([]);
  vi.stubEnv("FIRECRAWL_API_KEY", "fixture");
  expect(await hourly()).not.toBeNull();
  expect(calls.length).toBeGreaterThan(0);
});

test("hourly price reads and one allowlisted discovery per UTC day stay within budget", async () => {
  const { t, hourly } = await setup();
  const hits = Array.from({ length: 10 }, (_, i) => at("New toy " + i));
  const calls = firecrawl({}, hits);
  await hourly();
  expect(calls.map((c) => c.endpoint)).toEqual(["scrape", "search", "scrape"]);
  expect(calls[1].body.includeDomains).toContain("uncommongoods.com");
  expect(calls[0].body.formats).toEqual(["rawHtml"]);
  await hourly();
  expect(calls.map((c) => c.endpoint)).toEqual(["scrape", "search", "scrape", "scrape"]);
  const tried = calls.filter((c) => c.endpoint === "scrape").map((c) => c.body.url);
  expect(new Set(tried).size).toBe(tried.length);
  for (let i = 0; i < 100; i++) await hourly();
  const status = await t.query(internal.prizes.refreshStatus);
  expect(status!.credits).toBeLessThanOrEqual(DAILY_CREDITS);
  const spent = calls.length;
  expect(await hourly()).toBeNull();
  expect(calls).toHaveLength(spent);
  vi.setSystemTime(Date.now() + 24 * HOUR);
  expect(await hourly()).not.toBeNull();
});

test("overlapping runs cannot both spend, and a crashed one expires", async () => {
  const { t } = await setup();
  expect(await t.mutation(internal.prizes.claimRun)).not.toBeNull();
  expect(await t.mutation(internal.prizes.claimRun)).toBeNull();
  vi.setSystemTime(Date.now() + HOUR);
  expect(await t.mutation(internal.prizes.claimRun)).not.toBeNull();
});

test("a refresh changes the price and nothing a reviewer or player can see", async () => {
  const { ids, get, hourly, only, slots } = await setup();
  const [id] = ids[0];
  await only(id);
  const before = [await get(id), await slots()] as const;
  firecrawl({ [at("Thing 1 0")]: { name: "Thing 1 0 deluxe", price: 25.5 } });
  expect(await hourly()).toMatchObject({ confirmed: 1, unconfirmed: 0, error: null });
  expect(await get(id)).toMatchObject({
    name: before[0]!.name,
    color: before[0]!.color,
    cents: 2550,
    status: "approved",
    failures: 0,
  });
  expect(await slots()).toEqual(before[1]);
});

test.each([
  ["a wild jump", { name: "Thing 1 0", price: 45 }],
  ["another product", { name: "Garden hose", price: 20 }],
  ["another site", { name: "Thing 1 0", price: 21, url: "https://elsewhere.example/product/1" }],
  ["a dead page", { status: 404, name: "Thing 1 0", price: 21 }],
])("%s keeps the last good price", async (_, page) => {
  const { ids, get, hourly, only } = await setup();
  await only(ids[0][0]);
  firecrawl({ [at("Thing 1 0")]: page });
  expect(await hourly()).toMatchObject({ confirmed: 0, unconfirmed: 1, error: null });
  expect(await get(ids[0][0])).toMatchObject({ cents: 2000, status: "approved", failures: 1 });
});

test.each([408, { currency: "CAD", price: 34, name: "Thing 1 0" }, { status: 403 }, { status: 429 }])("a blocked page (%o) never counts against it", async (page) => {
  const { ids, get, hourly, only } = await setup();
  firecrawl({ [at("Thing 1 0")]: page });
  for (let i = 0; i < 4; i++) {
    await only(ids[0][0]);
    expect(await hourly()).toMatchObject({ unconfirmed: 0, blocked: 1, error: null });
  }
  const item = await get(ids[0][0]);
  expect(item).toMatchObject({ cents: 2000, status: "approved" });
  expect(item!.failures).toBeUndefined();
});

test("a retired product can be restored by review", async () => {
  const { t, ids, get } = await setup();
  const id = ids[0][0];
  await t.run((ctx) => ctx.db.patch("prizes", id, { status: "retired", failures: 3 }));
  await t.mutation(internal.prizes.edit, { id });
  await t.mutation(internal.prizes.approve, { id });
  expect(await get(id)).toMatchObject({ name: "Thing 1 0", status: "approved" });
  expect((await get(id))!.failures).toBeUndefined();
});

test("three failed checks retire a product, but never thin a tier below three", async () => {
  const { ids, all, get, hourly, only } = await setup();
  firecrawl({});
  for (const id of ids[0]) {
    for (let i = 0; i < 3; i++) {
      await only(id);
      await hourly();
    }
  }
  const status = await Promise.all(ids[0].map(async (id) => (await get(id))!.status));
  expect(status).toEqual(["retired", "retired", "approved", "approved", "approved"]);
  expect((await all()).filter((p) => p.tier === 1 && p.status === "approved")).toHaveLength(3);
});

test("a player aiming at a retired or repriced present still catches one from its tier", async () => {
  const { t, ids, slots, hourly, only } = await setup();
  await t.mutation(api.players.join, alice);
  const turn = await t.mutation(api.turns.startTurn, alice);
  const before = await slots();
  expect(before[firstTarget].prizeId).toBe(ids[0][0]);
  firecrawl({});
  for (let i = 0; i < 3; i++) {
    await only(ids[0][0]);
    await hourly();
  }
  // Another moves up a tier: $20.01 to $40, then to $60.
  for (const price of [40, 60]) {
    await only(ids[0][1]);
    firecrawl({ [at("Thing 1 1")]: { name: "Thing 1 1", price } });
    expect(await hourly()).toMatchObject({ confirmed: 1 });
  }
  const after = await slots();
  expect(after.map((s) => [s.generation, s.restockAt, !!s.prizeId])).toEqual(
    before.map((s) => [s.generation, s.restockAt, !!s.prizeId]),
  );
  expect(after.some((s) => [ids[0][0], ids[0][1]].includes(s.prizeId!))).toBe(false);
  vi.setSystemTime(Date.now() + 1000);
  const result = await t.mutation(api.turns.finishSolo, { ...alice, turnId: turn.id, log: grab() });
  expect(result).toMatchObject({
    status: "caught",
    prize: { name: "Thing 1 2", listingUrl: at("Thing 1 2") },
  });
});

test.each([401, 402, 429, 500])("a Firecrawl %i stops the run and leaves stock alone", async (code) => {
  const { all, hourly, only, ids } = await setup();
  await only(ids[0][0], ids[0][1]);
  const calls = firecrawl({ [at("Thing 1 0")]: code, [at("Thing 1 1")]: code });
  expect(await hourly()).toEqual({
    confirmed: 0,
    unconfirmed: 0,
    blocked: 0,
    discovery: "not reached",
    error: `Firecrawl request failed (${code})`,
  });
  expect(calls).toHaveLength(1);
  expect((await all()).every((p) => p.status === "approved" && !p.failures)).toBe(true);
});

test("a good find goes live once, linked and ready to draw", async () => {
  const { t, all, hourly, only } = await setup();
  await only();
  const url = at("giant bear");
  firecrawl({ [url]: { name: "Giant Teddy Bear", price: 199.95 } }, [url + "?utm_source=x"]);
  expect(await hourly()).toMatchObject({ discovery: "added" });
  const found = (await all()).find((p) => p.name === "Giant Teddy Bear");
  expect(found).toMatchObject({ sourceUrl: url, cents: 19995, tier: 2, shape: "plush", auto: true, status: "approved" });
  vi.setSystemTime(Date.now() + 24 * HOUR);
  await only();
  expect(await hourly()).toMatchObject({ discovery: "nothing new" });
  // The same product at a second address.
  firecrawl({ [at("bear-2")]: { name: "Teddy bear, giant", price: 199.95 } }, [at("bear-2")]);
  vi.setSystemTime(Date.now() + 24 * HOUR);
  await only();
  expect(await hourly()).toMatchObject({ discovery: "duplicate" });
  await t.mutation(internal.prizes.configure, { enabled: true, autoApprove: false });
  firecrawl({ [at("mug")]: { name: "Bathtub mug", price: 30 } }, [at("mug")]);
  vi.setSystemTime(Date.now() + 24 * HOUR);
  await only();
  expect(await hourly()).toMatchObject({ discovery: "sent to review" });
  expect((await all()).find((p) => p.name === "Bathtub mug")!.status).toBe("pending");
});

test("unsafe, implausible, foreign and off-list finds never reach the catalogue", async () => {
  const { all, hourly, only } = await setup();
  await only();
  const count = (await all()).length;
  const cases: [Page & Record<string, unknown>, string][] = [
    [{ name: "Replica pistol", price: 30 }, "unsuitable"],
    [{ name: "Odd thing", price: 30, familyFriendly: false }, "unsuitable"],
    [{ name: "Plain sock", price: 30, funGift: false }, "unsuitable"],
    [{ name: "Whole range", price: 30, singleProduct: undefined }, "unsuitable"],
    [{ name: "Sticker", price: 1 }, "implausible price"],
    [{ name: "Yacht", price: 900000 }, "implausible price"],
    [{ name: "Euro toy", price: 30, currency: "EUR" }, "no clear USD price"],
    [{ name: "Moved toy", price: 30, url: "https://evil.example/product/1" }, "untrusted page"],
  ];
  firecrawl({}, ["https://evil.example/product/1"]);
  expect((await hourly())!.discovery).toBe("no trusted hits (0 of 1)");
  for (const [i, [page, reason]] of cases.entries()) {
    vi.setSystemTime(Date.now() + 24 * HOUR);
    await only();
    firecrawl({ [at("case" + i)]: page }, ["https://evil.example/product/1", at("case" + i)]);
    expect((await hourly())!.discovery, page.name).toBe(reason);
  }
  expect(await all()).toHaveLength(count);
});

test("only product pages at listed shops are trusted", () => {
  for (const url of [shop + "x", "https://www.bestbuy.com/site/a/123.p", "https://mcphee.com/products/x"])
    expect(trusted(url), url).toBe(true);
  for (const url of [
    "http://www.uncommongoods.com/product/x",
    "https://uncommongoods.com.evil.example/product/x",
    "https://user@uncommongoods.com/product/x",
    "https://uncommongoods.com:8443/product/x",
    "https://uncommongoods.com/gifts/funny",
    "javascript:alert(1)",
    "nonsense",
  ])
    expect(trusted(url), url).toBe(false);
  expect(suitable("Giant 6′ Gummy Bear™")).toBe(true);
  for (const name of ["Toy <b>", "See http://x.co", "Gift card", "Whiskey stones"])
    expect(suitable(name), name).toBe(false);
});

test("a new game deals from the cache without a request or disturbing another pilot", async () => {
  const { t, ids, slots } = await setup();
  const calls = firecrawl({});
  await t.mutation(api.players.join, alice);
  await t.mutation(api.players.join, bob);
  const turn = await t.mutation(api.turns.startTurn, alice);
  const before = await slots();
  vi.mocked(Math.random).mockReturnValue(0.99);
  await t.mutation(api.turns.startTurn, bob);
  const after = await slots();
  expect(after[firstTarget].prizeId).toBe(ids[0][4]);
  const steady = (all: typeof before) => all.map((slot) => ({ ...slot, prizeId: null }));
  expect(steady(after)).toEqual(steady(before));
  vi.setSystemTime(Date.now() + 1000);
  expect(
    await t.mutation(api.turns.finishSolo, { ...alice, turnId: turn.id, log: grab() }),
  ).toMatchObject({ status: "caught", prize: { name: "Thing 1 4" } });
  // The next cane of a game in progress keeps the machine as it is.
  await t.mutation(api.turns.keep, { ...alice, turnId: turn.id });
  const kept = await slots();
  vi.mocked(Math.random).mockReturnValue(0);
  await t.mutation(api.turns.startTurn, alice);
  expect(await slots()).toEqual(kept);
  expect(calls).toEqual([]);
});

test("republishing real stock keeps every present claimable", async () => {
  const { t, slots } = await setup();
  const before = await slots();
  await t.mutation(internal.slots.publish);
  expect((await slots()).map((s) => s.generation)).toEqual(before.map((s) => s.generation));
});

test("only approved https products carry a link", async () => {
  const { t } = await setup(1);
  await t.mutation(api.players.join, alice);
  const { unwrap } = await import("../convex/slots");
  const [item] = await t.run((ctx) => ctx.db.query("prizes").take(1));
  expect(unwrap(item).listingUrl).toBe(item.sourceUrl);
  for (const change of [
    { status: "sample" as const },
    { status: "pending" as const },
    { sourceUrl: "http://plain.example/x" },
    { sourceUrl: null },
  ])
    expect(unwrap({ ...item, ...change })).not.toHaveProperty("listingUrl");
});
