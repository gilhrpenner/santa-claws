import { useEffect, useRef } from "react";
import { CHUTE, SLOTS, type Direction, type SceneState } from "../../shared/contract";
import santa from "../santa.svg";
import { drillTargets } from "./drills";

const x = (world: number) => 410 + world * 78;
const y = (world: number) => 343 + world * 73;
const paint = ["", "#cc9256", "url(#stripes)", "#ffb621", "#ae72ff"];
const ribbon = ["", "#ec4455", "#fff8d8", "#fff5bd", "#fff4ad"];
const warningAngles: Record<Direction, number> = { left: 180, right: 0, forward: -90, back: 90 };

function Box({ tier }: { tier: number }) {
  const color = paint[tier];
  const bow = ribbon[tier];
  return (
    <g stroke="#143f48" strokeWidth="3.5" strokeLinejoin="round">
      <path d="M0-24 Q-13-56-27-42 Q-37-27 0-24 Q32-26 27-42 Q16-57 0-24Z" fill={bow} />
      <rect x="-32" y="-20" width="64" height="49" rx="6" fill={color} />
      <path d="M-31-7 H31 V0 H-31" stroke="none" fill="#652538" opacity=".2" />
      <path d="M-7-10 H7 V28 H-7Z" fill={bow} strokeWidth="2" />
      <rect x="-36" y="-27" width="72" height="19" rx="5" fill={color} />
      <path d="M-31-22 H30" stroke="#fff" opacity=".52" strokeLinecap="round" />
      <path d="M-8-26 H8 V-9 H-8Z" fill={bow} strokeWidth="2" />
      <path
        d="M-21 2 l2 5 5 2-5 1-2 6-2-6-5-1 5-2z M21 13 l1 3 4 2-4 1-1 4-1-4-4-1 4-2z"
        fill={bow}
        stroke="none"
      />
    </g>
  );
}

function Elf() {
  return (
    <g stroke="#163e42" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
      <path d="M-27-6 Q-28-45 17-51 L29-50 L15-38 Q28-27 24-9Z" fill="#42b375" />
      <circle cx="29" cy="-50" r="8" fill="#ffcc4d" />
      <path d="M-26-13 L-43-18 Q-42 5-26 6 C-20 32 20 32 26 6 Q42 5 43-18 L26-13Z" fill="#ffbc92" />
      <path d="M-29-18 Q0-28 29-18 L28-9 Q0-15-29-9Z" fill="#e74a47" />
      <path d="M-19-4 L-7 1 M19-4 L7 1 M-12 2 V5 M12 2 V5 M-7 15 Q0 8 7 15" fill="none" />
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
    const [cart, rope, claw, marker, elf, warning, jackpot, pile, coal, held] = [
      "cart",
      "rope",
      "claw",
      "marker",
      "elf",
      "warning",
      "jackpot",
      "pile",
      "coal",
      "held",
    ].map(find);
    const boxes = SLOTS.map((_, i) => find("box" + i));
    const wraps = [1, 2, 3, 4].map((tier) => find("wrap" + tier));
    function place(el: SVGElement, left: number, top: number, angle = 0, scale = 1) {
      el.setAttribute("transform", `translate(${left} ${top}) rotate(${angle}) scale(${scale})`);
    }
    function show(el: SVGElement, visible: boolean) {
      el.style.visibility = visible ? "visible" : "hidden";
    }
    let frame: number;
    function draw() {
      const s = getState();
      const { phase, progress: p, targetSlot: slot } = s;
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
      const lift = 56 * (1 - down);
      place(cart, x(s.trolleyX), 45);
      rope.setAttribute("x1", String(x(s.trolleyX)));
      rope.setAttribute("x2", String(left));
      rope.setAttribute("y2", String(top - lift - 53));
      place(claw, left, top - lift - 73, reduced.matches ? 0 : -s.swingX * 40, 0.78);
      place(marker, left, top - 7);
      show(marker, aiming);
      marker.style.color = s.grip > 0.65 ? "#9affbf" : s.grip > 0 ? "#ffde6d" : "#ff8f7f";
      show(pile, !risk);
      boxes.forEach((box, i) => show(box, !risk && s.slots[i].filled));
      place(jackpot, x(s.jackpotX), y(s.jackpotZ));
      show(jackpot, risk && (aiming || phase === "plunging" || phase === "grabbing"));
      show(coal, phase === "coal");
      place(coal, left, top);
      const slipping = phase === "slipped" && (risk || slot !== null);
      const dropping = phase === "dropping";
      const tier = slot === null ? 4 : s.slots[slot].tier;
      show(held, s.holding || slipping || dropping);
      wraps.forEach((wrap, i) => {
        wrap.style.display = i + 1 === tier ? "" : "none";
      });
      const fall = reduced.matches ? 1 : Math.min(1, p * p * 2);
      if (slipping) {
        const origin = slot === null ? { x: s.jackpotX, z: s.jackpotZ } : SLOTS[slot];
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
      show(elf, visible && aiming);
      place(elf, dir === "left" ? 725 : 95, 108, 0, 0.9);
      warning.style.opacity = String(Math.min(1, windup * 3));
      place(warning, dir === "left" ? -77 : 77, -10, warningAngles[dir]);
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
          <stop stopColor="#0b3c50" />
          <stop offset="1" stopColor="#278a90" />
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
        <pattern
          id="stripes"
          width="18"
          height="18"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(35)"
        >
          <rect width="18" height="18" fill="#4ee3c8" />
          <rect width="9" height="18" fill="#0e938b" />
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
        <rect x="-106" y="-58" width="212" height="112" fill="#e84251" rx="22" />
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
              <Box tier={tier} />
            </g>
            <text
              y="62"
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
      <g data-part="elf">
        <Elf />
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
        <Box tier={4} />
      </g>
      <g data-part="coal" strokeLinecap="round">
        <path
          d="M-35 8 -25-21 7-29 31-13 36 15 13 28-19 24Z"
          fill="#25303c"
          stroke="#101c2a"
          strokeWidth="4"
        />
        <path d="M-24-5 -17-16 -6-18" fill="none" stroke="#546279" strokeWidth="5" />
        <path d="M-10-1v4 M12-1v4 M-6 15Q0 8 6 15" fill="none" stroke="#fff6da" strokeWidth="4" />
      </g>
      <g data-part="marker" fill="none" stroke="currentColor" strokeWidth="6">
        <circle r="51" stroke="#153f47" strokeWidth="10" />
        <circle r="51" />
        <path d="M0-61V-42 M-61 0H-42 M0 42V61 M42 0H61" strokeLinecap="round" />
      </g>
      <line data-part="rope" y1="42" stroke="#101f32" strokeWidth="6" />
      <g data-part="cart" fill="#f9c24d" stroke="#153f47" strokeWidth="4">
        <rect x="-32" y="-18" width="64" height="37" rx="10" />
        <circle cx="-17" r="6" fill="#fffae7" />
        <circle cx="17" r="6" fill="#fffae7" />
      </g>
      <g data-part="held">
        {[1, 2, 3, 4].map((tier) => (
          <g key={tier} data-part={"wrap" + tier}>
            <Box tier={tier} />
          </g>
        ))}
      </g>
      <g data-part="claw">
        <path
          d="M-28 73 Q-53 95-27 113 M28 73 Q53 95 27 113"
          stroke="#163e42"
          strokeWidth="15"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d="M-28 73 Q-53 95-27 113 M28 73 Q53 95 27 113"
          stroke="#ffc342"
          strokeWidth="8"
          fill="none"
          strokeLinecap="round"
        />
        <image href={santa} width="136" height="109" x="-68" y="-5" />
      </g>
    </svg>
  );
}
