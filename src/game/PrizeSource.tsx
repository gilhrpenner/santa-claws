import type { Prize } from "../../shared/contract";

export function PrizeSource({ prize, sample }: { prize: Prize; sample: boolean }) {
  const url = !sample && prize.listingUrl && URL.canParse(prize.listingUrl)
    ? new URL(prize.listingUrl)
    : null;
  if (!url || url.protocol !== "https:" || url.username || url.password)
    return <span className="kicker">{sample ? "Sample card" : "Your card"}</span>;
  const merchant = url.hostname.replace(/^www\./, "");
  return (
    <a className="kicker prize-source" href={url.href} target="_blank" rel="noopener noreferrer"
      aria-label={`View ${prize.name} on ${merchant} in a new tab`}>
      View product <span aria-hidden="true">↗</span>
    </a>
  );
}
