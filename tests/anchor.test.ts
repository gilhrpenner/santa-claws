import { expect, test } from "vitest";
import { sameResults, redact, sessionRequest } from "../scripts/anchor-lib";

// Offline only. The live run is `node scripts/anchor-rooms.ts`.
test("sessions never record and always expire", () => {
  const { session, browser } = sessionRequest();
  expect(session.recording.active).toBe(false);
  expect(browser.tracing).toEqual({ active: false, snapshots: false });
  expect(browser).not.toHaveProperty("profile");
  expect(session.timeout.max_duration).toBeGreaterThan(0);
  expect(session.timeout.max_duration).toBeLessThanOrEqual(10);
  expect(session.credit_limit).toBeLessThanOrEqual(0.25);
});

test("errors lose URLs, tokens and room codes", () => {
  const secret = "sk_0123456789abcdef0123";
  const text = redact(
    new Error("connect wss://connect.example/?apiKey=" + secret + " key " + secret + " room=ABCDE\ncall log"),
  );
  expect(text).toBe("connect <url> key <redacted> room=<redacted>");
});

test("a race must converge on every seat, count and tiebreak value", () => {
  const board = [3, 2, 3, 0].map((balls, seat) => ({
    seat, balls, cents: [300, 5000, 310, 0][seat], rank: [2, 3, 1, 4][seat], winner: seat === 2,
  }));
  const views = [board, [...board].reverse(), board, board];
  expect(sameResults(views)).toBe(true);
  expect(sameResults(views.slice(1))).toBe(false);
  for (const change of [{ seat: 1 }, { balls: 4 }, { cents: 999 }, { rank: 1 }, { winner: true }]) {
    const changed = views.map((view) => structuredClone(view));
    Object.assign(changed[1][3], change);
    expect(sameResults(changed)).toBe(false);
  }
  expect(sameResults([[], [], [], []])).toBe(false);
  Object.assign(board[0], { cents: 310, rank: 1, winner: true });
  expect(sameResults(views)).toBe(true);
  board[2].winner = false;
  expect(sameResults(views)).toBe(false);
});
