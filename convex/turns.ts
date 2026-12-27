import { slotTiers } from "../shared/machine";
import { v, type Infer } from "convex/values";
import { TICKS_PER_SECOND, type Input, type Prize, type Tier } from "../shared/contract";
import { isPileSeed } from "../shared/pile";
import { evaluateAttempt, evaluateLanding, replay } from "../shared/sim";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx } from "./_generated/server";
import { record } from "./jackpot";
import { checkPlayerSecret, credentials, touch } from "./players";
import { playing, settle } from "./runs";
import { pick, pile, pool, redraw, take, unwrap } from "./slots";
import { caught, input, outcome, toy } from "./values";

const turnArgs = { ...credentials, turnId: v.id("turns") };
const finishArgs = { ...turnArgs, log: v.array(input) };
const seed = () => Math.floor(Math.random() * 0x100000000);
// A final log may be in flight when the 20s/8s client clock runs out.
const grace = 2000;
const decisionMs = 120_000;

async function owned(ctx: MutationCtx, args: { playerKey: string; turnId: Id<"turns"> }) {
  const player = await checkPlayerSecret(ctx, args.playerKey);
  const turn = await ctx.db.get("turns", args.turnId);
  if (!turn?.runId || turn.pilot !== player._id) throw new Error("Not your solo turn");
  return { turn, player };
}

function simulate(turn: Doc<"turns">, log: Input[]) {
  const risk = turn.status === "risking";
  const limit = (risk ? 8 : 20) * TICKS_PER_SECOND;
  if (log.length > 400) throw new Error("Too many inputs");
  let tick = -1,
    seq = -1,
    highest = -1;
  const yells = new Map<number, Input["control"]>();
  for (const event of log) {
    if (
      event.player !== 0 ||
      !Number.isSafeInteger(event.tick) ||
      event.tick < 0 ||
      event.tick < tick ||
      event.tick >= limit ||
      !Number.isSafeInteger(event.seq) ||
      event.seq <= seq ||
      !Number.isSafeInteger(event.yell) ||
      event.yell < 0
    ) {
      throw new Error("Invalid input order");
    }
    if (event.kind === "hold") {
      if (!(event.level >= 0 && event.level <= 1)) throw new Error("Invalid level");
      if (event.yell > highest) {
        highest = event.yell;
        yells.set(highest, event.control);
      }
    }
    // Earlier yells may still have a word in flight. The shared simulation
    // ignores stale holds, expires inactive yells and applies the 90-tick cutoff.
    if (yells.get(event.yell) !== event.control) throw new Error("Invalid yell");
    tick = event.tick;
    seq = event.seq;
  }
  const jackpotSlot = turn.result?.status === "caught" ? turn.result.slot : undefined;
  const round = risk
    ? ({ seed: turn.riskSeed!, mode: "risk", jackpotSlot } as const)
    : { seed: turn.seed };
  const state = replay({ ...round, pile: turn.pile }, log);
  if (tick >= state.tick) throw new Error("Input after grab");
  if (state.tick * 1000 > (Date.now() - turn.startsAt + 500) * TICKS_PER_SECOND) {
    throw new Error("Turn ran too fast");
  }
  return state;
}

/** The only way a solo turn ends. The jackpot commits with the haul or not at all. */
async function finish(
  ctx: MutationCtx,
  turn: Doc<"turns">,
  reward: Prize | null,
  refund = false,
) {
  await settle(ctx, turn, reward, refund);
  await record(ctx, turn, reward);
}

async function expire(ctx: MutationCtx, turn: Doc<"turns">) {
  const pending = turn.status === "deciding";
  if (turn.status === "done" || Date.now() < turn.endsAt + (pending ? 0 : grace)) return false;
  if (turn.status === "aiming") {
    await ctx.db.patch("turns", turn._id, { result: { status: "miss" } });
  }
  await finish(ctx, turn, pending && turn.result?.status === "caught" ? turn.result.prize : null);
  return true;
}

export const timeout = internalMutation({
  args: { turnId: v.id("turns") },
  returns: v.null(),
  handler: async (ctx, { turnId }) => {
    const turn = await ctx.db.get("turns", turnId);
    // A timer from the previous phase can race a grab, keep or upgrade.
    if (turn?.runId) await expire(ctx, turn);
  },
});

const snapshot = v.object({
  id: v.id("turns"),
  seed: v.number(),
  pile: v.optional(v.number()),
  restockMs: v.array(v.number()),
  canes: v.number(),
  haul: v.number(),
  prizes: v.array(toy),
  elapsedMs: v.number(),
  phase: v.union(v.literal("aiming"), v.literal("deciding"), v.literal("risking")),
  decision: v.union(caught, v.null()),
});

export const startTurn = mutation({
  // The filling in front of the player. All of them are fair, so any seed will do.
  args: { ...credentials, pile: v.optional(v.number()) },
  returns: snapshot,
  handler: async (ctx, { playerKey, pile: filling }): Promise<Infer<typeof snapshot>> => {
    const player = await checkPlayerSecret(ctx, playerKey);
    if (filling !== undefined && !isPileSeed(filling)) throw new Error("Invalid pile");
    const slots = await pile(ctx, "public");
    if (slots.length !== slotTiers.length) throw new Error("No pile published");
    await touch(ctx, player);
    let run = await playing(ctx, player, slots[0].sample);
    let turn = run.turnId ? await ctx.db.get("turns", run.turnId) : null;
    if (turn && (await expire(ctx, turn))) {
      run = await playing(ctx, player, slots[0].sample);
      turn = null;
    }
    const now = Date.now();
    if (!turn) {
      // A new game, not just the next cane.
      if (run.canes === 10) await redraw(ctx, "public");
      const endsAt = now + 20_000;
      const turnId = await ctx.db.insert("turns", {
        machine: "public",
        pilot: player._id,
        runId: run._id,
        seed: seed(),
        pile: filling,
        startsAt: now,
        endsAt,
        status: "aiming",
        generations: slots.map((s) => s.generation),
      });
      run.canes--;
      await ctx.db.patch("runs", run._id, { canes: run.canes, turnId });
      await ctx.scheduler.runAt(endsAt + grace, internal.turns.timeout, { turnId });
      turn = (await ctx.db.get("turns", turnId))!;
    }
    if (turn.status === "done") throw new Error("Inactive turn");
    return {
      id: turn._id,
      seed: turn.riskSeed ?? turn.seed,
      pile: turn.pile,
      restockMs: slots.map((s) => Math.max(0, (s.restockAt ?? now) - now)),
      canes: run.canes,
      haul: run.haul,
      prizes: run.prizes,
      elapsedMs: now - turn.startsAt,
      phase: turn.status,
      decision: turn.result?.status === "caught" ? turn.result : null,
    };
  },
});

export const finishSolo = mutation({
  args: finishArgs,
  returns: outcome,
  handler: async (ctx, args): Promise<Infer<typeof outcome>> => {
    const { turn, player } = await owned(ctx, args);
    if (turn.result) return turn.result;
    if (turn.status !== "aiming") throw new Error("Not aiming");
    if (await expire(ctx, turn)) return { status: "miss" };
    const state = simulate(turn, args.log);
    const slots = await pile(ctx, turn.machine);
    const { slot: index, slipAt } = evaluateAttempt(state, slots.map((s) => !!s.prizeId));
    const slot = index === null ? null : slots[index];
    let result: Infer<typeof outcome>;
    if (index === null) result = { status: "miss" };
    else if (!slot?.prizeId || slot.generation !== turn.generations[index])
      result = { status: "snatched" };
    else if (slipAt !== null) result = { status: "slipped", slipAt };
    else {
      const item = await ctx.db.get("prizes", slot.prizeId);
      if (item?.status !== (slot.sample ? "sample" : "approved")) {
        result = { status: "snatched" };
      } else {
        const prize = unwrap(item);
        const upgrades = await pool(ctx, slot.sample, (slot.tier + 1) as Tier | 4, 2 * prize.cents);
        const offer = upgrades.length
          ? { min: upgrades[0].cents, max: upgrades[upgrades.length - 1].cents }
          : null;
        result = { status: "caught", prize, slot: index, offer };
        const startsAt = Date.now();
        const endsAt = startsAt + decisionMs;
        await ctx.db.patch("turns", turn._id, {
          result,
          status: "deciding",
          startsAt,
          endsAt,
          ...(offer && { upgrade: unwrap(pick(upgrades)) }),
        });
        await ctx.scheduler.runAt(endsAt, internal.turns.timeout, { turnId: turn._id });
        await ctx.db.insert("grabs", {
          machine: turn.machine,
          sample: slot.sample,
          nickname: player.nickname,
          prize,
        });
      }
      await take(ctx, slot);
      if (result.status === "caught") return result;
    }
    await ctx.db.patch("turns", turn._id, { result });
    await finish(ctx, turn, null, result.status === "snatched");
    return result;
  },
});

export const keep = mutation({
  args: turnArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { turn } = await owned(ctx, args);
    if (turn.result?.status !== "caught" || turn.riskSeed !== undefined)
      throw new Error("Cannot keep");
    if (turn.status === "deciding") await finish(ctx, turn, turn.result.prize);
  },
});

export const startRisk = mutation({
  args: turnArgs,
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, args): Promise<number | null> => {
    const { turn } = await owned(ctx, args);
    if (turn.riskSeed !== undefined) return turn.riskSeed;
    if (!turn.upgrade) throw new Error("No upgrade");
    if (turn.status === "done" || (await expire(ctx, turn))) return null; // already kept
    if (turn.status !== "deciding") throw new Error("No pending choice");
    const riskSeed = seed();
    const startsAt = Date.now();
    const endsAt = startsAt + 8000;
    await ctx.db.patch("turns", turn._id, { status: "risking", startsAt, endsAt, riskSeed });
    await ctx.scheduler.runAt(endsAt + grace, internal.turns.timeout, { turnId: turn._id });
    return riskSeed;
  },
});

export const finishRisk = mutation({
  args: finishArgs,
  returns: v.union(toy, v.null()),
  handler: async (ctx, args) => {
    const { turn } = await owned(ctx, args);
    if (turn.riskSeed === undefined || !turn.upgrade) throw new Error("No risk");
    if (turn.status === "done") return turn.reward ?? null;
    if (turn.status !== "risking") throw new Error("No risk");
    if (await expire(ctx, turn)) return null;
    const reward = evaluateLanding(simulate(turn, args.log)).status === "caught" ? turn.upgrade : null;
    await finish(ctx, turn, reward);
    return reward;
  },
});
