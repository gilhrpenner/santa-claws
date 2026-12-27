import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Tier } from "../shared/contract";
import { internalMutation, internalQuery } from "./_generated/server";
import { pool } from "./slots";
import { product, review, toy } from "./values";

export function band(cents: number): Tier | 4 {
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > 100_000_000) {
    throw new Error("Expected a positive price in US cents");
  }
  return cents < 5000 ? 1 : cents < 50000 ? 2 : cents <= 250000 ? 3 : 4;
}

export function source(url: string) {
  const parsed = new URL(url);
  if (
    !/^https?:$/.test(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    url.length > 2048
  ) {
    throw new Error("Invalid product URL");
  }
  parsed.hash = "";
  return parsed.href;
}

function validate(name: string, color: string) {
  if (!name.trim() || name.length > 100 || !/^#[0-9a-f]{6}$/i.test(color)) {
    throw new Error("Expected a product name and hex colour");
  }
}

const candidate = { ...toy.fields, sourceUrl: v.string() };
export const submit = internalMutation({
  args: candidate,
  returns: v.id("prizes"),
  handler: async (ctx, args) => {
    validate(args.name, args.color);
    const sourceUrl = source(args.sourceUrl);
    const prior = await ctx.db
      .query("prizes")
      .withIndex("by_sourceUrl", (q) => q.eq("sourceUrl", sourceUrl))
      .unique();
    if (prior) return prior._id;
    return ctx.db.insert("prizes", {
      ...args,
      sourceUrl,
      checkedAt: Date.now(),
      tier: band(args.cents),
      status: "pending",
    });
  },
});

export const list = internalQuery({
  args: { status: review, paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(v.object({ _id: v.id("prizes"), _creationTime: v.number(), ...product })),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, { status, paginationOpts }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("prizes")
      .withIndex("by_status_tier_cents", (q) => q.eq("status", status))
      .paginate({ ...paginationOpts, numItems: Math.min(64, paginationOpts.numItems) });
    return { page, isDone, continueCursor };
  },
});

const idArg = { id: v.id("prizes") };
export const edit = internalMutation({
  args: {
    ...idArg,
    name: v.optional(v.string()),
    cents: v.optional(v.number()),
    shape: v.optional(toy.fields.shape),
    color: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { id, ...changes }) => {
    const item = await ctx.db.get("prizes", id);
    if (!item?.sourceUrl || item.status === "approved")
      throw new Error("Edit a draft or rejected product");
    const edited = { ...item, ...changes };
    validate(edited.name, edited.color);
    const sourceUrl = source(changes.sourceUrl ?? item.sourceUrl);
    const prior = await ctx.db
      .query("prizes")
      .withIndex("by_sourceUrl", (q) => q.eq("sourceUrl", sourceUrl))
      .unique();
    if (prior && prior._id !== id) throw new Error("Duplicate source");
    await ctx.db.patch("prizes", id, {
      ...changes,
      sourceUrl,
      tier: band(edited.cents),
      status: "pending",
      checkedAt: Date.now(),
    });
  },
});

export const approve = internalMutation({
  args: idArg,
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const item = await ctx.db.get("prizes", id);
    if (item?.status !== "pending" || !item.sourceUrl) throw new Error("Review a pending product");
    if ((await pool(ctx, false, item.tier)).length >= 64) throw new Error("Band full");
    await ctx.db.patch("prizes", id, { status: "approved" });
  },
});

export const reject = internalMutation({
  args: idArg,
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const item = await ctx.db.get("prizes", id);
    if (!item?.sourceUrl) throw new Error("Cannot review samples");
    await ctx.db.patch("prizes", id, { status: "rejected" });
  },
});
