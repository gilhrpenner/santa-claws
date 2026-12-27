const usd = { style: "currency", currency: "USD" } as const;
const dollars = new Intl.NumberFormat("en-US", { ...usd, minimumFractionDigits: 0 });
const exact = new Intl.NumberFormat("en-US", usd);
/** $29, but $12.50. */
export const cash = (cents: number) => (cents % 100 ? exact : dollars).format(cents / 100);
