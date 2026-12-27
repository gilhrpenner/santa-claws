import { SLOT_TIER, type Tier, type Word } from "./contract";

// The server and practice pile need only the tier of each numbered slot.
export const slotTiers: readonly Tier[] = SLOT_TIER;
export const commands: readonly Word[] = ["left", "right", "grab"];
