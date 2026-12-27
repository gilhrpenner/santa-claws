import { expect, test } from "vitest";
import type { Id } from "../convex/_generated/dataModel";
import { CHUTE, SLOTS, type Input, type Prize, type YellEvent } from "../shared/contract";
import {
  firstStart,
  nextStart,
  RACE_CONTESTED_SLIP_AT,
  RACE_CYCLE_MS,
  RACE_MS,
  RACE_SETTLE_MS,
  replayAttempt,
  type RaceResult,
} from "../shared/race";
import { evaluateAttempt } from "../shared/sim";
import { RaceRun, type Race } from "../src/game/raceRun";
import { LEAD_MS, revealAt, revealMs } from "../src/game/reveal";
import { Matcher } from "../src/voice/matcher";
import { drive } from "./raceAim";

const PILE = 77;
const T0 = 10_000;
const ms = (tick: number) => T0 + (tick * 1000) / 60 + 1;

function fixture(): Race {
  return {
    id: "race" as Id<"races">,
    pile: PILE,
    startsAt: T0,
    endsAt: T0 + RACE_MS,
    finishesAt: T0 + RACE_MS + RACE_SETTLE_MS,
    slots: SLOTS.map(() => ({ filled: true, generation: 3 })),
    players: [{ seat: 0, collected: [] }, { seat: 2, collected: [] }],
    mine: { attempt: 0, start: firstStart(PILE), last: null },
    results: null,
  };
}

/** Plays a finished log through the real input path, frame by frame. */
function play(run: RaceRun, log: readonly Input[]) {
  let sent: ReturnType<RaceRun["input"]>;
  for (const input of log) {
    run.frame(ms(input.tick));
    const { tick: _, player: _p, seq: _s, control, ...event } = input;
    sent = run.input(event as YellEvent, control, ms(input.tick)) ?? sent;
  }
  return sent!;
}

/** What the server would make of it. */
function settle(race: Race, log: readonly Input[], contested = false): Race {
  const state = replayAttempt(race.mine.start, log, race.pile)!;
  const { status, slot, slipAt } = evaluateAttempt(state, race.slots.map((s) => s.filled));
  const outcome = contested ? "slipped" : status;
  const { tick } = log.at(-1)!;
  return {
    ...race,
    slots: race.slots.map((s, i) =>
      i === slot && status === "caught" ? { filled: false, generation: s.generation + 1 } : s,
    ),
    players: race.players.map((p) =>
      p.seat === 0 && outcome === "caught" ? { ...p, collected: [...p.collected, slot!] } : p,
    ),
    mine: {
      attempt: race.mine.attempt + 1,
      start: nextStart({ tick, outcome }, state),
      last: {
        tick, outcome, contested, slot, x: state.trolleyX, z: state.trolleyZ,
        slipAt: contested ? RACE_CONTESTED_SLIP_AT : slipAt,
      },
    },
  };
}

test("nothing moves or listens before the whistle", () => {
  const run = new RaceRun(fixture(), 0);
  run.frame(T0 - 500);
  expect(run.phase).toBe("countdown");
  run.input({ kind: "hold", yell: 1, level: 1 }, "keys", T0 - 400);
  expect(run.input({ kind: "word", yell: 1, word: "grab" }, "keys", T0 - 400)).toBeUndefined();
  run.frame(T0 + 20);
  expect(run.phase).toBe("aiming");
  expect(run.getState().players[0]!.level).toBe(0);
});

test("the server replays exactly what the player saw, catch after catch", () => {
  let race = fixture();
  const run = new RaceRun(race, 0);
  for (const slot of [7, 3]) {
    const sent = play(run, drive(race.mine.start, slot, PILE));
    expect(sent.attempt).toBe(race.mine.attempt);
    expect(sent.generations).toEqual(race.slots.map((s) => s.generation));
    const { tick } = sent.log.at(-1)!;
    const seen = run.getState();
    expect(run.phase).toBe("plunging");
    const next = settle(race, sent.log);
    expect(next.mine.last).toMatchObject({ outcome: "caught", slot, x: seen.trolleyX, z: seen.trolleyZ });
    // Waits with closed hands until it knows, then carries the ball over.
    run.frame(ms(tick) + 900);
    expect(run.phase).toBe("grabbing");
    const before = run.turnId;
    expect(run.receive(next)).toEqual(next.mine.last);
    expect(run.receive(next)).toBeUndefined();
    race = next;
    run.frame(ms(tick) + 700);
    expect(run.getState()).toMatchObject({ phase: "lifting", holding: true, targetSlot: slot, prize: null });
    // Other people's balls show at once. My own waits until it is over the chute.
    expect(run.balls).toHaveLength(race.mine.attempt - 1);
    expect(run.turnId).toBe(before);
    run.frame(ms(tick) + RACE_CYCLE_MS - 50);
    expect(run.phase).toBe("dropping");
    expect(run.getState().trolleyX).toBeCloseTo(CHUTE.x);
    expect(run.balls).toHaveLength(race.mine.attempt);
    run.frame(ms(tick) + RACE_CYCLE_MS + 5);
    expect(run.phase).toBe("aiming");
    expect(run.getState().trolleyX).toBeCloseTo(CHUTE.x);
    expect(run.turnId).not.toBe(before);
  }
});

test("a ball that somebody else got first slips, and he ends above it without a jump", () => {
  const race = fixture();
  const run = new RaceRun(race, 0);
  const { log } = play(run, drive(race.mine.start, 7, PILE));
  const { tick } = log.at(-1)!;
  const next = settle(race, log, true);
  run.receive(next);
  let last = run.getState();
  const said = new Set<string>();
  for (let t = 0; t <= RACE_CYCLE_MS + 40; t += 1000 / 60) {
    run.frame(ms(tick) + t);
    const now = run.getState();
    expect(Math.hypot(now.trolleyX - last.trolleyX, now.trolleyZ - last.trolleyZ)).toBeLessThan(0.3);
    expect(Math.hypot(now.landingX - last.landingX, now.landingZ - last.landingZ)).toBeLessThan(0.3);
    said.add(run.message);
    last = now;
  }
  expect([...said].filter(Boolean)).toEqual(["Somebody beat you to it!"]);
  expect(run.phase).toBe("aiming");
  expect(last.trolleyX).toBeCloseTo(next.mine.start.x);
});

test("a refused grab goes back to aiming, and the same yell may try again", () => {
  const race = fixture();
  const run = new RaceRun(race, 0);
  const at = T0 + 1000;
  run.input({ kind: "hold", yell: 4, level: 0.8 }, "voice", at);
  const first = run.input({ kind: "word", yell: 4, word: "grab" }, "voice", at + 100)!;
  expect(run.input({ kind: "word", yell: 4, word: "grab" }, "voice", at + 150)).toBeUndefined();
  run.reject(first.attempt, false);
  expect(run.active).toBe(true);
  const again = run.input({ kind: "word", yell: 4, word: "grab" }, "voice", at + 400)!;
  expect(again.attempt).toBe(0);
  expect(again.log.filter((i) => i.kind === "word")).toHaveLength(1);
  expect(replayAttempt(race.mine.start, again.log, PILE)).not.toBeNull();
  // An answer that arrives twice changes nothing.
  run.receive(settle(race, again.log));
  run.reject(0, false);
  expect(run.active).toBe(false);
});

test("one long yell dives once, however often it is recognised", () => {
  const race = fixture();
  const run = new RaceRun(race, 0);
  run.input({ kind: "hold", yell: 1, level: 0.8 }, "voice", T0 + 500);
  const { log } = run.input({ kind: "word", yell: 1, word: "grab" }, "voice", T0 + 600)!;
  run.receive(settle(race, log));
  const later = T0 + 600 + RACE_CYCLE_MS + 200;
  run.input({ kind: "hold", yell: 1, level: 0.8 }, "voice", later);
  expect(run.input({ kind: "word", yell: 1, word: "grab" }, "voice", later + 20)).toBeUndefined();
  run.input({ kind: "hold", yell: 2, level: 0.8 }, "voice", later + 40);
  expect(run.input({ kind: "word", yell: 2, word: "grab" }, "voice", later + 60)).toBeDefined();
});

test("endless noise never uses up the inputs a grab needs", () => {
  const race = fixture();
  const run = new RaceRun(race, 0);
  for (let i = 0; i < 1500; i++)
    run.input({ kind: "hold", yell: 1, level: (i % 10) / 10 }, "voice", T0 + 10 + i * 18);
  const now = T0 + 28_000;
  run.input({ kind: "hold", yell: 1, level: 1 }, "keys", now);
  const { log } = run.input({ kind: "word", yell: 1, word: "grab" }, "keys", now)!;
  expect(log.length).toBeLessThanOrEqual(800);
  expect(replayAttempt(race.mine.start, log, PILE)).not.toBeNull();
});

test("a reload lands in the flight that is under way, and reports nothing twice", () => {
  const race = fixture();
  const { log } = play(new RaceRun(race, 0), drive(race.mine.start, 7, PILE));
  const next = settle(race, log);
  const run = new RaceRun(next, 0);
  run.frame(ms(log.at(-1)!.tick) + 1000);
  expect(run.getState()).toMatchObject({ phase: "carrying", targetSlot: 7 });
  expect(run.receive({ ...next })).toBeUndefined();
  run.frame(ms(next.mine.start.tick) + 20);
  expect(run.phase).toBe("aiming");
});

test("the buzzer stops new grabs, a grab that came too late misses", () => {
  const run = new RaceRun(fixture(), 0);
  run.input({ kind: "hold", yell: 1, level: 1 }, "keys", T0 + RACE_MS - 40);
  const { attempt } = run.input({ kind: "word", yell: 1, word: "grab" }, "keys", T0 + RACE_MS - 30)!;
  run.reject(attempt, true);
  run.frame(T0 + RACE_MS + 1500);
  expect(run.phase).toBe("slipped");
  expect(run.missed).toBe(true);
  run.frame(T0 + RACE_MS + 2100);
  expect(run.phase).toBe("finishing");
  run.input({ kind: "hold", yell: 2, level: 1 }, "keys", T0 + RACE_MS + 2100);
  expect(run.input({ kind: "word", yell: 2, word: "grab" }, "keys", T0 + RACE_MS + 2100)).toBeUndefined();
});

test("everybody's nth ball opens together, and totals are complete only at the end", () => {
  const result = (seat: number, balls: number): RaceResult => ({
    seat, balls, cents: balls, rank: 1, winner: true,
    prizes: Array.from({ length: balls }, (_, slot) => ({ slot, prize: { cents: 1 } as Prize })),
  });
  const results = [result(0, 3), result(1, 1)];
  expect(revealAt(0, results)).toEqual({ rounds: 3, round: -1, opened: 0, done: false });
  let before = 0;
  for (let t = 0; t < revealMs(results); t += 20) {
    const { opened, round, done } = revealAt(t, results);
    expect(done).toBe(false);
    expect([before, before + 1]).toContain(opened);
    expect(opened).toBeLessThanOrEqual(round + 1);
    before = opened;
  }
  expect(revealAt(revealMs(results), results)).toMatchObject({ opened: 3, done: true });
  expect(revealMs([result(0, 14)])).toBeLessThan(15_000);
  expect(revealAt(LEAD_MS, [result(0, 0)])).toMatchObject({ rounds: 0, done: true });
});

test("a yell that outlasts its own flight gets a fresh start, a finished one does not", () => {
  for (const ends of [true, false]) {
    const race = fixture();
    const run = new RaceRun(race, 0);
    run.input({ kind: "hold", yell: 1, level: 0.8 }, "voice", T0 + 500);
    const { log } = run.input({ kind: "word", yell: 1, word: "grab" }, "voice", T0 + 600)!;
    run.receive(settle(race, log));
    if (ends) run.input({ kind: "end", yell: 1 }, "voice", T0 + 1000);
    run.frame(T0 + 600 + RACE_CYCLE_MS + 50);
    expect(run.phase).toBe("aiming");
    expect(run.ear).toBe(ends ? 0 : 1);
  }
});

test("without a pause the matcher drops what follows a grab, until the next turn", () => {
  const matcher = new Matcher(700);
  const final = (now: number, turn_order: number, transcript: string) =>
    matcher.dispatch(now, { kind: "message", socket: 1, turn_order, end_of_turn: true, transcript })
      .flatMap((e) => (e.kind === "word" ? [e.word] : []));
  const level = (now: number) => matcher.dispatch(now, { kind: "level", level: 0.8 });
  matcher.dispatch(0, { kind: "socket", socket: 1 });
  matcher.dispatch(0, { kind: "turn", turnId: "a", followUpGrab: true });
  matcher.dispatch(10, { kind: "start", level: 0.8 });
  level(720);
  expect(final(800, 0, "grab")).toEqual(["grab"]);
  level(1450);
  expect(final(1500, 1, "left")).toEqual([]);
  // What a new ear does.
  matcher.dispatch(1600, { kind: "leave" });
  matcher.dispatch(1600, { kind: "turn", turnId: "b", followUpGrab: true });
  final(1650, 2, "left");
  matcher.dispatch(1700, { kind: "start", level: 0.8 });
  level(2410);
  expect(final(2500, 3, "right")).toEqual(["right"]);
});
