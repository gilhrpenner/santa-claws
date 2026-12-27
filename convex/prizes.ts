import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Tier } from "../shared/contract";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { pick, pool } from "./slots";
import { card, prizeJob, product, refreshResult, review } from "./values";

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
  for (const key of Array.from(parsed.searchParams.keys()))
    if (/^(utm_.*|gclid|fbclid|msclkid|srsltid)$/i.test(key)) parsed.searchParams.delete(key);
  return parsed.href;
}

function validate(name: string, color: string) {
  if (!name.trim() || name.length > 100 || !/^#[0-9a-f]{6}$/i.test(color)) {
    throw new Error("Expected a product name and hex colour");
  }
}

/**
 * Swaps a product out of every capsule holding it for another of the same tier, so
 * it can leave that tier without costing anyone a present mid-grab. Refuses, changing
 * nothing, when fewer than `keep` others would be left.
 */
async function withdraw(ctx: MutationCtx, item: Doc<"prizes">, keep: number) {
  const others = (await pool(ctx, false, item.tier)).filter((p) => p._id !== item._id);
  if (others.length < keep) return false;
  const held = await ctx.db
    .query("slots")
    .withIndex("by_prizeId", (q) => q.eq("prizeId", item._id))
    .take(501);
  if (held.length > 500) return false;
  for (const slot of held) await ctx.db.patch("slots", slot._id, { prizeId: pick(others)._id });
  return true;
}

const candidate = { ...card, sourceUrl: v.string() };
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
      sourceName: args.name,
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
    shape: v.optional(card.shape),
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
      failures: undefined,
      ...(sourceUrl !== item.sourceUrl && { sourceName: undefined }),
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
    // The last of its tier has no stand-in. A grab at it is refunded instead.
    if (item.status === "approved") await withdraw(ctx, item, 1);
    await ctx.db.patch("prizes", id, { status: "rejected" });
  },
});

// ── Hourly refresh ──────────────────────────────────────────────────────────
// `prizeIngest.hourly` calls these. Play only ever reads the stock they leave behind.

const HOUR = 3_600_000;
/** Firecrawl's list prices: a search, and a page read with JSON extraction. */
const SEARCH_CREDITS = 2;
const DISCOVERY_PAGE = 5;
/** One basic scrape per hour plus one search and JSON extraction per UTC day. */
export const DAILY_CREDITS = 31;
const REFRESH_PAGES = 1;
/** Searches stop once every tier holds this many. Retired products reopen the gap. */
const TARGET = 24;
/** A refresh never leaves a tier with fewer than this. */
const FLOOR = 3;
const MAX_FAILURES = 3;
/** Automatic finds must cost between $5 and $25,000. */
const AUTO_CENTS = [500, 2_500_000];

/** Shops that sell their own range at listed US prices. Discovery trusts nowhere else. */
export const stores = [
  "uncommongoods.com",
  "hammacher.com",
  "mcphee.com",
  "vat19.com",
  "giantmicrobes.com",
  "faoschwarz.com",
  "lego.com",
  "sharperimage.com",
  "neimanmarcus.com",
  "williams-sonoma.com",
  "costco.com",
  "bestbuy.com",
  "target.com",
];
const host = (url: string) => new URL(url).hostname.replace(/^www\./, "");
export const sameHost = (a: string, b: string) => host(a) === host(b);

/** A single product's page at a trusted shop, over https. */
export function trusted(url: string) {
  if (!URL.canParse(url) || url.length > 500) return false;
  const { protocol, pathname, username, port } = new URL(url);
  return (
    protocol === "https:" &&
    !username &&
    !port &&
    stores.includes(host(url)) &&
    /\/(products?|item|p)\/.|\.p$|\.product\./.test(pathname)
  );
}

const banned =
  /\b(sex\w*|erotic\w*|vibrators?|dildos?|lingerie|nudes?|bondage|fetish|guns?|rifles?|pistols?|revolvers?|ammo|ammunition|firearms?|knife|knives|swords?|daggers?|machetes?|axes?|crossbows?|tasers?|stun|pepper spray|grenades?|explosives?|fireworks?|alcohol\w*|whisk(e)?y|vodka|tequila|bourbon|wines?|beers?|liquor|cannabis|cbd|thc|marijuana|weed|vapes?|e-?cig\w*|cigar\w*|tobacco|nicotine|hookah|bongs?|drugs?|supplements?|gift ?cards?|e-?gift|subscriptions?|memberships?|refurbished|pre-?owned|used|open[- ]box|replacement|warranty|nazi|confederate|recalled)\b/i;
/** Words fit to show a family, with no markup, links or control characters. */
export const suitable = (text: string) =>
  !banned.test(text) && /^[\p{L}\p{N}\p{P}\p{S}\p{Zs}]+$/u.test(text) && !/[<>{}]|https?:|www\./i.test(text);

const words = (name: string) => new Set(name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const key = (name: string) => [...words(name)].sort().join(" ");
/** Whether two names plausibly describe one product: half of the shorter one matches. */
function alike(a: string, b: string) {
  const [x, y] = [words(a), words(b)];
  const shared = [...x].filter((word) => y.has(word)).length;
  return shared > 0 && shared * 2 >= Math.min(x.size, y.size);
}

const phrases: Record<Tier | 4, string[]> = {
  1: [
    "ridiculous gag gift",
    "weird novelty mug",
    "giant gummy candy",
    "absurd plush toy",
    "silly desk toy",
    "funny slippers",
  ],
  2: [
    "ridiculous kitchen gadget",
    "giant stuffed animal",
    "novelty snack machine",
    "unusual game gift",
    "huge building set",
    "wearable sleeping bag",
  ],
  3: [
    "extravagant arcade machine",
    "ride-on toy car for grown-ups",
    "giant outdoor game",
    "luxury massage gadget",
    "robot companion",
    "enormous collector set",
  ],
  4: [
    "outrageously extravagant gift",
    "luxury arcade cabinet",
    "full-size golf simulator",
    "personal submarine or hovercraft",
    "life-size animal sculpture",
    "massage chair",
  ],
};

const job = (ctx: QueryCtx) => ctx.db.query("prizeJob").unique();

export const configure = internalMutation({
  args: { enabled: v.boolean(), autoApprove: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { enabled, autoApprove }) => {
    const row = await job(ctx);
    if (row)
      await ctx.db.patch("prizeJob", row._id, {
        enabled,
        autoApprove: autoApprove ?? row.autoApprove,
      });
    else
      await ctx.db.insert("prizeJob", {
        enabled,
        autoApprove: autoApprove ?? true,
        runs: 0,
        day: "",
        credits: 0,
        leaseUntil: 0,
        seen: [],
      });
  },
});

/** For the operator: the switch, today's spending, the last run and approved stock by tier. */
export const refreshStatus = internalQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      enabled: v.boolean(),
      autoApprove: v.boolean(),
      day: v.string(),
      credits: v.number(),
      last: prizeJob.last,
      stock: v.array(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const row = await job(ctx);
    if (!row) return null;
    const { enabled, autoApprove, day, credits, last } = row;
    const tiers = await Promise.all(([1, 2, 3, 4] as const).map((t) => pool(ctx, false, t)));
    return { enabled, autoApprove, day, credits, last, stock: tiers.map((t) => t.length) };
  },
});

/** Reserves one run and its worst-case cost, or returns null if it must not spend. */
export const claimRun = internalMutation({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      due: v.array(v.object({ id: v.id("prizes"), url: v.string() })),
      phrase: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx) => {
    const now = Date.now();
    const row = await job(ctx);
    if (!row?.enabled || row.leaseUntil > now) return null;
    // Rows never tried have no attempt time and sort first.
    const due = await ctx.db
      .query("prizes")
      .withIndex("by_status_attemptedAt", (q) =>
        q.eq("status", "approved").lt("attemptedAt", now - 20 * HOUR),
      )
      .take(REFRESH_PAGES);
    const day = new Date(now).toISOString().slice(0, 10);
    let phrase: string | null = null;
    if (row.day !== day) {
      const short: (Tier | 4)[] = [];
      for (const tier of [1, 2, 3, 4] as const)
        if ((await pool(ctx, false, tier)).length < TARGET) short.push(tier);
      const date = Math.floor(now / (24 * HOUR));
      if (short.length) {
        const options = phrases[short[date % short.length]];
        phrase = options[Math.floor(date / short.length) % options.length];
      }
    }
    const cost = due.length + (phrase ? SEARCH_CREDITS + DISCOVERY_PAGE : 0);
    const credits = (row.day === day ? row.credits : 0) + cost;
    if (!cost || credits > DAILY_CREDITS) return null;
    // Marked before the request, so a page that always fails cannot hog the queue.
    for (const item of due) await ctx.db.patch("prizes", item._id, { attemptedAt: now });
    await ctx.db.patch("prizeJob", row._id, {
      day,
      credits,
      runs: row.runs + 1,
      leaseUntil: now + HOUR / 4,
    });
    return { due: due.map((item) => ({ id: item._id, url: item.sourceUrl! })), phrase };
  },
});

export const finishRun = internalMutation({
  args: refreshResult.fields,
  returns: v.null(),
  handler: async (ctx, result) => {
    const row = await job(ctx);
    if (row)
      await ctx.db.patch("prizeJob", row._id, { leaseUntil: 0, last: { at: Date.now(), ...result } });
  },
});

/** Records a price check. An unreadable or implausible page keeps the last good price. */
export const confirm = internalMutation({
  args: {
    id: v.id("prizes"),
    found: v.union(v.null(), v.object({ name: v.string(), cents: v.number() })),
  },
  returns: v.boolean(),
  handler: async (ctx, { id, found }) => {
    const item = await ctx.db.get("prizes", id);
    // A reviewer may have pulled it while the page loaded.
    if (item?.status !== "approved") return false;
    if (
      found &&
      (!item.sourceName || alike(item.sourceName, found.name)) &&
      found.cents >= item.cents / 2 &&
      found.cents <= item.cents * 2
    ) {
      const tier = band(found.cents);
      const moves = tier !== item.tier;
      if (!moves || ((await pool(ctx, false, tier)).length < 64 && (await withdraw(ctx, item, FLOOR)))) {
        await ctx.db.patch("prizes", id, {
          cents: found.cents,
          tier,
          sourceName: found.name,
          checkedAt: Date.now(),
          failures: 0,
        });
        return true;
      }
    }
    const failures = (item.failures ?? 0) + 1;
    const retire = failures >= MAX_FAILURES && (await withdraw(ctx, item, FLOOR));
    await ctx.db.patch("prizes", id, { failures, ...(retire && { status: "retired" as const }) });
    return false;
  },
});

/** Picks the first search hit never tried before and remembers it. */
export const claimPage = internalMutation({
  args: { urls: v.array(v.string()) },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { urls }) => {
    const row = await job(ctx);
    if (!row) return null;
    for (const url of urls.slice(0, 10)) {
      if (!trusted(url)) continue;
      const sourceUrl = source(url);
      if (row.seen.includes(sourceUrl) || (await bySource(ctx, sourceUrl))) continue;
      await ctx.db.patch("prizeJob", row._id, { seen: [...row.seen, sourceUrl].slice(-300) });
      return sourceUrl;
    }
    return null;
  },
});

const bySource = (ctx: MutationCtx, sourceUrl: string) =>
  ctx.db
    .query("prizes")
    .withIndex("by_sourceUrl", (q) => q.eq("sourceUrl", sourceUrl))
    .first();

/** Adds an automatic find, or says why not. */
export const discover = internalMutation({
  args: candidate,
  returns: v.string(),
  handler: async (ctx, args) => {
    validate(args.name, args.color);
    const row = await job(ctx);
    if (!row?.enabled) return "switched off";
    if (!trusted(args.sourceUrl)) return "untrusted page";
    if (!suitable(args.name)) return "unsuitable";
    if (!(args.cents >= AUTO_CENTS[0] && args.cents <= AUTO_CENTS[1])) return "implausible price";
    const sourceUrl = source(args.sourceUrl);
    if (await bySource(ctx, sourceUrl)) return "duplicate";
    // One product can be sold at several addresses. A reviewer's no covers them all.
    for (const status of ["approved", "pending", "rejected"] as const) {
      const known = await ctx.db
        .query("prizes")
        .withIndex("by_status_attemptedAt", (q) => q.eq("status", status))
        .order("desc")
        .take(256);
      if (known.some((p) => [p.name, p.sourceName ?? ""].some((n) => key(n) === key(args.name))))
        return "duplicate";
    }
    const tier = band(args.cents);
    if ((await pool(ctx, false, tier)).length >= 64) return "tier full";
    const now = Date.now();
    await ctx.db.insert("prizes", {
      ...args,
      sourceUrl,
      sourceName: args.name,
      auto: true,
      checkedAt: now,
      attemptedAt: now,
      tier,
      status: row.autoApprove ? "approved" : "pending",
    });
    return row.autoApprove ? "added" : "sent to review";
  },
});
