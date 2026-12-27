import { ConvexHttpClient } from "convex/browser";
import { expect, test, type Page } from "@playwright/test";
import { loadEnv } from "vite";
import { api } from "../convex/_generated/api";
import type { Input } from "../shared/contract";
import { evaluateLanding, replay } from "../shared/sim";
import { stubVoice } from "./voiceFixture";

const url = loadEnv("development", process.cwd(), "VITE_CONVEX_URL").VITE_CONVEX_URL;
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A quick nudge and grab that ends as asked from where this turn starts. */
function play(seed: number, status: "miss" | "caught"): Input[] {
  const keys = { yell: 1, control: "keys" as const, player: 0 };
  for (let tick = 4; tick < 100; tick++) {
    for (const word of ["left", "right", "forward", "back"] as const) {
      const log: Input[] = [
        { ...keys, tick: 0, seq: 0, kind: "hold", level: 1 },
        { ...keys, tick: 0, seq: 1, kind: "word", word },
        { ...keys, tick, seq: 2, kind: "word", word: "grab" },
      ];
      const landing = evaluateLanding(replay({ seed, pile: 0 }, log));
      // A near miss can become a slip once a neighbour is gone, so land clear of every present.
      if (landing.status === status && (status === "caught" || landing.offset > 1)) return log;
    }
  }
  throw new Error(`No ${status} for this seed`);
}

/** Stands in for WorkOS and GitHub. No real account, key or network. */
async function stubSignIn(page: Page) {
  const seen = { authorize: undefined as URL | undefined, save: undefined as any, sent: "", token: "", replies: [] as string[] };
  await page.route("https://api.workos.com/**", async (route) => {
    const target = new URL(route.request().url());
    if (target.pathname.endsWith("/authorize")) {
      seen.authorize = target;
      const back = target.searchParams.get("redirect_uri") + "?code=fixture";
      return route.fulfill({ status: 302, headers: { location: back } });
    }
    const now = Math.floor(Date.now() / 1000);
    const token = [encode({ alg: "RS256" }), encode({ sub: "user_1", iat: now, exp: now + 300 }), "x"];
    seen.token = token.join(".");
    await route.fulfill({
      headers: {
        "access-control-allow-origin": new URL(page.url()).origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type",
      },
      json: {
        user: { object: "user", id: "user_1", email: "private@example.com", first_name: "Gil", last_name: "Surname" },
        access_token: seen.token,
        refresh_token: "fixture",
      },
    });
  });
  await page.route("**/api/action", async (route) => {
    seen.save = route.request().postDataJSON();
    seen.sent = route.request().headers().authorization;
    const value = seen.replies.shift() ?? "saved";
    await route.fulfill({ json: { status: "success", value, logLines: [] } });
  });
  return seen;
}

test("a finished run is saved only after GitHub sign-in and an agreed name", async ({ page }) => {
  const playerKey = Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  const server = new ConvexHttpClient(url, { logger: false });
  const nickname = await server.mutation(api.players.join, { playerKey });
  // One catch, then eight certain misses. That leaves the last cane for the page.
  for (let i = 0; i < 9; i++) {
    const turn = await server.mutation(api.turns.startTurn, { playerKey, pile: 0 });
    expect(turn.canes).toBe(9 - i);
    const args = { playerKey, turnId: turn.id };
    const want = i ? "miss" : "caught";
    const log = play(turn.seed, want);
    await page.waitForTimeout((log.at(-1)!.tick * 1000) / 60); // The server checks the clock.
    const { status } = await server.mutation(api.turns.finishSolo, { ...args, log });
    expect(status).toBe(want);
    if (!i) await server.mutation(api.turns.keep, args);
  }
  const stocked = async () => (await server.query(api.slots.live, { playerKey }))?.filled.every(Boolean);
  await expect.poll(stocked).toBe(true);

  const seen = await stubSignIn(page);
  await stubVoice(page);
  await page.addInitScript((key) => localStorage.setItem("santa-claws.player", key), playerKey);
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
  await page.keyboard.press("Space");
  const keep = page.getByRole("button", { name: "Keep it" });
  const save = page.getByRole("button", { name: "Save to Top hauls" });
  await expect(keep.or(save)).toBeVisible({ timeout: 12_000 });
  if (await keep.isVisible()) await keep.click();
  await expect(save).toBeVisible();
  await expect(page.getByRole("button", { name: "One more go" })).toBeFocused();

  await save.click();
  const publish = page.getByRole("button", { name: "Publish" });
  await expect(publish).toBeVisible();
  expect(seen.authorize?.searchParams.get("provider")).toBe("GitHubOAuth");
  expect(seen.authorize?.searchParams.get("code_challenge_method")).toBe("S256");
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/?view=flat");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`Everyone will see only “${nickname}”`);
  await expect(dialog).not.toContainText(/Surname|private@/);
  expect(seen.save).toBeUndefined();

  await page.getByLabel("Gil (from GitHub)").check();
  await expect(dialog).toContainText("Everyone will see only “Gil”");
  await publish.click();
  await expect(dialog).toContainText("Saved to Top hauls as Gil");
  expect(seen.save.args[0]).toMatchObject({ playerKey, github: true, name: "Gil" });
  expect(seen.sent).toBe("Bearer " + seen.token);
  await page.reload();
  await expect(page.getByRole("button", { name: "Play solo" })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

async function leaveToSignIn(page: Page) {
  await page.goto("/?view=flat");
  await page.evaluate(() =>
    sessionStorage.setItem(
      "santa-claws.save",
      JSON.stringify({ id: "run", haul: 5000, nickname: "Jolly Elf 42", view: "flat" }),
    ),
  );
}

test("a refused account is not reused: the retry asks GitHub again", async ({ page }) => {
  const seen = await stubSignIn(page);
  seen.replies.push("not github");
  await leaveToSignIn(page);
  await page.reload();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Save to Top hauls" }).click();
  await dialog.getByRole("button", { name: "Publish" }).click();
  await expect(dialog).toContainText("isn’t linked to GitHub");
  await dialog.getByRole("button", { name: "Save to Top hauls" }).click();
  await expect(dialog.getByRole("button", { name: "Publish" })).toBeVisible();
  expect(seen.authorize?.searchParams.get("provider")).toBe("GitHubOAuth");
});

test("a cancelled sign-in keeps the offer and publishes nothing", async ({ page }) => {
  const seen = await stubSignIn(page);
  await leaveToSignIn(page);
  await page.goto("/callback?error=access_denied");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("GitHub sign-in didn’t finish.");
  await expect(page).toHaveURL(/\/\?view=flat$/);
  // The retry goes through WorkOS's page, which can finish an email check.
  await dialog.getByRole("button", { name: "Save to Top hauls" }).click();
  await expect(dialog.getByRole("button", { name: "Publish" })).toBeVisible();
  expect(seen.authorize?.searchParams.get("provider")).toBe("authkit");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  expect(seen.save).toBeUndefined();
});
