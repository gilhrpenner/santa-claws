import type { Direction, HeardWord, Word } from "../../shared/contract";

/** What players say for each command. */
export const spoken: Record<Word, string> = {
  left: "left",
  right: "right",
  // The rail uses travel directions. Players name the cabinet face (+Z) or rear (-Z).
  back: "front",
  forward: "back",
  grab: "grab",
};
export const directions: readonly Direction[] = ["left", "right", "back", "forward"];

export const tutorialWords: readonly Word[] = [...directions, "grab"];
export type Decision = "keep" | "jackpot";

/** A card can be traded away. Only accept the entire button label on a final. */
export function decision(text: string): Decision | undefined {
  const phrase = text.toLowerCase().trim().replace(/[.!]+$/, "").replace(/\s+/g, " ");
  if (phrase === "keep it") return "keep";
  if (phrase === "try for jackpot") return "jackpot";
}

/** The commands in a transcript, and its words as a player would read them. */
export function listen(text: string, final = true): { commands: Word[]; heard: HeardWord[]; incomplete?: boolean } {
  const commands: Word[] = [];
  const said =
    text
      .toLowerCase()
      .replace(/(\p{L})-(?=\p{L}(?:-|\b))/gu, "$1")
      .match(/[\p{L}\p{N}]+(?:['’]\p{L}+)*/gu) ?? [];
  const tokens = said.flatMap((word) => word.split(/['’]/)).map((token) => token.replace(/(.)\1+/gu, "$1"));
  // Nothing in the phrase counts. A partial may still turn into a command.
  const ignored = { commands: [], heard: final ? said.map((word) => ({ text: word, word: null })) : [] };
  let start = 0;
  if (tokens[0] === "hey" && tokens[1] === "santa") start++;
  if (tokens[start] === "santa") start++;
  if (tokens[start] === "go") start++;
  const heard: HeardWord[] = said.slice(0, start).map((word) => ({ text: word, word: null }));
  for (let i = start; i < tokens.length; i++) {
    // Recognition can join a rapid series into one token. Consume the whole
    // token or reject the phrase, so ordinary words cannot trigger a drop.
    let token = tokens[i];
    while (token) {
      const word = tutorialWords.find((key) => token.startsWith(spoken[key]));
      if (!word) {
        if (!final && i === tokens.length - 1 && tutorialWords.some((key) => spoken[key].startsWith(token))) {
          return { commands, heard: commands.length ? heard : [], incomplete: true };
        }
        return ignored;
      }
      token = token.slice(spoken[word].length);
      // A partial "go grab" can still become "go grab lunch".
      if (word === "grab" && !final) return { commands, heard: commands.length ? heard : [] };
      if (word === "grab" && commands.at(-1) === word) continue;
      commands.push(word);
      heard.push({ text: spoken[word], word });
    }
  }
  return { commands, heard: commands.length || final ? heard : [] };
}
