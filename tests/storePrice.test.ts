import { expect, test } from "vitest";
import { storePrice } from "../convex/storePrice";

const offer = { priceCurrency: "USD", price: "24.99" };
const item = { "@type": "Product", name: "Rubber chicken", offers: [offer] };
const script = (data: unknown) => `<script type='application/ld+json'>${JSON.stringify(data)}</script>`;

test("read a store offer in a graph without guessing between products or prices", () => {
  expect(storePrice(script({ "@graph": [item] }))).toEqual({
    name: item.name, price: 24.99, currency: "USD",
  });
  expect(storePrice(script([item, item]))).toBeNull();
  expect(storePrice(script({ ...item, offers: [offer, { ...offer, price: "29.99" }] }))).toBeNull();
  expect(storePrice(script({ ...item, offers: { ...offer, priceCurrency: "CAD" } }))).toBeNull();
  expect(storePrice("<p>$19.99</p>")).toBeNull();
});
