import { useEffect, useRef } from "react";
import { CHUTE, SLOTS, type Direction, type SceneState } from "../../shared/contract";
import { dealPartners, partnerFor } from "../partners";
import { cash } from "./money";
import { CARD_FACE_MS, FLIP_MS, PHASE_MS, UPGRADE_MS } from "../../shared/timing";
import { CENTRE, RADIUS, standard } from "../../shared/heap";
import { pileFor } from "../../shared/pile";
import { Rain } from "../scene/rain";
import { tellHits, view } from "../scene/view";
import { drillTargets } from "./drills";

const x = (world: number) => 410 + world * 78;
const y = (world: number) => 343 + world * 73;
/** Pixels a falling ball drops for every unit of height. */
const FALL = 34;
const warningAngles: Record<Direction, number> = { left: 180, right: 0, forward: -90, back: 90 };

function capsuleScale(slot: number) {
  return `scale(${(1.15 * standard.seats[slot]!.r) / RADIUS})`;
}

const firstDeal = dealPartners();

function Capsule({ slot }: { slot: number }) {
  const partner = partnerFor(firstDeal[slot]!);
  return (
    <g transform={capsuleScale(slot)} fill={partner.color}>
      <circle r="44" />
      <circle r="44" fill="url(#enamel)" stroke="#ffefcf" strokeOpacity=".6" strokeWidth="1.5" />
      <image href={partner.src} x="-36" y="-16" width="72" height="25" />
      <path d="M-42 10 Q0 37 42 10" fill="none" stroke="#9d4e1c" strokeWidth="4" />
      <path d="M-42 9 Q0 36 42 9" fill="none" stroke="#ffe39c" strokeWidth="2" />
      <path d="M-32 -20 Q-22 -37 1 -37" stroke="#fff" strokeWidth="4" opacity=".85" fill="none" strokeLinecap="round" />
      <circle r="4" cx="27" cy="-24" fill="#fff" opacity=".7" />
    </g>
  );
}

type Props = { getState: () => SceneState; target?: number };

export function FlatScene({ getState, target }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drill = target !== undefined;

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const find = (id: string) => svg.current!.querySelector<SVGElement>("[data-part=" + id + "]")!;
    const [cart, rope, claw, grinch, warning, jackpot, presents, held] = [
      "cart",
      "rope",
      "claw",
      "grinch",
      "warning",
      "jackpot",
      "pile",
      "held",
    ].map(find);
    const boxes = SLOTS.map((_, i) => find("box" + i));
    const spots = SLOTS.map((_, i) => find("spot" + i));
    let pile = pileFor();
    let rain: Rain | undefined;
    let partners = firstDeal;
    let seed: number | undefined;
    let last = performance.now();
    /** Lays out the machine's own filling, and lets it rain in unless a game is well under way. */
    function fill(next: number | undefined, fresh: boolean) {
      seed = next;
      pile = pileFor(seed);
      rain = fresh && !reduced.matches ? new Rain(pile, 13, seed) : undefined;
      spots.forEach((spot, i) => place(spot, x(pile.seats[i]!.x), y(pile.seats[i]!.z)));
      partners = dealPartners(seed);
      lastBall = -1;
      boxes.forEach((box, i) => {
        box.removeAttribute("transform");
        brand(box, i);
      });
    }
    function pour(now: number, phase: SceneState["phase"]) {
      if (!rain) return;
      if (phase !== "attract" && phase !== "aiming") rain.finish();
      rain.step(Math.min(0.05, (now - last) / 1000) * 1.7);
      // Only the numbered prizes are visible in the flat view.
      tellHits(rain.hits.filter(({ index }) => index < boxes.length));
      boxes.forEach((box, i) => {
        const { at, home } = rain!.drops[i]!;
        const up = at.y - home.y;
        // A ball that bounces off the glass stays inside the drawn frame.
        const left = Math.min(740, Math.max(80, x(at.x)));
        const top = Math.min(530, y(at.z));
        place(box, left - x(home.x), top - y(home.z) - up * FALL, (at.x - home.x) * 60 + up * 21);
      });
      if (rain.done) rain = undefined;
    }
    /** Dresses a capsule as the ball from this slot. */
    function brand(group: SVGElement, slot: number) {
      const { color, src } = partnerFor(partners[slot]!);
      const capsule = group.querySelector("g")!;
      capsule.setAttribute("transform", capsuleScale(slot));
      capsule.setAttribute("fill", color);
      capsule.querySelector("image")!.setAttribute("href", src);
    }
    const flight = find("flight"), closing = find("closing");
    const reveal = find("reveal"), front = find("front"), prize = find("prize");
    const logo = front.querySelector("image")!;
    const name = find("name"), price = find("price");
    let lastBall = -1;
    let lastBox = "";
    function place(el: SVGElement, left: number, top: number, angle = 0, scale = 1) {
      el.setAttribute("transform", `translate(${left} ${top}) rotate(${angle}) scale(${scale})`);
    }
    function show(el: SVGElement, visible: boolean) {
      el.style.visibility = visible ? "visible" : "hidden";
    }
    let frame: number;
    function draw(now = performance.now()) {
      const s = getState();
      const { phase, progress: p, targetSlot: slot } = s;
      if (s.pile !== seed) fill(s.pile, phase === "attract" || (phase === "aiming" && p < 0.05));
      const risk = phase === "risking" || !s.slots.some((slot) => slot.filled);
      const aiming = phase === "aiming" || phase === "risking";
      const motion =
        phase === "plunging"
          ? p * p
          : phase === "grabbing"
            ? 1
            : phase === "lifting"
              ? (1 - p) ** 2
              : 0;
      const down = reduced.matches ? Math.round(motion) : motion;
      const left = x(s.landingX);
      const top = y(s.landingZ);
      // Follow the same camera setting without importing the 3D renderer.
      const zoom = phase === "unwrapping" || phase === "deciding" ? 1 : view.zoom;
      const width = 820 / zoom, height = 610 / zoom;
      const box = [left * (1 - 1 / zoom), (top - 56) * (1 - 1 / zoom), width, height].join(" ");
      if (lastBox !== box) {
        svg.current!.setAttribute("viewBox", box);
        lastBox = box;
      }
      const lift = 56 * (1 - down);
      place(cart, x(s.trolleyX), 45);
      rope.setAttribute("x1", String(x(s.trolleyX)));
      rope.setAttribute("x2", String(left));
      rope.setAttribute("y2", String(top - lift - 53));
      place(claw, left, top - lift - 73, reduced.matches ? 0 : -s.swingX * 40, 0.78);
      const closed = s.holding || (phase === "grabbing" && p > 0.45);
      show(flight, !closed);
      show(closing, closed);
      // The caught ball is the one that runs around in the jackpot round.
      const ball = slot ?? s.jackpotSlot ?? CENTRE;
      if (lastBall !== ball) {
        brand(jackpot, ball);
        brand(held, ball);
        logo.setAttribute("href", partnerFor(partners[ball]!).src);
        lastBall = ball;
      }
      const opening = phase === "unwrapping" && !!s.prize;
      reveal.style.display = opening ? "" : "none";
      if (opening) {
        const elapsed = p * (risk ? UPGRADE_MS : PHASE_MS.unwrapping);
        const flip = reduced.matches
          ? Number(elapsed >= CARD_FACE_MS)
          : Math.min(1, Math.max(0, 0.5 + (elapsed - CARD_FACE_MS) / (FLIP_MS * 0.52)));
        const width = Math.cos(flip * Math.PI);
        reveal.setAttribute("transform", "translate(410 304) scale(" + Math.abs(width) + " 1)");
        show(front, width > 0);
        show(prize, width <= 0);
        if (width <= 0 && s.prize) {
          const label = s.prize.name.replace(/^Sample · /, "");
          if (name.textContent !== label) {
            name.textContent = label;
            name.style.fontSize = label.length > 72 ? "17px" : "21px";
          }
          const value = cash(s.prize.cents);
          if (price.textContent !== value) price.textContent = value;
        }
      }
      pour(now, phase);
      last = now;
      show(presents, !risk);
      boxes.forEach((box, i) =>
        show(box, !risk && s.slots[i].filled && rain?.drops[i]!.state !== "waiting"),
      );
      place(jackpot, x(s.jackpotX), y(s.jackpotZ));
      show(jackpot, risk && (aiming || phase === "plunging" || phase === "grabbing"));
      const slipping = phase === "slipped" && (risk || slot !== null);
      const dropping = phase === "dropping";
      show(held, s.holding || slipping || dropping);
      const fall = reduced.matches ? 1 : Math.min(1, p * p * 2);
      if (slipping) {
        const origin = slot === null ? { x: s.jackpotX, z: s.jackpotZ } : pile.seats[slot]!;
        place(
          held,
          left + (x(origin.x) - left) * fall,
          top - lift + (y(origin.z) - top + lift) * fall,
          20 * (1 - fall),
        );
      } else if (dropping) {
        place(held, left, top - lift + lift * fall, 45 * fall, 1 - fall);
      } else {
        place(held, left, top - lift);
      }
      const { visible, windup, dir } = s.elf;
      show(grinch, visible && aiming && windup > 0);
      const side = dir === "left" ? -1 : 1;
      const lunge = windup === 1 ? 34 : -windup * 8;
      const rise = reduced.matches ? 0 : 190 * (1 - Math.min(1, windup * 4)) ** 2;
      place(grinch, 410 - side * 315 + side * lunge, 116 - rise, 0);
      grinch.firstElementChild!.setAttribute("transform", "scale(" + side + " 1)");
      warning.style.opacity = String(Math.min(1, windup * 3));
      place(warning, side * 82, -10, warningAngles[dir]);
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [getState]);

  return (
    <svg
      ref={svg}
      className="flat-machine"
      viewBox="0 0 820 610"
      role="img"
      aria-label="2D preview"
    >
      <defs>
        <linearGradient id="frost" x2="0" y2="1">
          <stop stopColor="#0d1d40" />
          <stop offset="1" stopColor="#285589" />
        </linearGradient>
        <pattern id="flakes" width="133" height="105" patternUnits="userSpaceOnUse">
          <g fill="#ecfffc">
            <circle cx="12" cy="23" r="2" />
            <circle cx="79" cy="88" r="1.6" />
            <circle cx="57" cy="40" r="3" />
            <path d="M112 21l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" />
          </g>
        </pattern>
        <pattern
          id="candy"
          width="32"
          height="32"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(35)"
        >
          <rect width="32" height="32" fill="#fff7db" />
          <rect width="16" height="32" fill="#ed484b" />
        </pattern>
        <radialGradient id="enamel" cx=".44" cy=".38" r=".62">
          <stop stopColor="#fff" stopOpacity=".08" />
          <stop offset=".54" stopColor="#081533" stopOpacity=".15" />
          <stop offset=".84" stopColor="#081533" stopOpacity=".52" />
          <stop offset="1" stopColor="#c3dcff" stopOpacity=".46" />
        </radialGradient>
        <pattern id="brick" width="60" height="32" patternUnits="userSpaceOnUse">
          <rect width="60" height="32" fill="#bf352a" />
          <path d="M0 1H60 M0 17H60 M15 0V16 M45 16V32" stroke="#f4b88c" strokeWidth="2" />
        </pattern>
        <radialGradient id="glow">
          <stop stopColor="#fff6af" />
          <stop offset="1" stopColor="#ffdb6e" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect
        x="10"
        y="10"
        width="800"
        height="590"
        rx="40"
        fill="url(#frost)"
        stroke="#173f48"
        strokeWidth="14"
      />
      <rect
        x="15"
        y="15"
        width="790"
        height="580"
        rx="36"
        fill="url(#flakes)"
        stroke="#ea4851"
        strokeWidth="12"
      />
      <rect
        x="23"
        y="23"
        width="774"
        height="564"
        rx="28"
        fill="none"
        stroke="#ffda78"
        strokeWidth="4"
      />
      <rect
        x="42"
        y="36"
        width="736"
        height="18"
        rx="9"
        fill="url(#candy)"
        stroke="#143f48"
        strokeWidth="4"
      />
      <g transform={`translate(${x(CHUTE.x)} ${y(CHUTE.z)})`} stroke="#163e42" strokeWidth="5">
        <rect x="-106" y="-44" width="212" height="126" fill="url(#brick)" rx="14" />
        <rect x="-110" y="-58" width="220" height="114" fill="#92212a" rx="20" />
        <rect x="-110" y="-62" width="220" height="109" fill="#fff8ed" stroke="none" rx="19" />
        <path d="M-86 44q10 36 19 0m17 0q7 19 15 0m97 0q14 24 21 0" stroke="none" fill="#fff8ed" />
        <rect x="-91" y="-43" width="182" height="83" fill="#102e3a" rx="12" />
        <text
          y="1"
          stroke="none"
          fontSize="24"
          fontFamily="Lilita One"
          textAnchor="middle"
          fill="#fff7db"
        >
          CHUTE
        </text>
        <path d="M-16 11 0 23 16 11" stroke="#ffda78" strokeWidth="7" fill="none" />
      </g>
      <g data-part="pile">
        {SLOTS.map(({ x: col, z: row, tier }, i) => (
          <g
            key={i}
            data-part={"spot" + i}
            transform={`translate(${x(col)} ${y(row)})`}
            opacity={drill && !drillTargets.has(i) ? 0.22 : 1}
          >
            <ellipse rx="45" ry="15" cy="23" fill="#103847" opacity=".65" />
            {target === i && (
              <>
                <circle r="75" fill="url(#glow)" />
                <rect
                  x="-47"
                  y="-57"
                  width="94"
                  height="100"
                  rx="16"
                  fill="none"
                  stroke="#ffdf5c"
                  strokeWidth="6"
                />
              </>
            )}
            <g data-part={"box" + i}>
              <Capsule slot={i} />
            </g>
            <text
              y="69"
              fill={tier === 3 ? "#ffda73" : "#fffbea"}
              textAnchor="middle"
              fontSize="24"
              fontFamily="Lilita One"
            >
              {"$".repeat(tier)}
            </text>
          </g>
        ))}
      </g>
      <g data-part="grinch">
        <image href="/grinch.webp" x="-74" y="-74" width="148" height="148" />
        <path
          data-part="warning"
          d="M-20-7 H5 V-19 L28 0 5 19 V7 H-20Z"
          stroke="#143f48"
          strokeWidth="3"
          fill="#ffdd5e"
        />
      </g>
      <g data-part="jackpot">
        <circle r="90" fill="url(#glow)" />
        <Capsule slot={CENTRE} />
      </g>
      <line data-part="rope" y1="42" stroke="#101f32" strokeWidth="6" />
      <g data-part="cart" fill="#f9c24d" stroke="#153f47" strokeWidth="4">
        <rect x="-32" y="-18" width="64" height="37" rx="10" />
        <circle cx="-17" r="6" fill="#fffae7" />
        <circle cx="17" r="6" fill="#fffae7" />
      </g>
      <g data-part="held">
        <Capsule slot={0} />
      </g>
      <g data-part="claw">
        <image data-part="flight" href="/santa-fly.webp" width="190" height="190" x="-94" y="-66" />
        <image data-part="closing" href="/santa-catch.webp" width="190" height="190" x="-94" y="-66" />
      </g>
      <g data-part="reveal" style={{ display: "none" }}>
        <rect x="-215" y="-108" width="430" height="216" rx="25" fill="#081936" stroke="#ffd488" strokeWidth="6" />
        <g data-part="front">
          <text y="-46" fontSize="28" textAnchor="middle" fill="#ffe39c" fontWeight="900">Presented by</text>
          <image x="-165" y="-24" width="330" height="100" />
        </g>
        <g data-part="prize" textAnchor="middle" fontWeight="900">
          <foreignObject x="-194" y="-94" width="388" height="108">
            <div data-part="name" style={{
              display: "grid", placeItems: "center", height: "100%", color: "#fff7dd",
              textAlign: "center", overflowWrap: "anywhere", lineHeight: 1.05,
            }} />
          </foreignObject>
          <text data-part="price" fill="#ffd488" y="56" fontSize="52"/>
        </g>
      </g>
    </svg>
  );
}
