import { SLOTS } from "../shared/contract";
import { seeded } from "../shared/geometry";
import { CENTRE } from "../shared/heap";
import { pileFor } from "../shared/pile";
import { publicFile } from "./files";

// Build Break's wordmarks, mirrored from https://buildbreak.sh/logos/.
// Convex's complete white logo comes from https://www.convex.dev/brand.
// Pair each with an accent from the partner's palette.
export const PARTNERS = ([
  ["WorkOS", "#6363f1"],
  ["Daytona", "#0099ff"],
  ["Firecrawl", "#fa5d19"],
  ["Treg", "#118453"],
  ["Photon", "#138a78"],
  ["Composio", "#0007cd"],
  ["Mastra", "#46f488"],
  ["Convex", "#ee342f"],
  ["AssemblyAI", "#3923c7"],
  ["Revyl", "#6238d2"],
  ["Supermemory", "#0562ef"],
  ["Sentry", "#fc45a5"],
  ["Entire", "#384674"],
  ["Hedra", "#f0614a"],
  ["Instabox", "#3ecf8e"],
  ["Anchor Browser", "#00b2ff"],
  ["Git Cafe", "#dc2f3a"],
] as const).map(([name, color]) => ({
  name,
  color,
  src: publicFile("/partners/" + name.toLowerCase().replaceAll(" ", "") + ".svg"),
}));

export function partnerFor(index: number) {
  return PARTNERS[index]!;
}

const indexOf = (partner: (typeof PARTNERS)[number]["name"]) =>
  PARTNERS.findIndex(({ name }) => name === partner);
const convex = indexOf("Convex");
/** Balls with the Convex mark in every filling: two to grab and three in the heap. */
export const CONVEX = { seats: 2, heap: 3 } as const;
const others = PARTNERS.flatMap((_, index) => (index === convex ? [] : [index]));
// Their strong blues take over a full machine, so each gets exactly one ball.
const single = [indexOf("Composio"), indexOf("Daytona")];
const repeated = others.filter((index) => !single.includes(index));

/**
 * The partner on every ball of a filling, in the order of `Pile.spheres`. Dealt from a deck
 * instead of drawn one by one, so everybody is in every machine and nobody crowds it. The seed
 * alone decides, which keeps the logos through a reload and in both views.
 */
export function dealPartners(seed?: number): number[] {
  const random = seeded((seed ?? 1225) ^ 0x5a17a);
  function shuffle(cards: readonly number[]) {
    const deck = [...cards];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }
    return deck;
  }
  const deck = shuffle(others);
  const grabbable = SLOTS.length - CONVEX.seats;
  const seats = shuffle([...deck.slice(0, grabbable), ...Array<number>(CONVEX.seats - 1).fill(convex)]);
  // The big ball in the middle is always Convex.
  seats.splice(CENTRE, 0, convex);

  // Whoever has no ball to grab goes to the front of the heap.
  const front = shuffle([convex, ...deck.slice(grabbable)]);
  const rest = Array<number>(CONVEX.heap - 1).fill(convex);
  const size = pileFor(seed).heap.length - front.length;
  // Even out the pile: those still on one ball come before those with two.
  while (rest.length < size) rest.push(...shuffle(repeated));
  return [...seats, ...front, ...shuffle(rest.slice(0, size))];
}
