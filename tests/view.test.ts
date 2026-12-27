import { expect, test } from "vitest";
import { isFlatView } from "../shared/view";

test("flat view is opt-in", () => {
  expect(isFlatView("")).toBe(false);
  expect(isFlatView("?view=3d")).toBe(false);
  expect(isFlatView("?locale=en&view=flat")).toBe(true);
});
