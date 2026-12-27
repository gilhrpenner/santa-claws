import { stubVoice } from "./voiceFixture";
import { expect, test } from "@playwright/test";

test("flat mode opens and exits without loading the WebGL scene", async ({ page }) => {
  const errors: Error[] = [];
  const sceneRequests: string[] = [];
  page.on("pageerror", (error) => errors.push(error));
  page.on("request", (request) => {
    if (/GameScene|Finish|react-three|react_three|\.glb/.test(request.url())) sceneRequests.push(request.url());
  });

  await stubVoice(page);
  await page.goto("/?view=flat");
  await expect(page.getByRole("heading", { name: "Santa Claws" })).toBeVisible();
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.getByRole("img", { name: "2D preview" })).toBeVisible();
  await expect(page.locator("canvas, .dpad, [data-part=marker]")).toHaveCount(0);
  const cart = page.locator('[data-part="cart"]');
  const start = await cart.getAttribute("transform");
  for (const key of ["w", "a", "s", "d", "ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"])
    await page.keyboard.press(key);
  await expect(cart).toHaveAttribute("transform", start!);
  await page.getByRole("button", { name: "Back to start" }).click();
  await expect(page.getByRole("button", { name: "Play solo" })).toBeVisible();
  expect(sceneRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test("denying permission blocks gameplay and lets the player retry or return", async ({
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
  await expect(page.getByText(/Mic required/)).toBeVisible();
  await expect(page.getByRole("button", { name: /without mic/ })).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-requested");
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-requested", "yes");
  await expect(page.getByRole("alert")).toContainText("Allow microphone access");
  await page.keyboard.press("Space");
  await expect(page.locator(".arcade")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry mic" })).toBeVisible();
  await page.getByRole("button", { name: "Back to start" }).click();
  await expect(page.getByRole("button", { name: "Play solo" })).toBeVisible();
});

test("missing WebGL falls through to the flat scene before loading Three", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  let scene = false;
  page.on("request", (req) => {
    if (/GameScene|Finish|react[_-]three|\.glb/.test(req.url())) scene = true;
  });
  await stubVoice(page);
  await page.goto("/?view=3d");
  await page.getByRole("button", { name: "Play solo" }).click();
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
  await stubVoice(page);
  await page.goto("/?view=3d");
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.locator(".arcade:not(.dimensional) .flat-machine")).toBeVisible();
  await expect(page.getByRole("button", { name: "Grab", exact: true })).toBeEnabled();
  await page.keyboard.press("Space");
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", /plunging|grabbing|lifting|carrying/);
});

test("zoom changes only the machine and can be reset", async ({ page }) => {
  await stubVoice(page);
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  const machine = page.locator(".flat-machine");
  const hud = page.locator("button.grab");
  await expect(machine).toHaveAttribute("viewBox", "0 0 820 610");
  const before = await hud.boundingBox();
  const wheel = await machine.evaluate((svg) => {
    const event = new WheelEvent("wheel", { deltaY: -220, bubbles: true, cancelable: true });
    svg.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(wheel).toBe(true);
  await expect(machine).not.toHaveAttribute("viewBox", "0 0 820 610");
  expect(await hud.boundingBox()).toEqual(before);
  await page.keyboard.press("Control+0");
  await expect(machine).toHaveAttribute("viewBox", "0 0 820 610");
  await page.keyboard.press("Meta+=");
  await expect(machine).not.toHaveAttribute("viewBox", "0 0 820 610");
  await page.keyboard.press("Meta+-");
  await expect(machine).toHaveAttribute("viewBox", "0 0 820 610");
  await page.getByRole("button", { name: "Back to start" }).click();
  expect(await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", {
    key: "+", ctrlKey: true, cancelable: true,
  })))).toBe(true);
});

test("one finger orbits, a pinch only zooms, and a double tap resets", async ({ page }) => {
  await page.goto("/?view=flat");
  const result = await page.evaluate(async ([controls, scene]) => {
    const { machineZoom } = (await import(controls)) as typeof import("../src/game/machineZoom");
    const { view } = (await import(scene)) as typeof import("../src/scene/view");
    const area = document.createElement("div");
    area.className = "dimensional";
    area.style.cssText = "width:390px;height:600px";
    document.body.append(area);
    const unbind = machineZoom(area);
    const read = () => [view.yaw, view.elevation, view.zoom];
    function send(type: string, ...points: number[][]) {
      const touches = points.map(([clientX, clientY], identifier) => ({ clientX, clientY, identifier }));
      area.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { touches }));
    }
    send("touchstart", [220, 120]);
    send("touchmove", [120, 160]);
    const rotated = read();
    send("touchstart", [120, 160], [220, 160]);
    send("touchmove", [90, 160], [240, 160]);
    send("touchend", [90, 160]);
    const pinched = read();
    send("touchmove", [89, 160]);
    const resumed = read();
    send("touchend");
    for (let i = 0; i < 2; i++) {
      send("touchstart", [90, 160]);
      send("touchend");
    }
    unbind();
    area.remove();
    return { rotated, pinched, resumed, reset: read() };
  }, ["/src/game/machineZoom.ts", "/src/scene/view.ts"]);
  expect(result.rotated[0]).toBeGreaterThan(0);
  expect(result.rotated[1]).toBeGreaterThan(0);
  expect(result.rotated[2]).toBe(1);
  expect(result.pinched).toEqual([...result.rotated.slice(0, 2), 1.5]);
  expect(result.resumed[0] - result.pinched[0]).toBeCloseTo(2.6 / 390);
  expect(result.reset).toEqual([0, 0, 1]);
});

test("a browser that blocks WebSockets still shows the practice machine", async ({ page }) => {
  await page.route("**/src/main.tsx*", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/const url = [^;]+;/, 'const url = "https://unused.convex.cloud";');
    await route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    window.WebSocket = new Proxy(WebSocket, {
      construct() { throw new DOMException("Blocked", "SecurityError"); },
    });
  });
  await page.goto("/?view=flat");
  await expect(page.getByRole("button", { name: "Play solo" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Top hauls" })).toHaveCount(0);
});
