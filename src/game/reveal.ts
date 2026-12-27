import type { RaceResult } from "../../shared/race";

/** Lets the results reach everybody before the first ball opens. */
export const LEAD_MS = 700;
/** Each ball is shown shut before it opens. */
const SHUT = 0.4;
/** A long haul opens faster, so nobody waits for ever. */
const step = (rounds: number) => Math.min(1700, Math.max(800, 13_000 / Math.max(1, rounds)));

/**
 * Everybody's nth ball opens at the same moment. The race's own finish time drives it, so all
 * screens agree and a reload lands on the same ball.
 */
export function revealAt(sinceFinish: number, results: readonly RaceResult[]) {
  const rounds = Math.max(0, ...results.map((r) => r.prizes.length));
  const t = (sinceFinish - LEAD_MS) / step(rounds);
  /** The ball in front, counted from 0. */
  const round = Math.min(rounds - 1, Math.max(-1, Math.floor(t)));
  const opened = Math.min(rounds, Math.max(0, Math.floor(t + 1 - SHUT)));
  return { rounds, round, opened, done: t >= rounds };
}

export const revealMs = (results: readonly RaceResult[]) => {
  const rounds = Math.max(0, ...results.map((r) => r.prizes.length));
  return LEAD_MS + rounds * step(rounds);
};
