import type { Direction, Input, YellEvent } from "../shared/contract";
import { fullPile, pileFor } from "../shared/pile";
import { raceState, type RaceStart } from "../shared/race";
import { evaluateAttempt, runToTick } from "../shared/sim";

/** Key holds that park him over a ball from anywhere, one per axis, then a grab. */
export function drive(start: RaceStart, slot: number, pile?: number, at?: number): Input[] {
  const target = pileFor(pile).seats[slot]!;
  const log: Input[] = [];
  let tick = start.tick;
  let yell = 0;
  const event = (e: YellEvent, on: number, seq: number): Input => ({
    ...e, tick: on, seq, player: 0, control: "keys",
  });
  const nudge = (word: Direction, ticks: number) => [
    ...log,
    event({ kind: "hold", yell, level: 1 }, tick, log.length),
    event({ kind: "word", yell, word }, tick + ticks, log.length + 1),
    event({ kind: "end", yell }, tick + ticks, log.length + 2),
  ];
  for (const [axis, less, more] of [
    ["trolleyX", "left", "right"],
    ["trolleyZ", "forward", "back"],
  ] as const) {
    const goal = axis === "trolleyX" ? target.x : target.z;
    const rest = (inputs: Input[]) =>
      Math.abs(runToTick(raceState(start, pile), tick + 200, inputs)[axis] - goal);
    yell++;
    let best = log.slice();
    let ticks = 0;
    for (let n = 1; n <= 72; n++)
      for (const word of [less, more]) {
        const next = nudge(word, n);
        if (rest(next) < rest(best)) [best, ticks] = [next, n];
      }
    log.splice(0, log.length, ...best);
    tick += ticks;
  }
  if (at === undefined) {
    // Swinging costs grip. Wait for his best moment over the ball.
    let state = runToTick(raceState(start, pile), tick + 60, log);
    let best = -1;
    for (; state.tick < tick + 200; state = runToTick(state, state.tick + 1, log)) {
      const { nearest, status, grip } = evaluateAttempt(state, fullPile);
      if (nearest === slot && status === "caught" && grip > best) [best, at] = [grip, state.tick];
    }
  }
  tick = at ?? tick + 200;
  log.push(event({ kind: "hold", yell: ++yell, level: 1 }, tick, log.length));
  log.push(event({ kind: "word", yell, word: "grab" }, tick, log.length));
  return log;
}
