/** The rules of the global jackpot and the daily challenges. All of it is virtual score. */

/** A rare card. It is recorded in the history, and winning one on a jackpot try wins the pot. */
export const RARE_CENTS = 50_000;
export const POT = {
  /** What a new pot starts with. */
  start: 10_000,
  /** Keeps a pot stuffed by throwaway players within reason. */
  max: 1_000_000,
  /** What each finished daily challenge adds to it, for everybody. */
  challenge: 10_000,
} as const;

export const potAfter = (cents: number, added: number) => Math.min(POT.max, cents + added);

/** Everything counted in one player's UTC day. Only cards that made it into a haul count. */
export type Progress = { cards: number; cents: number; rares: number; upgrades: number };
export const noProgress: Progress = { cards: 0, cents: 0, rares: 0, upgrades: 0 };

export type Challenge = { label: string; count: keyof Progress; goal: number };

const challenges: readonly (readonly Challenge[])[] = [
  [
    { label: "Keep 3 cards", count: "cards", goal: 3 },
    { label: "Keep 5 cards", count: "cards", goal: 5 },
    { label: "Keep 7 cards", count: "cards", goal: 7 },
  ],
  [
    { label: "Collect $250 in cards", count: "cents", goal: 25_000 },
    { label: "Collect $500 in cards", count: "cents", goal: 50_000 },
    { label: "Collect $1,000 in cards", count: "cents", goal: 100_000 },
  ],
  [
    { label: "Win a jackpot try", count: "upgrades", goal: 1 },
    { label: "Win a $500+ card", count: "rares", goal: 1 },
    { label: "Win 2 jackpot tries", count: "upgrades", goal: 2 },
  ],
];

export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** One challenge of each kind, the same for everybody. The set repeats after 27 days. */
export function challengesFor(day: string): Challenge[] {
  const n = Date.parse(day + "T00:00Z") / 86_400_000;
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Expected UTC day");
  return challenges.map((kind, i) => kind[Math.floor(n / 3 ** i) % 3]);
}

export const isDone = ({ count, goal }: Challenge, progress: Progress) => progress[count] >= goal;
