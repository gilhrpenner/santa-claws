import { v } from "convex/values";
import type { ToyShape } from "../shared/contract";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalAction, type ActionCtx } from "./_generated/server";
import { source } from "./prizes";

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

async function firecrawl(endpoint: "search" | "scrape", body: object) {
  const key = env.FIRECRAWL_API_KEY;
  if (!key) throw new Error("Set FIRECRAWL_API_KEY in Convex");
  const response = await fetch("https://api.firecrawl.dev/v2/" + endpoint, {
    method: "POST",
    redirect: "error",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Firecrawl request failed (" + response.status + ")");
  const result = await response.json();
  if (!result?.success || !result.data) throw new Error("Invalid Firecrawl result");
  return result.data;
}

async function ingest(ctx: ActionCtx, urls: string[]) {
  if (!urls.length || urls.length > 12) throw new Error("Provide 1–12 product URLs");
  const ids: Id<"prizes">[] = [];
  for (const url of new Set(urls.map(source))) {
    const data = await firecrawl("scrape", {
      url,
      location: { country: "US" },
      maxAge: 0,
      formats: [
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
            },
          },
        },
      ],
    });
    const product = data.json;
    if (
      product?.currency !== "USD" ||
      typeof product.name !== "string" ||
      typeof product.price !== "number" ||
      data.metadata?.statusCode >= 400
    )
      continue;
    const name = product.name.trim();
    const cents = Math.round(product.price * 100);
    if (
      !name ||
      name.length > 100 ||
      !(cents > 0 && cents <= 100_000_000) ||
      Math.abs(product.price * 100 - cents) > 1e-6
    )
      continue;
    const match = suggestions.find(([pattern]) => pattern.test(name));
    ids.push(
      await ctx.runMutation(internal.prizes.submit, {
        sourceUrl: url,
        name,
        cents,
        shape: match?.[1] ?? "box",
        color: match?.[2] ?? "#e85264",
      }),
    );
  }
  return ids;
}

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
