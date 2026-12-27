/** The only part of a GitHub account a player can show. The page previews it, the server decides
 * it. Empty when the profile has nothing suitable. */
export function publicName(first?: unknown) {
  const name = (typeof first === "string" ? first : "")
    .normalize("NFC")
    .replace(/[\p{C}\p{Z}\s]+/gu, " ")
    .trim();
  // Some profiles hold an address or a link where the name should be.
  if (!name || /@|:\/\//.test(name)) return "";
  return Array.from(name).slice(0, 24).join("").trim();
}
