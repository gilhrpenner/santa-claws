import { expect, test } from "@playwright/test";

test("flat mode opens and exits without loading the WebGL scene", async ({ page }) => {
  const errors: Error[] = [];
  const sceneRequests: string[] = [];
  page.on("pageerror", (error) => errors.push(error));
  page.on("request", (request) => {
    if (/GameScene|react-three|react_three/.test(request.url())) sceneRequests.push(request.url());
  });

  await page.goto("/?view=flat");
  await expect(page.getByRole("heading", { name: "Santa Claws" })).toBeVisible();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("img", { name: "2D preview" })).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to start" }).click();
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
  expect(sceneRequests).toEqual([]);
  expect(errors).toEqual([]);
});
