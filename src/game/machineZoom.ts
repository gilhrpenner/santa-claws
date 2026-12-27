import { view } from "../scene/view";

const limit = (value: number) => Math.min(1.85, Math.max(1, value));

/** Handle zoom only for the exposed machine. Leave scrolling, inputs and modal
 * dialogs alone, and never change the page scale or the HUD layout. */
export function machineZoom(area: HTMLElement) {
  const abort = new AbortController();
  const options = { passive: false, signal: abort.signal };
  const scale = (factor: number) => {
    view.zoom = limit(view.zoom * factor);
  };
  const available = () => !document.querySelector("[aria-modal=true], .community");
  const reset = () => {
    view.yaw = view.elevation = 0;
    view.zoom = 1;
  };
  const orbit = !!area.closest(".dimensional");
  function rotate(dx: number, dy: number) {
    const size = Math.max(300, Math.min(area.clientWidth, area.clientHeight));
    view.yaw = Math.max(-1, Math.min(1.45, view.yaw - dx * 2.6 / size));
    view.elevation = Math.max(-0.34, Math.min(0.16, view.elevation + dy / size));
  }
  if (orbit) {
    area.title = "Drag to rotate · Double-click to reset";
    let drag: PointerEvent | undefined;
    area.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0 || !available()) return;
      area.setPointerCapture(e.pointerId);
      drag = e;
    }, options);
    area.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.pointerId || !available()) return;
      rotate(e.clientX - drag.clientX, e.clientY - drag.clientY);
      drag = e;
    }, options);
    area.addEventListener("lostpointercapture", (e) => {
      if (drag?.pointerId === e.pointerId) drag = undefined;
    }, options);
    area.addEventListener("dblclick", () => { if (available()) reset(); }, options);
  }
  function wheel(e: WheelEvent) {
    if (!available() || !e.deltaY) return;
    e.preventDefault();
    const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
    scale(Math.exp(-pixels * (e.ctrlKey ? 0.009 : 0.0016)));
  }
  function keyboard(e: KeyboardEvent) {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || !available()) return;
    if (e.target instanceof Element && e.target.closest("input,textarea,select,[contenteditable]")) return;
    if (e.key === "+" || e.key === "=") scale(1.15);
    else if (e.key === "-" || e.key === "_") scale(1 / 1.15);
    else if (e.key === "0") reset();
    else return;
    e.preventDefault();
  }
  let distance = 0;
  let finger: Touch | undefined;
  let tap: Touch | undefined;
  let lastTap: { point: Touch; time: number } | undefined;
  const apart = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  function touch(e: TouchEvent) {
    const [a, b] = e.touches;
    if (!available() || e.type === "touchcancel" || e.touches.length > 2) {
      distance = 0;
      finger = tap = lastTap = undefined;
      return;
    }
    if (a && b) {
      e.preventDefault();
      finger = tap = lastTap = undefined;
      const next = apart(a, b);
      if (e.type === "touchmove" && distance && next) scale(next / distance);
      distance = next;
      return;
    }
    distance = 0;
    if (!orbit) return;
    if (e.type === "touchstart") tap = a;
    if (e.type === "touchmove" && a && finger?.identifier === a.identifier) {
      e.preventDefault();
      if (tap && apart(tap, a) > 6) tap = lastTap = undefined;
      if (!tap) rotate(a.clientX - finger.clientX, a.clientY - finger.clientY);
    }
    if (!a && tap) {
      if (lastTap && e.timeStamp - lastTap.time < 350 && apart(tap, lastTap.point) < 30) {
        e.preventDefault();
        reset();
        lastTap = undefined;
      } else lastTap = { point: tap, time: e.timeStamp };
      tap = undefined;
    }
    // When a pinch ends, the remaining finger starts at its current position.
    finger = a;
  }
  // Safari trackpads send gesture events instead of a control-wheel sequence.
  let start = 1;
  function gesture(e: Event) {
    if (!available()) return;
    e.preventDefault();
    if (e.type === "gesturestart") start = view.zoom;
    if (distance === 0 && e.type === "gesturechange") {
      const value = (e as Event & { scale: number }).scale;
      if (value > 0) view.zoom = limit(start * value);
    }
  }

  area.addEventListener("wheel", wheel, options);
  window.addEventListener("keydown", keyboard, options);
  for (const name of ["touchstart", "touchmove", "touchend", "touchcancel"] as const)
    area.addEventListener(name, touch, options);
  for (const name of ["gesturestart", "gesturechange", "gestureend"])
    area.addEventListener(name, gesture, options);
  return () => abort.abort();
}
