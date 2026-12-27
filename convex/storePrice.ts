/** One unambiguous product and one price. Never guess from surrounding text or related items. */
export function storePrice(html: string) {
  const products: Record<string, unknown>[] = [];
  const list = (value: unknown) => Array.isArray(value) ? value : [value];
  for (const [, content] of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try {
      for (const root of list(JSON.parse(content))) {
        for (const item of list(root?.["@graph"] ?? root))
          if (list(item?.["@type"]).includes("Product")) products.push(item);
      }
    } catch {
      // Shops sometimes include malformed analytics markup alongside the product.
    }
  }
  if (products.length !== 1) return null;
  const { name, offers } = products[0];
  const prices = new Set<number>();
  for (const offer of list(offers)) {
    if (offer?.priceCurrency !== "USD" || !/^\d+(?:\.\d+)?$/.test(String(offer.price))) return null;
    prices.add(Number(offer.price));
  }
  return prices.size === 1 ? { name, price: [...prices][0], currency: "USD" } : null;
}
