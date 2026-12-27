import type { Input, Direction, YellEvent } from "../shared/contract";
import { fullPile, pileFor } from "../shared/pile";
import { evaluateAttempt, initialState, runToTick, type Round } from "../shared/sim";

const hold = (level: number, yell: number): YellEvent => ({ kind: "hold", yell, level });

/** How far one full key hold carries the trolley, measured from the simulation itself.
 * It leaves from the left rail, because a turn may start on the far side of the machine. */
const RAIL = -4.5;
const travel = Array.from({ length: 73 }, (_, ticks) => {
  if (!ticks) return 0;
  const events: YellEvent[] = [
    hold(1, 1),
    { kind: "word", word: "right", yell: 1 },
    { kind: "end", yell: 1 },
  ];
  const log = events.map((event, seq): Input => ({
    ...event, seq, player: 0, control: "keys", tick: seq ? ticks : 0,
  }));
  const start = { ...initialState({ seed: 1, mode: "practice" }), trolleyX: RAIL };
  return runToTick(start, ticks + 240, log).trolleyX - RAIL;
});
const ticksFor = (distance: number) =>
  travel.reduce((best, d, i) => (Math.abs(d - distance) < Math.abs(travel[best]! - distance) ? i : best), 0);

/** Key holds that park the trolley over a present from where the round starts, one nudge per axis.
 * Hands that shake by `error` ticks do not bother with a nudge smaller than that. */
export function aim(slot: number, round: Round, player = 0, error?: () => number) {
  const start = initialState(round);
  const { x, z } = pileFor(round.pile).seats[slot]!;
  const log: Input[] = [];
  let tick = 0;
  let yell = 0;
  function send(event: YellEvent) {
    log.push({ ...event, tick, player, control: "keys", seq: log.length });
  }
  function push(word: Direction, ticks: number) {
    if (ticks < (error ? 6 : 1)) return;
    send(hold(1, ++yell));
    tick += Math.max(1, ticks + (error?.() ?? 0));
    send({ kind: "word", word, yell });
    send({ kind: "end", yell });
  }
  const dx = x - start.trolleyX;
  const dz = z - start.trolleyZ;
  push(dx < 0 ? "left" : "right", ticksFor(Math.abs(dx)));
  push(dz < 0 ? "forward" : "back", ticksFor(Math.abs(dz)));
  return {
    log,
    /** Grab at a given tick, or as he swings through the best moment over the present. */
    grab(at?: number) {
      if (at === undefined) {
        let best = -1;
        let s = runToTick(start, tick + 24, log);
        for (at = s.tick; s.tick < tick + 100; s = runToTick(s, s.tick + 1, log)) {
          const { nearest, grip, slipAt } = evaluateAttempt(s, fullPile);
          const score = nearest === slot && slipAt === null ? grip : 0;
          if (score > best) [best, at] = [score, s.tick];
        }
      }
      tick = at;
      send(hold(1, ++yell));
      send({ kind: "word", word: "grab", yell });
      return log;
    },
  };
}

/** Spoken words, all said at once, that settle him over a present. For browser tests, where the
 * exact tick of the call and of the grab is unknown, so they work for a range of both.
 * Throws in the rare case that no pair of words does. */
export function callTo(slot: number, round: Round): YellEvent[] {
  const start = initialState(round);
  const words = (pair: readonly [Direction, Direction]) => [
    null,
    ...pair.flatMap((word) => Array.from({ length: 14 }, (_, i) => ({ word, level: 0.2 + i * 0.05 }))),
  ];
  let best: YellEvent[] = [];
  let most = 0;
  for (const x of words(["left", "right"]))
    for (const z of words(["forward", "back"])) {
      const events = [x, z].flatMap((call, i): YellEvent[] =>
        call ? [hold(call.level, i + 1), { kind: "word", word: call.word, yell: i + 1 }, { kind: "end", yell: i + 1 }] : [],
      );
      let worst = 1;
      for (const tick of [5, 50]) {
        const log = events.map((event, seq): Input => ({ ...event, seq, tick, player: 0, control: "voice" }));
        let s = start;
        for (const wait of [70, 80, 95, 110]) {
          s = runToTick(s, tick + wait, log);
          const { nearest, slipAt, grip } = evaluateAttempt(s, fullPile);
          worst = Math.min(worst, nearest === slot && slipAt === null ? grip : 0);
        }
      }
      if (worst > most) [most, best] = [worst, events];
    }
  if (!most) throw new Error("No call reaches this present");
  return best;
}
