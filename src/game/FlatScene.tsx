import { useEffect, useRef, useState } from "react";
import { SLOT_X, SLOT_TIER, type SceneState } from "../../shared/contract";
import santa from "../santa.svg";

const targets = [1, 3, 5];
const x = (world: number) => 410 + world * 58;
const paint = ["", "#f74851", "#22bcaa", "#ffb621", "#ae72ff"];
const ribbon = ["", "#ffda66", "#eafffb", "#fff5bd", "#fff4ad"];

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
  const [height, setHeight] = useState(460);
  const shelf = height - 89;
  const drill = target !== undefined;

  useEffect(() => {
    const el = svg.current!;
    const resize = new ResizeObserver(
      ([
        {
          contentRect: { width, height },
        },
      ]) => {
        if (width) setHeight(Math.max(398, Math.min(840, Math.round((height / width) * 820))));
      },
    );
    resize.observe(el);
    return () => resize.disconnect();
  }, []);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const find = (id: string) => svg.current!.querySelector<SVGElement>("[data-part=" + id + "]")!;
    const [cart, rope, claw, marker, elf, warning, jackpot, guide, coal] = [
      "cart",
      "rope",
      "claw",
      "marker",
      "elf",
      "warning",
      "jackpot",
      "guide",
      "coal",
    ].map(find);
    const boxes = SLOT_X.map((_, i) => find("box" + i));
    const stands = SLOT_X.map((_, i) => find("stand" + i));
    const place = (el: SVGElement, left: number, top: number, angle = 0) =>
      el.setAttribute("transform", "translate(" + left + " " + top + ") rotate(" + angle + ")");
    let frame: number;
    function draw() {
      const s = getState();
      const { phase, progress: p, landingX, targetSlot: slot } = s;
      const risk = phase === "risking" || !s.slots.some((slot) => slot.filled);
      const aiming = phase === "aiming" || phase === "risking";
      const motion = phase === "plunging" ? p * p : phase === "lifting" ? (1 - p) * (1 - p) : 0;
      const down = reduced.matches ? Math.round(motion) : motion;
      const scale = Math.min(1.55, Math.max(1, shelf / 480));
      const rest = Math.max(100, shelf * 0.24);
      const reach = 108 * scale;
      const top = rest + down * (shelf - rest - reach);
      const left = x(landingX);
      place(cart, x(s.trolleyX), 40);
      rope.setAttribute("x1", String(x(s.trolleyX)));
      rope.setAttribute("x2", String(left));
      rope.setAttribute("y2", String(top + 6));
      place(claw, left, top, reduced.matches ? 0 : -s.swing * 40);
      claw.setAttribute("transform", claw.getAttribute("transform") + " scale(" + scale + ")");
      place(marker, left, shelf - 54);
      guide.setAttribute("y1", String(top + reach - (shelf - 54)));
      marker.style.visibility = aiming ? "visible" : "hidden";
      marker.style.color = s.grip > 0.65 ? "#9affbf" : s.grip > 0.3 ? "#ffde6d" : "#ff8f7f";
      const carrying = phase === "lifting" || phase === "slipped" || phase === "coal";
      const drop =
        phase === "slipped" || phase === "coal" ? (reduced.matches ? 1 : Math.min(1, p * p * 3)) : down;
      const heldY = rest + reach + drop * (shelf - rest - reach);
      boxes.forEach((box, i) => {
        const held = slot === i && carrying;
        stands[i].style.visibility = risk ? "hidden" : "visible";
        box.style.visibility = !risk && (s.slots[i].filled || held) ? "visible" : "hidden";
        place(box, held ? left + drop * (x(SLOT_X[i]) - left) : x(SLOT_X[i]), held ? heldY : shelf);
      });
      place(jackpot, x(s.jackpotX), carrying && s.grip ? heldY : shelf);
      jackpot.style.visibility =
        risk && phase !== "unwrapping" && phase !== "coal" ? "visible" : "hidden";
      place(coal, left, heldY);
      coal.style.visibility = phase === "coal" ? "visible" : "hidden";
      const { visible, windup, dir } = s.elf;
      elf.style.visibility = visible && aiming ? "visible" : "hidden";
      place(elf, dir === 1 ? 67 : 753, shelf - 5 - windup * 54, dir * windup * 12);
      warning.style.opacity = String(Math.min(1, windup * 3));
      warning.setAttribute("transform", "scale(" + dir + " 1)");
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [getState, shelf]);

  return (
    <svg
      ref={svg}
      className="flat-machine"
      viewBox={`0 0 820 ${height}`}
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
        <radialGradient id="glow">
          <stop stopColor="#fff6af" />
          <stop offset="1" stopColor="#ffdb6e" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect
        x="7"
        y="7"
        width="806"
        height={height - 14}
        rx="43"
        fill="url(#frost)"
        stroke="#173f48"
        strokeWidth="12"
      />
      <rect x="20" y="25" width="780" height={height - 64} rx="30" fill="url(#flakes)" opacity=".34" />
      <path
        transform={`translate(15 ${shelf + 23})`}
        fill="#115265"
        opacity=".45"
        d="M0 0V-56L44-141 80-80 117-181 174-62 230-110 340-15 503-75 568-34 629-155 694-56 739-172 790-58V0Z"
      />
      <rect
        x="12"
        y="12"
        width="796"
        height={height - 24}
        rx="38"
        fill="none"
        stroke="#ea4851"
        strokeWidth="13"
      />
      <rect
        x="21"
        y="21"
        width="778"
        height={height - 42}
        rx="30"
        fill="none"
        stroke="#ffda78"
        strokeWidth="4"
      />
      <rect
        x="42"
        y="31"
        width="736"
        height="18"
        rx="9"
        fill="url(#candy)"
        stroke="#143f48"
        strokeWidth="4"
      />
      <rect x="24" y={shelf + 22} width="772" height="30" rx="14" fill="#fffcef" />
      <rect x="26" y={shelf + 39} width="768" height="24" rx="10" fill="#173f48" />
      {SLOT_X.map((world, i) => (
        <g key={i} transform={`translate(${x(world)} ${shelf})`} data-part={"stand" + i}>
          <ellipse rx="36" ry="7" cy="29" fill="#80bdc2" />
          <text
            y="60"
            fill={SLOT_TIER[i] === 3 ? "#ffda73" : "#fffbea"}
            textAnchor="middle"
            fontSize="22"
            fontFamily="Lilita One"
          >
            {"$".repeat(SLOT_TIER[i])}
          </text>
          {drill && targets.includes(i) && (
            <>
              <circle r="60" fill="url(#glow)" opacity={target === i ? 1 : 0.45} />
              <rect
                x="-40"
                y="-51"
                width="80"
                height="86"
                rx="16"
                fill="none"
                stroke={target === i ? "#ffdf5c" : "#aff5e0"}
                strokeWidth={target === i ? 6 : 2}
              />
            </>
          )}
        </g>
      ))}
      <g data-part="elf">
        <Elf />
        <path
          data-part="warning"
          d="M-20-83 H5 V-94 L28-76 5-58 V-69 H-20Z"
          stroke="#143f48"
          strokeWidth="3"
          fill="#ffdd5e"
        />
      </g>
      {SLOT_TIER.map((tier, i) => (
        <g key={i} data-part={"box" + i} opacity={drill && !targets.includes(i) ? 0.22 : 1}>
          <Box tier={tier} />
        </g>
      ))}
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
      <g data-part="marker" stroke="currentColor">
        <line data-part="guide" y2="-30" strokeWidth="3" strokeDasharray="5 6" />
        <path d="M-15-24 L0-7 15-24Z" strokeWidth="3" fill="currentColor" strokeLinejoin="round" />
      </g>
      <line data-part="rope" y1="42" stroke="#101f32" strokeWidth="7" />
      <g data-part="cart" fill="#f9c24d" stroke="#153f47" strokeWidth="4">
        <rect x="-32" y="-18" width="64" height="37" rx="10" />
        <circle cx="-17" r="6" fill="#fffae7" />
        <circle cx="17" r="6" fill="#fffae7" />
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
