import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import type { Control, Direction, SceneState, Word, YellEvent } from "../../shared/contract";

const keys = { left: "A", right: "D", forward: "W", back: "S" };
type Props = {
  input: (event: YellEvent, control: Control) => void;
  getState: () => SceneState;
  hint?: ReactNode;
  locked?: boolean;
  skip?: () => void;
  player?: number;
};

function command(code: string): Word | undefined {
  if (code === "ArrowLeft" || code === "KeyA") return "left";
  if (code === "ArrowRight" || code === "KeyD") return "right";
  if (code === "ArrowUp" || code === "KeyW") return "forward";
  if (code === "ArrowDown" || code === "KeyS") return "back";
  if (code === "Space") return "grab";
}

export function Controls({ input, getState, hint, locked, skip, player = 0 }: Props) {
  const [side, setSide] = useState<Direction>();
  const root = useRef<HTMLDivElement>(null);
  const counter = useRef(0);
  const active = useRef<{ word: Direction; source: string; timer: number; yell: number } | null>(
    null,
  );
  const send = useRef(input);
  useLayoutEffect(() => {
    send.current = input;
  }, [input]);

  function release(source?: string, push = true) {
    const current = active.current;
    if (!current || (source && current.source !== source)) return;
    active.current = null;
    window.clearInterval(current.timer);
    const { word, yell } = current;
    if (push) send.current({ kind: "word", yell, word }, "keys");
    send.current({ kind: "end", yell }, "keys");
    setSide(undefined);
  }

  function press(word: Word, source: string) {
    // Roll from one key or finger to another without losing a nudge.
    // A late keyup for the old source won't release the new charge.
    if (active.current?.source === source) return;
    release(undefined, word !== "grab");
    const yell = ++counter.current;
    const hold = () => send.current({ kind: "hold", level: 1, yell }, "keys");
    hold();
    if (word === "grab") {
      send.current({ kind: "word", word, yell }, "keys");
      send.current({ kind: "end", yell }, "keys");
      return;
    }
    setSide(word);
    active.current = { word, source, yell, timer: window.setInterval(hold, 500) };
  }

  // A key can arrive on the first painted frame, including after the
  // WebGL boundary switches to the flat view.
  useLayoutEffect(() => {
    function down(e: KeyboardEvent) {
      if (e.metaKey || e.altKey || e.ctrlKey) return;
      const word = command(e.code);
      if (!word || (word === "grab" && player !== 0)) return;
      if (
        e.code === "Space" &&
        e.target instanceof HTMLButtonElement &&
        !root.current?.contains(e.target)
      )
        return;
      e.preventDefault();
      if (e.repeat) return;
      if (!locked) press(word, e.code);
      else if (word === "grab") skip?.();
    }
    function up(e: KeyboardEvent) {
      release(e.code);
    }
    function cancel() {
      release(undefined, false);
    }
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", cancel);
      cancel();
    };
  }, [locked, skip, player]);

  function direction(word: Direction) {
    const source = (e: PointerEvent) => "pointer" + e.pointerId;
    return (
      <button
        type="button"
        aria-label={word[0].toUpperCase() + word.slice(1)}
        className={"push " + word}
        disabled={locked}
        aria-pressed={side === word}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          press(word, source(e));
        }}
        onPointerUp={(e) => release(source(e))}
        onLostPointerCapture={(e) => release(source(e), false)}
        onPointerCancel={(e) => release(source(e), false)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.repeat) press(word, "Enter");
        }}
        onKeyUp={(e) => release(e.code)}
        onBlur={() => release("Enter", false)}
      >
        <svg width="42" height="32" viewBox="0 0 44 34" aria-hidden="true">
          <path
            d="M3 17 21 3V11H40V23H21V31Z"
            fill="currentColor"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth="5"
          />
        </svg>
        <kbd>{keys[word]}</kbd>
      </button>
    );
  }

  return (
    <div className="controls" ref={root} onContextMenu={(e) => e.preventDefault()}>
      <Meters getState={getState} player={player} />
      <div className="pad">
        <div className="dpad">
          {direction("forward")}
          {direction("left")}
          {direction("right")}
          {direction("back")}
        </div>
        {player !== 0 ? (
          <div className="shove-call">Shove!</div>
        ) : (
          <button
            className="grab"
            aria-label={skip ? "Skip" : "Grab"}
            disabled={locked && !skip}
            type="button"
            onClick={skip ?? (() => press("grab", "button"))}
          >
            {skip ? "Skip" : "Grab"}
            <kbd>Space</kbd>
          </button>
        )}
      </div>
      <div className="pad-hint">
        {locked
          ? skip
            ? "Press again to skip"
            : "Hang on, Santa!"
          : (hint ?? "Hold to charge · Release to push")}
      </div>
    </div>
  );
}

function Meters({ getState, player = 0 }: Pick<Props, "getState" | "player">) {
  const charge = useRef<HTMLSpanElement>(null);
  const breath = useRef<HTMLSpanElement>(null);
  const grip = useRef<HTMLElement>(null);
  useEffect(() => {
    let frame: number;
    function update() {
      const s = getState();
      const p = s.players[player];
      if (charge.current) charge.current.style.transform = "scaleX(" + p.charge + ")";
      if (breath.current) breath.current.style.transform = "scaleX(" + p.breath + ")";
      const percent = Math.round(s.grip * 100) + "%";
      if (grip.current && grip.current.textContent !== percent) grip.current.textContent = percent;
      frame = requestAnimationFrame(update);
    }
    update();
    return () => cancelAnimationFrame(frame);
  }, [getState]);
  return (
    <div className="meters">
      <label>
        Charge
        <span className="gauge charge">
          <span ref={charge} />
        </span>
      </label>
      <label>
        Grip <b ref={grip} />
      </label>
      <label>
        Breath
        <span className="gauge">
          <span ref={breath} />
        </span>
      </label>
    </div>
  );
}
