// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.{ts,js}");

test("the Convex health query is public", async () => {
  const backend = convexTest(schema, modules);
  expect(await backend.query(api.health.check)).toBe("ok");
});
