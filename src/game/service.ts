import { SLOT_TIER, type Input, type Prize } from "../../shared/contract";
import { evaluateLanding, replay, rollCatch } from "../../shared/sim";

export type Turn = { id: string; seed: number; restockMs: number[] };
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
  startRisk(id: string): Promise<number>;
  finishRisk(id: string, log: readonly Input[]): Promise<Prize | null>;
}

// Toy catalogue for offline play. Never expose the contents of an unopened slot.
const samples: Prize[][] = [
  [
    { name: "Cocoa cauldron", cents: 2900, shape: "mug", color: "#e24355" },
    { name: "Elf earmuffs", cents: 3900, shape: "hat", color: "#449f8c" },
    { name: "Gingerbread bear", cents: 4500, shape: "plush", color: "#db7939" },
  ],
  [
    { name: "Blizzard boots", cents: 9500, shape: "shoe", color: "#7552be" },
    { name: "Candy cane radar", cents: 24500, shape: "gadget", color: "#28c4bf" },
    { name: "Snowball launcher", cents: 41000, shape: "tool", color: "#dd5a3c" },
  ],
  [
    { name: "Rocket sled", cents: 55000, shape: "vehicle", color: "#d64c4c" },
    { name: "Pocket North Pole", cents: 87500, shape: "box", color: "#359fc0" },
    { name: "Bottled aurora", cents: 145000, shape: "bottle", color: "#69e8a7" },
  ],
  [
    { name: "Time-travel toaster", cents: 260000, shape: "gadget", color: "#ffad40" },
    { name: "Flying cookie car", cents: 310000, shape: "vehicle", color: "#be5c38" },
    { name: "Unlimited pudding", cents: 345000, shape: "food", color: "#8763b3" },
  ],
];

type RecordOfTurn = Turn & {
  generation: number[];
  result?: Outcome;
  upgrades: Prize[];
  kept?: boolean;
  riskSeed?: number;
  reward?: Prize | null;
};

export function createSampleService(random = Math.random, now = () => performance.now()): SoloService {
  const turns = new Map<string, RecordOfTurn>();
  const seed = () => Math.floor(random() * 0x100000000);
  const pick = (options: Prize[]) => options[Math.floor(random() * options.length)];
  const slots = SLOT_TIER.map((tier) => ({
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
  };
}
