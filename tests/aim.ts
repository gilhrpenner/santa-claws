import { SLOTS, type Input, type Direction, type YellEvent } from "../shared/contract";

/** Calibrated key holds for a shot from centre. One 250 ms nudge per column,
 * 300 ms per row, followed by a little over a second of settling time. */
export function aim(slot: number, player = 0, error = () => 0) {
  const { x, z } = SLOTS[slot];
  const log: Input[] = [];
  let tick = 0;
  let yell = 0;
  function send(event: YellEvent) {
    log.push({ ...event, tick, player, control: "keys", seq: log.length });
  }
  function push(word: Direction, ticks: number) {
    if (!ticks) return;
    send({ kind: "hold", yell: ++yell, level: 1 });
    tick += ticks + error();
    send({ kind: "word", word, yell });
    send({ kind: "end", yell });
  }
  push(x < 0 ? "left" : "right", Math.abs(x) === 3.4 ? 29 : x ? 15 : 0);
  push(z < 0 ? "forward" : "back", z ? 18 : 0);
  return {
    log,
    grab(at = tick + 80) {
      tick = at;
      send({ kind: "hold", yell: ++yell, level: 1 });
      send({ kind: "word", word: "grab", yell });
      return log;
    },
  };
}
