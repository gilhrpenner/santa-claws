import { SLOTS } from "./contract";
import { seeded } from "./geometry";
import { grasp } from "./grab";
import { fill, standard, type Pile } from "./heap";

/** Every present still in its place. */
export const fullPile = SLOTS.map(() => true);

/** A careful grab straight down has to work on every present, or nobody could ever win it. */
const fair = (pile: Pile) =>
  pile.seats.every(({ x, z }, i) => {
    const { status, grip } = grasp(pile, x, z, 0, i, fullPile, null);
    return status === "caught" && grip > 0.5;
  });

const fillings = new Map<number, Pile>();

/**
 * The filling for a seed: identical on the server, in every player's browser and in a replay.
 * Unseeded turns keep the original numbered landing coordinates.
 */
export function pileFor(seed?: number): Pile {
  if (seed === undefined) return standard;
  const known = fillings.get(seed);
  if (known) return known;
  const random = seeded(seed);
  let pile = standard;
  for (let n = 0; n < 48; n++) {
    const next = fill(random);
    if (!next || !fair(next)) continue;
    pile = next;
    break;
  }
  if (fillings.size >= 64) fillings.clear();
  fillings.set(seed, pile);
  return pile;
}

export const isPileSeed = (seed: number) => Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32;
export const freshPile = () => Math.floor(Math.random() * 2 ** 32);
