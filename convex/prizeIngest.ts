import { v, type Infer } from "convex/values";
import type { ToyShape } from "../shared/contract";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalAction, type ActionCtx } from "./_generated/server";
import { sameHost, source, stores, suitable, trusted } from "./prizes";
import { storePrice } from "./storePrice";
import { refreshResult } from "./values";

const suggestions: [RegExp, ToyShape, string][] = [
  [/cup|mug|coffee/i, "mug", "#d74450"],
  [/hat|cap\b|beanie/i, "hat", "#1b9982"],
  [/phone|laptop|camera|console|headphone|speaker|tablet|watch/i, "gadget", "#579dc2"],
  [/plush|teddy|bear|doll/i, "plush", "#da944d"],
  [/bottle|flask|perfume/i, "bottle", "#5dbb98"],
  [/sneaker|shoe|boot/i, "shoe", "#8457ca"],
  [/drill|hammer|tool/i, "tool", "#ffad36"],
  [/chocolate|cookie|candy/i, "food", "#b06847"],
  [/car\b|bike|truck|scooter|train/i, "vehicle", "#e04442"],
];

class FirecrawlError extends Error {
  constructor(readonly status: number) {
    super("Firecrawl request failed (" + status + ")");
  }
}

class InvalidResult extends Error {}

async function firecrawl(endpoint: "search" | "scrape", body: object) {
  const key = env.FIRECRAWL_API_KEY;
  if (!key) throw new Error("Set FIRECRAWL_API_KEY in Convex");
  const response = await fetch("https://api.firecrawl.dev/v2/" + endpoint, {
    method: "POST",
    redirect: "error",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, timeout: 45_000 }),
  });
  if (!response.ok) throw new FirecrawlError(response.status);
  const result = await response.json();
  if (!result?.success || !result.data) throw new InvalidResult("Invalid Firecrawl result");
  return result.data;
}

const checks = {
  singleProduct: "The page sells exactly one new product at this price",
  familyFriendly: "The product is safe and suitable for a family Christmas game",
  funGift: "A giftable physical object that is silly, surprising, oversized or extravagant",
};

/** Reads one live product page. Null unless it has a clear name and price in US dollars, or "blocked" if the shop turned Firecrawl away. */
async function read(url: string, judge = false, recheck = false) {
  const data = await firecrawl("scrape", {
    url,
    location: { country: "US" },
    maxAge: 0,
    proxy: "basic",
    formats: recheck ? ["rawHtml"] : [
      {
        type: "json",
        prompt:
          "One product only. Extract its name, current price in dollars and explicit ISO currency. Omit missing or ambiguous values. Do not convert currencies.",
        schema: {
          type: "object",
          properties: {
            name: { type: "string" },
            price: { type: "number" },
            currency: { type: "string" },
            ...(judge &&
              Object.fromEntries(
                Object.entries(checks).map(([name, description]) => [
                  name,
                  { type: "boolean", description },
                ]),
              )),
          },
        },
      },
    ],
  });
  if ([401, 403, 429].includes(data.metadata?.statusCode)) return "blocked";
  const product = recheck ? storePrice(data.rawHtml ?? "") : data.json;
  if (recheck && !product && !(data.metadata?.statusCode >= 400)) return "blocked";
  if (
    product?.currency !== "USD" ||
    typeof product.name !== "string" ||
    typeof product.price !== "number" ||
    data.metadata?.statusCode >= 400
  )
    return null;
  const name = product.name.trim();
  const cents = Math.round(product.price * 100);
  if (
    !name ||
    name.length > 100 ||
    !(cents > 0 && cents <= 100_000_000) ||
    Math.abs(product.price * 100 - cents) > 1e-6
  )
    return null;
  // Where any redirects ended up, if Firecrawl says.
  const final = data.metadata?.url ?? data.metadata?.sourceURL;
  return {
    name,
    cents,
    url: typeof final === "string" && URL.canParse(final) ? final : url,
    passed: Object.keys(checks).every((check) => product[check] === true),
  };
}

function looks(name: string) {
  const match = suggestions.find(([pattern]) => pattern.test(name));
  return { shape: match?.[1] ?? ("box" as const), color: match?.[2] ?? "#e85264" };
}

async function ingest(ctx: ActionCtx, urls: string[]) {
  if (!urls.length || urls.length > 12) throw new Error("Provide 1–12 product URLs");
  const ids: Id<"prizes">[] = [];
  for (const url of new Set(urls.map(source))) {
    const product = await read(url);
    if (!product || product === "blocked") continue;
    const { name, cents } = product;
    ids.push(
      await ctx.runMutation(internal.prizes.submit, { sourceUrl: url, name, cents, ...looks(name) }),
    );
  }
  return ids;
}

/** One search and at most one page. Returns what came of it. */
async function explore(ctx: ActionCtx, phrase: string): Promise<string> {
  const data = await firecrawl("search", {
    query: phrase,
    country: "US",
    sources: ["web"],
    includeDomains: stores,
    limit: 10,
  });
  const hits: { url?: unknown; title?: unknown }[] = Array.isArray(data.web) ? data.web : [];
  const urls = hits.flatMap(({ url, title }) =>
    typeof url === "string" && trusted(url) && suitable(typeof title === "string" ? title : "-")
      ? [url]
      : [],
  );
  if (!urls.length) return `no trusted hits (0 of ${hits.length})`;
  const url = await ctx.runMutation(internal.prizes.claimPage, { urls });
  if (!url) return "nothing new";
  const product = await page(url, true);
  if (product === "blocked") return "page blocked";
  if (!product) return "no clear USD price";
  if (!product.passed) return "unsuitable";
  const { name, cents } = product;
  return ctx.runMutation(internal.prizes.discover, {
    sourceUrl: product.url,
    name,
    cents,
    ...looks(name),
  });
}

/** A page that times out is that page's problem. Any other failure is Firecrawl's. */
async function page(url: string, judge = false) {
  try {
    return await read(url, judge, !judge);
  } catch (error) {
    if (error instanceof FirecrawlError && error.status === 408) return "blocked";
    throw error;
  }
}

/**
 * The only recurring use of Firecrawl. Rechecks a few prices, then looks for one new
 * product. Players draw from the stock it leaves, never from a live search.
 */
export const hourly = internalAction({
  args: {},
  returns: v.union(v.null(), refreshResult),
  handler: async (ctx): Promise<Infer<typeof refreshResult> | null> => {
    if (!env.FIRECRAWL_API_KEY) return null;
    const run = await ctx.runMutation(internal.prizes.claimRun);
    if (!run) return null;
    const result: Infer<typeof refreshResult> = {
      confirmed: 0,
      unconfirmed: 0,
      blocked: 0,
      discovery: run.phrase ? "not reached" : "not needed",
      error: null,
    };
    try {
      for (const { id, url } of run.due) {
        const product = await page(url);
        if (product === "blocked") {
          result.blocked++;
          continue;
        }
        const found =
          product && sameHost(product.url, url)
            ? { name: product.name, cents: product.cents }
            : null;
        if (await ctx.runMutation(internal.prizes.confirm, { id, found })) result.confirmed++;
        else result.unconfirmed++;
      }
      if (run.phrase) result.discovery = await explore(ctx, run.phrase);
    } catch (error) {
      // Stop spending until next hour. Existing stock is untouched.
      const known = error instanceof FirecrawlError || error instanceof InvalidResult;
      result.error = known ? error.message : "Prize refresh stopped unexpectedly";
      console.warn(result.error);
    }
    await ctx.runMutation(internal.prizes.finishRun, result);
    return result;
  },
});

export const pages = internalAction({
  args: { urls: v.array(v.string()) },
  returns: v.array(v.id("prizes")),
  handler: (ctx, { urls }) => ingest(ctx, urls),
});

export const search = internalAction({
  args: { phrase: v.string() },
  returns: v.array(v.id("prizes")),
  handler: async (ctx, { phrase }) => {
    if (!phrase.trim() || phrase.length > 500) throw new Error("Provide a search phrase");
    const data = await firecrawl("search", {
      query: phrase,
      country: "US",
      sources: ["web"],
      limit: 5,
    });
    const urls = (data.web ?? [])
      .slice(0, 5)
      .flatMap((hit: { url?: string }) =>
        typeof hit.url === "string" && /^https?:\/\//.test(hit.url) ? [hit.url] : [],
      );
    return urls.length ? ingest(ctx, urls) : [];
  },
});
