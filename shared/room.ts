import { SLOTS, TICKS_PER_SECOND as HZ, type Input, type Prize } from "./contract";
import { commands } from "./machine";
import { evaluateLanding, initialState, orderInputs, rollCatch, runToTick, step } from "./sim";

export const TURN_MS = 15_000;
export const DISPLAY_MS = 150;
export const BUCKET_TICKS = 2 * HZ;
export const BUCKETS = Math.ceil((TURN_MS * HZ) / 1000 / BUCKET_TICKS);
export const COUNTDOWN_MS = 2500;
export const FLIGHT_MS = 3500;
export const roomRound = (seed: number, count: number) =>
  ({ seed, mode: "room", players: count as 2 | 3 | 4 }) as const;

// A bucket is resent on each insert. Keep the log compact, especially on phones.
// Last two columns are 0 + level, 1 + command index or 2 + 0.
export function pack(i: Input) {
  return [
    i.tick,
    i.player,
    i.seq,
    i.yell,
    Number(i.control === "voice"),
    ...(i.kind === "hold"
      ? [0, i.level]
      : i.kind === "word"
        ? [1, commands.indexOf(i.word)]
        : [2, 0]),
  ];
}

export function unpack([tick, player, seq, yell, voice, kind, value]: number[]): Input {
  const common = {
    tick,
    player,
    seq,
    yell,
    control: voice ? ("voice" as const) : ("keys" as const),
  };
  if (kind === 0) return { ...common, kind: "hold", level: value };
  if (kind === 1) return { ...common, kind: "word", word: commands[value] };
  return { ...common, kind: "end" };
}

// Half the midpoint of each price band, in cents. Never consult a sealed toy.
const bounty = [0, 1250, 13750, 75000];
export function resolveRoom(seed: number, count: number, inputs: Input[], roll: number) {
  const log = [...inputs].sort(orderInputs);
  const start = initialState(roomRound(seed, count));
  const end = runToTick(start, start.limit, log);
  const landing = evaluateLanding(end);
  // A voluntary grab freezes before advancing its tick. The timer runs the
  // last tick in full. Include exactly five seconds of applied (capped) force.
  const last =
    end.tick - Number(log.some((i) => i.kind === "word" && i.word === "grab" && !i.player));
  const force = Array<number>(count).fill(0);
  let s = runToTick(start, Math.max(0, last - 5 * HZ), log);
  while (s.tick < last && !s.grabbed) {
    s = step(s, log);
    for (let i = 1; i < count; i++) {
      const { forceX: x, forceZ: z } = s.players[i];
      force[i] += Math.sqrt(x * x + z * z);
    }
  }
  const max = Math.max(...force);
  const leaders = force.map((f, i) => i > 0 && max > 0 && Math.abs(f - max) < 1e-9);
  const winners = leaders.filter(Boolean).length;
  const share = winners ? Math.floor(bounty[SLOTS[landing.nearest].tier] / winners) : 0;
  const status = landing.slot === null ? "miss" : rollCatch(end, roll) ? "caught" : "slipped";
  return {
    tick: end.tick,
    roll,
    ...landing,
    status,
    trolleyX: end.trolleyX,
    trolleyZ: end.trolleyZ,
    swingX: end.swingX,
    swingZ: end.swingZ,
    sabotage: leaders.map((won) => (won ? share : 0)),
  } as const;
}

export function award(resolution: ReturnType<typeof resolveRoom>, prize: Prize | null) {
  const { sabotage, ...result } = resolution;
  const status = result.status === "caught" && !prize ? "miss" : result.status;
  const points = prize ? sabotage.map((_, i) => (i === 0 ? prize.cents : 0)) : sabotage;
  return { ...result, status, prize, points };
}
