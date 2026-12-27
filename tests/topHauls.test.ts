// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { publicName } from "../shared/publicName";

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const alice = { playerKey: "a".repeat(64) };
const bob = { playerKey: "b".repeat(64) };
const day = "2026-12-26";
const issuer = "https://api.workos.com/user_management/client_test";
const account = (subject: string) => ({ subject, issuer, tokenIdentifier: issuer + "|" + subject });

/** Every response carries personal data, as the real one does. */
function workos(provider = "GithubOAuth", first_name: string | null = "Gil") {
  const fetch = vi.fn(async (url: string) =>
    Response.json(
      url.endsWith("/identities")
        ? [{ idp_id: "12345", type: "OAuth", provider }]
        : { first_name, last_name: "Surname", email: "private@example.com" },
    ),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function setup() {
  const t = convexTest(schema, modules);
  await t.mutation(internal.slots.seedSamples);
  const nickname = await t.mutation(api.players.join, alice);
  await t.mutation(api.players.join, bob);
  const finish = (change = {}) =>
    t.run(async (ctx) => {
      const player = (await ctx.db.query("players").first())!;
      return ctx.db.insert("runs", {
        player: player._id,
        nickname,
        sample: true,
        status: "done",
        canes: 0,
        haul: 5000,
        prizes: [],
        day,
        ...change,
      });
    });
  const runId = await finish();
  const args = { ...alice, runId, github: false, name: nickname };
  const signedIn = t.withIdentity(account("user_1"));
  const board = (on = day) => t.query(api.runs.board, { ...alice, day: on });
  const rows = () => t.run((ctx) => ctx.db.query("hauls").collect());
  return { t, nickname, finish, args, signedIn, board, rows };
}

beforeEach(() => vi.stubEnv("WORKOS_API_KEY", "mock"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("a guest cannot save, and guest scores stay off the boards", async () => {
  const fetch = workos();
  const { t, args, board, rows } = await setup();
  expect(await t.action(api.runs.save, args)).toBe("sign in");
  expect(await rows()).toEqual([]);
  expect(await board()).toEqual({ today: [], allTime: [] });
  expect(fetch).not.toHaveBeenCalled();
});

test("saves once under the nickname, on the day the run ended, exposing nothing private", async () => {
  const fetch = workos();
  const { t, args, signedIn, board, rows, nickname } = await setup();
  expect(await signedIn.action(api.runs.save, args)).toBe("saved");
  expect(await signedIn.action(api.runs.save, args)).toBe("saved");
  expect(await rows()).toHaveLength(1);
  const scores = [{ name: nickname, haul: 5000 }];
  expect(await board()).toEqual({ today: scores, allTime: scores });
  expect(await board("2026-12-27")).toEqual({ today: [], allTime: scores });
  expect(await t.query(api.runs.latest, alice)).toMatchObject({ saved: true });
  // The nickname needs only the sign-in method, never the profile.
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    "https://api.workos.com/user_management/users/user_1/identities",
  ]);
  expect(JSON.stringify(await rows())).not.toMatch(/private|Surname|12345/);
});

test("the GitHub first name is an explicit choice and must be the one agreed to", async () => {
  workos();
  const { args, signedIn, board, rows, nickname } = await setup();
  const save = (change: object) => signedIn.action(api.runs.save, { ...args, ...change });
  expect(await save({ name: "Gil" })).toBe("wrong name");
  expect(await save({ github: true, name: nickname })).toBe("wrong name");
  expect(await save({ github: true, name: "Somebody else" })).toBe("wrong name");
  workos("GitHubOAuth", null);
  expect(await save({ github: true, name: "" })).toBe("wrong name");
  expect(await rows()).toEqual([]);
  workos();
  expect(await save({ github: true, name: "Gil" })).toBe("saved");
  expect((await board()).today).toEqual([{ name: "Gil", haul: 5000 }]);
  expect(JSON.stringify(await rows())).not.toMatch(/private|Surname|12345/);
});

test("only the player who finished the run can save it, for one account", async () => {
  workos();
  const { t, args, signedIn, finish, rows } = await setup();
  const save = (change: object) => signedIn.action(api.runs.save, { ...args, ...change });
  await expect(save(bob)).rejects.toThrow("Not your run");
  await expect(save({ playerKey: "c".repeat(64) })).rejects.toThrow("Invalid player");
  const playing = await finish({ status: "playing", day: undefined });
  await expect(save({ runId: playing })).rejects.toThrow("not finished");
  await expect(save({ runId: await finish({ haul: 0 }) })).rejects.toThrow("Empty haul");
  expect(await rows()).toEqual([]);
  expect(await save({})).toBe("saved");
  const other = t.withIdentity(account("user_2"));
  expect(await other.action(api.runs.save, args)).toBe("taken");
  expect(await rows()).toMatchObject([{ account: issuer + "|user_1" }]);
});

test("refuses accounts without GitHub, and saves nothing while WorkOS is off or failing", async () => {
  const { args, signedIn, rows } = await setup();
  const save = () => signedIn.action(api.runs.save, args);
  workos("GoogleOAuth");
  expect(await save()).toBe("not github");
  vi.stubGlobal("fetch", async () => new Response("private@example.com", { status: 500 }));
  expect(await save()).toBe("unavailable");
  const fetch = workos();
  vi.stubEnv("WORKOS_API_KEY", "");
  expect(await save()).toBe("unavailable");
  expect(fetch).not.toHaveBeenCalled();
  expect(await rows()).toEqual([]);
});

test("a public name is short, plain and never an address", () => {
  expect(publicName("  Gil\n\u202e  P ")).toBe("Gil P");
  expect(publicName("é".repeat(40))).toHaveLength(24);
  for (const name of [null, undefined, 7, " ", "me@example.com", "https://example.com"])
    expect(publicName(name)).toBe("");
});
