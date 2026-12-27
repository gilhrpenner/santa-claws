import { describe, expect, test } from "vitest";
import { CHUTE, SLOTS } from "../shared/contract";
import { fullPile } from "../shared/pile";
import { firstStart, replayAttempt } from "../shared/race";
import { evaluateLanding } from "../shared/sim";
import { aimAttempt } from "./roomBots";

describe.each(["keys", "voice"] as const)("a race bot on %s", (control) => {
  test.each(["first start", "chute"])("catches every present from the %s", (from) => {
    for (const pile of [undefined, 7, 123456]) {
      const start = from === "chute" ? { tick: 300, x: CHUTE.x, z: CHUTE.z } : firstStart(pile);
      for (const slot of SLOTS.keys()) {
        const plan = aimAttempt(start, slot, { pile, filled: fullPile, from: 310, control });
        const end = replayAttempt(start, plan.log, pile);
        expect(end, `slot ${slot}, pile ${pile}`).not.toBeNull();
        expect(evaluateLanding(end!)).toMatchObject({ slot, status: "caught" });
        expect(plan.log[0]!.tick).toBeGreaterThanOrEqual(310);
        expect(plan.tick - 310).toBeLessThan(240);
      }
    }
  });
});
