import { v, type Infer } from "convex/values";
import type { Prize } from "../shared/contract";
import { publicName } from "../shared/publicName";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  env,
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { checkPlayerSecret, credentials } from "./players";
import { pile } from "./slots";

export async function playing(ctx: MutationCtx, player: Doc<"players">, sample: boolean) {
  const run = await ctx.db
    .query("runs")
    .withIndex("by_player_sample_status", (q) =>
      q.eq("player", player._id).eq("sample", sample).eq("status", "playing"),
    )
    .unique();
  if (run) return run;
  const id = await ctx.db.insert("runs", {
    player: player._id,
    nickname: player.nickname,
    sample,
    status: "playing",
    canes: 10,
    haul: 0,
    prizes: [],
  });
  return (await ctx.db.get("runs", id))!;
}

export async function settle(
  ctx: MutationCtx,
  turn: Doc<"turns">,
  reward: Prize | null,
  refund = false,
) {
  const run = turn.runId && (await ctx.db.get("runs", turn.runId));
  if (!run || run.turnId !== turn._id || turn.status === "done") throw new Error("Inactive turn");
  const canes = run.canes + Number(refund);
  await ctx.db.patch("turns", turn._id, { status: "done", reward });
  await ctx.db.patch("runs", run._id, {
    turnId: undefined,
    canes,
    ...(reward && { haul: run.haul + reward.cents, prizes: [...run.prizes, reward] }),
    ...(canes === 0 && { status: "done" as const, day: new Date().toISOString().slice(0, 10) }),
  });
}

function findHaul(ctx: QueryCtx, run: Id<"runs">) {
  return ctx.db
    .query("hauls")
    .withIndex("by_run", (q) => q.eq("run", run))
    .unique();
}

/** The run this player just finished. */
export const latest = query({
  args: credentials,
  returns: v.union(
    v.object({ id: v.id("runs"), haul: v.number(), nickname: v.string(), saved: v.boolean() }),
    v.null(),
  ),
  handler: async (ctx, { playerKey }) => {
    const player = await checkPlayerSecret(ctx, playerKey);
    const [slot] = await pile(ctx, "public");
    if (!slot) return null;
    const run = await ctx.db
      .query("runs")
      .withIndex("by_player_sample_status", (q) =>
        q.eq("player", player._id).eq("sample", slot.sample).eq("status", "done"),
      )
      .order("desc")
      .first();
    if (!run) return null;
    const { _id: id, haul, nickname } = run;
    return { id, haul, nickname, saved: !!(await findHaul(ctx, id)) };
  },
});

async function claim(ctx: QueryCtx, playerKey: string, runId: Id<"runs">, account: string) {
  const player = await checkPlayerSecret(ctx, playerKey);
  const run = await ctx.db.get("runs", runId);
  if (!run || run.player !== player._id) throw new Error("Not your run");
  if (run.status !== "done" || !run.day) throw new Error("Run not finished");
  if (run.haul <= 0) throw new Error("Empty haul");
  const old = await findHaul(ctx, runId);
  const { sample, haul, day, nickname } = run;
  return {
    nickname,
    row: { run: runId, account, sample, haul, day },
    done: old && (old.account === account ? ("saved" as const) : ("taken" as const)),
  };
}

const claimArgs = { ...credentials, runId: v.id("runs"), account: v.string() };
const settled = v.union(v.literal("saved"), v.literal("taken"));
export const check = internalQuery({
  args: claimArgs,
  returns: v.object({ nickname: v.string(), done: v.union(settled, v.null()) }),
  handler: async (ctx, { playerKey, runId, account }) => {
    const { nickname, done } = await claim(ctx, playerKey, runId, account);
    return { nickname, done };
  },
});

export const record = internalMutation({
  args: { ...claimArgs, name: v.string() },
  returns: settled,
  handler: async (ctx, { playerKey, runId, account, name }) => {
    // Checked again here, in the transaction that writes.
    const { row, done } = await claim(ctx, playerKey, runId, account);
    if (done) return done;
    await ctx.db.insert("hauls", { ...row, name });
    return "saved";
  },
});

async function workos(path: string, key: string) {
  const response = await fetch("https://api.workos.com/user_management/users/" + path, {
    headers: { Authorization: "Bearer " + key },
    redirect: "error",
  });
  // The body can hold personal data. Never put it in an error or a log.
  if (!response.ok) throw new Error("WorkOS refused");
  return response.json();
}

/** Needs both proofs: the player secret that owns the run and a signed-in GitHub account. */
export const save = action({
  args: {
    ...credentials,
    runId: v.id("runs"),
    // The nickname is the default. Showing the GitHub first name is the player's own choice.
    github: v.boolean(),
    // The exact name the player agreed to publish.
    name: v.string(),
  },
  returns: v.union(
    settled,
    v.literal("sign in"),
    v.literal("not github"),
    v.literal("wrong name"),
    v.literal("unavailable"),
  ),
  handler: async (
    ctx,
    { playerKey, runId, github, name },
  ): Promise<
    Infer<typeof settled> | "sign in" | "not github" | "wrong name" | "unavailable"
  > => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return "sign in";
    const args = { playerKey, runId, account: identity.tokenIdentifier };
    const { nickname, done } = await ctx.runQuery(internal.runs.check, args);
    if (done) return done;
    const key = env.WORKOS_API_KEY;
    if (!key || !/^user_\w+$/.test(identity.subject)) return "unavailable";
    let shown = nickname;
    try {
      // The token doesn't say how somebody signed in, and other methods may be on.
      const identities = await workos(identity.subject + "/identities", key);
      if (!Array.isArray(identities)) return "unavailable";
      // The API spells it "GithubOAuth", its docs and SDK "GitHubOAuth".
      if (!identities.some((other) => /^GithubOAuth$/i.test(other?.provider))) return "not github";
      if (github) shown = publicName((await workos(identity.subject, key)).first_name);
    } catch {
      return "unavailable";
    }
    if (!name || name !== shown) return "wrong name";
    return ctx.runMutation(internal.runs.record, { ...args, name });
  },
});

const scores = v.array(v.object({ name: v.string(), haul: v.number() }));
export const board = query({
  args: { ...credentials, day: v.string() },
  returns: v.object({ today: scores, allTime: scores }),
  handler: async (ctx, { playerKey, day }) => {
    await checkPlayerSecret(ctx, playerKey);
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error("Expected UTC day");
    const [slot] = await pile(ctx, "public");
    if (!slot) return { today: [], allTime: [] };
    const { sample } = slot;
    // Never read scores from `runs`: those belong to guests.
    const [today, allTime] = await Promise.all([
      ctx.db
        .query("hauls")
        .withIndex("by_sample_day_haul", (q) => q.eq("sample", sample).eq("day", day))
        .order("desc")
        .take(5),
      ctx.db
        .query("hauls")
        .withIndex("by_sample_haul", (q) => q.eq("sample", sample))
        .order("desc")
        .take(5),
    ]);
    const score = ({ name, haul }: Doc<"hauls">) => ({ name, haul });
    return { today: today.map(score), allTime: allTime.map(score) };
  },
});
