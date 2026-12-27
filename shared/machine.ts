import { SLOTS, type Tier, type Word } from "./contract";

// The server and practice pile need only the tier of each numbered slot.
export const slotTiers: readonly Tier[] = SLOTS.map(({ tier }) => tier);
export const commands: readonly Word[] = ["left", "right", "forward", "back", "grab"];
