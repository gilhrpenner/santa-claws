import { dealPartners, partnerFor } from "../partners";

let dealt: { pile?: number; partners: number[] } | undefined;
/** The logo on a ball, the same as in the machine. */
export function ballPartner(pile: number | undefined, slot: number) {
  if (!dealt || dealt.pile !== pile) dealt = { pile, partners: dealPartners(pile) };
  return partnerFor(dealt.partners[slot]!);
}

/** A ball from the pile, still sealed. */
export function Ball({ pile, slot }: { pile?: number; slot: number }) {
  const { color, src } = ballPartner(pile, slot);
  return (
    <span className="ball" style={{ backgroundColor: color }}>
      <img src={src} alt="" draggable={false} />
    </span>
  );
}
