import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PrizeSource } from "../src/game/PrizeSource";

const card = (listingUrl?: string, sample = false) => renderToStaticMarkup(createElement(PrizeSource, {
  prize: { name: "Gingerbread Throne", cents: 129999, shape: "box", color: "#abcabc", listingUrl },
  sample,
}));

test("a live prize links to its listing without passing along the game URL", () => {
  const html = card("https://www.example.com/gingerbread");
  expect(html).toContain('href="https://www.example.com/gingerbread"');
  expect(html).toContain('rel="noopener noreferrer"');
  expect(html).toContain("Gingerbread Throne on example.com");
});

test("sample cards and invalid or untrusted links stay text only", () => {
  expect(card("https://www.example.com", true)).not.toContain("href");
  for (const url of [undefined, "invalid", "http://example.com", "javascript:void(0)", "https://user@example.com"]) {
    expect(card(url)).not.toContain("href");
  }
});
