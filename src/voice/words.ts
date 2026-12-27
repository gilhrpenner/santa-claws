import type { Word } from "../../shared/contract";

// Match complete command phrases, never search conversation for a keyword.
const forms: [Word, RegExp][] = [
  ["left", /^(?:left|lef|lft)+$/],
  ["right", /^(?:right|righ|rite|write|wright|rait|ryte)+$/],
  [
    "forward",
    /^(?:forwards?|fowards?|forewards?|fourwards?|forwords?|forewords?|forwar|forwa|forw|frwd)+$/,
  ],
  ["back", /^(?:back(?:wards?)?|bak|bac|bck)+$/],
  ["grab", /^(?:grab|gra|grb)+$/],
];

// Heard for stretched yells in tests. Only a lone, finished yell counts, and
// never for "grab", which would end someone's turn.
const misheard: Record<string, Word> = { let: "left", leave: "left", leaf: "left", riot: "right" };

export function commands(text: string, final = true): Word[] {
  const words: Word[] = [];
  const tokens =
    text
      .toLowerCase()
      .replace(/(\p{L})-(?=\p{L}(?:-|\b))/gu, "$1")
      .match(/[\p{L}\p{N}]+/gu)
      ?.map((token) => token.replace(/(.)\1+/gu, "$1")) ?? [];
  if (final && tokens.length === 1 && Object.hasOwn(misheard, tokens[0])) return [misheard[tokens[0]]];
  let start = 0;
  if (tokens[0] === "hey" && tokens[1] === "santa") start++;
  if (tokens[start] === "santa") start++;
  if (tokens[start] === "go") start++;
  for (const token of tokens.slice(start)) {
    const word = forms.find(([, pattern]) => pattern.test(token))?.[0];
    if (!word) return [];
    // A partial "go grab" may still become "go grab lunch". Let steering
    // react immediately, but wait for the endpoint before committing a drop.
    if (!final && word === "grab") continue;
    if (!final && /^(?:lef|righ|forw|forwa|forwar|bac)$/.test(token)) return [];
    if (word === "grab" && start && !/^(?:grab)+$/.test(token)) return [];
    if (words.at(-1) !== word) words.push(word);
  }
  return words;
}
