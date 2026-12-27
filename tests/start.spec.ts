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
  await page.getByRole("button", { name: "Play without mic" }).click();
  await expect(page.getByRole("img", { name: "2D preview" })).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to start" }).click();
  await expect(page.getByRole("button", { name: "Play without mic" })).toBeVisible();
  expect(sceneRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test("both start choices are equal, only Yell asks, denial keeps key play available", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: async () => {
          document.documentElement.dataset.requested = "yes";
          throw new DOMException("", "NotAllowedError");
        },
      },
    });
  });
  await page.goto("/?view=flat");
  const yell = page.getByRole("button", { name: "Yell", exact: true });
  const keys = page.getByRole("button", { name: "Play without mic" });
  await expect(page.getByText(/Sound goes to AssemblyAI/)).toBeVisible();
  expect((await yell.boundingBox())?.width).toBe((await keys.boundingBox())?.width);
  await keys.click();
  await expect(page.getByText("Practice machine")).toBeVisible();
  await page.getByRole("button", { name: "Back to start" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-requested");
  await yell.click();
  await expect(page.locator("html")).toHaveAttribute("data-requested", "yes");
  await expect(page.getByText("Mic off · Use keys or touch")).toBeVisible();
  await expect(page.locator(".score").first()).toContainText("10");
  await page.keyboard.press("Space");
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", /plunging|grabbing|lifting|carrying/);
});

test("missing WebGL falls through to the flat scene before loading Three", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  let scene = false;
  page.on("request", (req) => {
    if (/GameScene|react[_-]three/.test(req.url())) scene = true;
  });
  await page.goto("/?view=3d");
  await page.getByRole("button", { name: "Play without mic" }).click();
  await expect(page.getByRole("img", { name: "2D preview" })).toBeVisible();
  expect(scene).toBe(false);
});

test("a failed scene module leaves the flat game playable", async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value(this: HTMLCanvasElement, type: string) {
        if (type === "webgl2") return { getExtension: () => null };
        return get.call(this, type);
      },
    });
  });
  await page.route("**/src/scene/GameScene.tsx*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: "export default function Scene() { throw new Error('Scene fixture failed') }",
    }),
  );
  await page.goto("/?view=3d");
  await page.getByRole("button", { name: "Play without mic" }).click();
  await expect(page.locator(".arcade:not(.dimensional) .flat-machine")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", /plunging|grabbing|lifting|carrying/);
});
