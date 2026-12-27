import { slotTiers } from "../../shared/machine";
import { samples } from "../../shared/samples";
import { type Input, type Prize } from "../../shared/contract";
import { evaluateLanding, replay, rollCatch } from "../../shared/sim";

export type Turn = {
  id: string;
  seed: number;
  restockMs: number[];
  snapshot?: {
    canes: number;
    haul: number;
    prizes: Prize[];
    elapsedMs: number;
    phase: "aiming" | "deciding" | "risking";
    decision: Catch | null;
  };
  log?: Input[];
};
type Catch = {
  status: "caught";
  prize: Prize;
  offer: { min: number; max: number } | null;
};
export type Outcome = Catch | { status: "snatched" | "slipped" | "miss" };

export interface SoloService {
  startTurn(): Promise<Turn>;
  finishSolo(id: string, log: readonly Input[]): Promise<Outcome>;
  keep(id: string): Promise<void>;
  /** null when the two-minute decision was already kept. */
  startRisk(id: string): Promise<number | null>;
  save?(id: string, log: readonly Input[]): void;
  finishRisk(id: string, log: readonly Input[]): Promise<Prize | null>;
}

type RecordOfTurn = Turn & {
  generation: number[];
  result?: Outcome;
  upgrades: Prize[];
  kept?: boolean;
  riskSeed?: number;
  reward?: Prize | null;
};

export function createSampleService(random = Math.random, now = () => performance.now()) {
  const turns = new Map<string, RecordOfTurn>();
  const seed = () => Math.floor(random() * 0x100000000);
  const pick = (options: Prize[]) => options[Math.floor(random() * options.length)];
  const slots = slotTiers.map((tier) => ({
    tier,
    prize: pick(samples[tier - 1]),
    ready: 0,
    generation: 0,
  }));

  return {
    async startTurn() {
      const turn = {
        id: String(turns.size + 1),
        seed: seed(),
        restockMs: slots.map((slot) => Math.max(0, slot.ready - now())),
      };
      turns.set(turn.id, { ...turn, generation: slots.map((s) => s.generation), upgrades: [] });
      return turn;
    },
    async finishSolo(id, log) {
      const turn = turns.get(id)!;
      if (turn.result) return turn.result;
      const state = replay({ seed: turn.seed }, log);
      const { slot: index } = evaluateLanding(state);
      if (index === null) return (turn.result = { status: "miss" });
      const slot = slots[index];
      if (slot.ready > now() || slot.generation !== turn.generation[index]) {
        return (turn.result = { status: "snatched" });
      }
      if (!rollCatch(state, random())) return (turn.result = { status: "slipped" });
      const { prize, tier } = slot;
      slot.generation++;
      slot.ready = now() + 3000;
      slot.prize = pick(samples[tier - 1]);
      turn.upgrades = samples[tier].filter((p) => p.cents >= 2 * prize.cents);
      const prices = turn.upgrades.map((p) => p.cents);
      return (turn.result = {
        status: "caught",
        prize,
        offer: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
      });
    },
    async keep(id) {
      const turn = turns.get(id)!;
      if (turn.result?.status !== "caught" || turn.riskSeed !== undefined)
        throw new Error("Cannot keep");
      turn.kept = true;
    },
    async startRisk(id) {
      const turn = turns.get(id)!;
      if (!turn.upgrades.length || turn.kept) throw new Error("No upgrade");
      return (turn.riskSeed ??= seed());
    },
    async finishRisk(id, log) {
      const turn = turns.get(id)!;
      if (turn.riskSeed === undefined) throw new Error("No risk");
      if (turn.reward !== undefined) return turn.reward;
      const state = replay({ seed: turn.riskSeed, mode: "risk" }, log);
      return (turn.reward = rollCatch(state, random()) ? pick(turn.upgrades) : null);
    },
  } satisfies SoloService;
}
