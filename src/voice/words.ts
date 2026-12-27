import type { Word } from "../../shared/contract";

// A whole utterance of commands, never a substring or an edit-distance guess.
// In particular a near miss on "grab" would end someone's turn.
const forms: [Word, RegExp][] = [
  ["left", /^(?:left|lef|lft)+$/],
  ["right", /^(?:right|righ|rite|write|wright|rait|ryte)+$/],
  ["grab", /^(?:grab|gra|grb)+$/],
];

export function commands(text: string, final = true): Word[] {
  const words: Word[] = [];
  const tokens = text.toLowerCase().replace(/(\p{L})-(?=\p{L}(?:-|\b))/gu, "$1")
    .match(/[\p{L}\p{N}]+/gu);
  for (const token of tokens ?? []) {
    const reduced = token.replace(/(.)\1+/gu, "$1");
    // Wait on prefixes that could still become e.g. "grand" or "graph".
    if (!final && (reduced === "gra" || reduced === "lef" || reduced === "righ")) return [];
    const word = forms.find(([, pattern]) => pattern.test(reduced))?.[0];
    if (!word) return [];
    if (words.at(-1) !== word) words.push(word);
  }
  return words;
}
