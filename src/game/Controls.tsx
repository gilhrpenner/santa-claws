import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { Control, SceneState, Word, YellEvent } from "../../shared/contract";

type Side = Exclude<Word, "grab">;
type Props = {
  input: (event: YellEvent, control: Control) => void;
  getState: () => SceneState;
  hint?: ReactNode;
};

function command(code: string): Word | undefined {
  if (code === "ArrowLeft" || code === "KeyA") return "left";
  if (code === "ArrowRight" || code === "KeyD") return "right";
  if (code === "Space") return "grab";
}

export function Controls({ input, getState, hint }: Props) {
  const [side, setSide] = useState<Side>();
  const root = useRef<HTMLDivElement>(null);
  const counter = useRef(0);
  const active = useRef<{ word: Side; source: string; timer: number; yell: number } | null>(null);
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
    if (word !== "grab" && active.current) return;
    if (word === "grab") release(undefined, false);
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

  useEffect(() => {
    function down(e: KeyboardEvent) {
      if (e.metaKey || e.altKey || e.ctrlKey) return;
      const word = command(e.code);
      if (!word) return;
      if (
        e.code === "Space" &&
        e.target instanceof HTMLButtonElement &&
        !root.current?.contains(e.target)
      )
        return;
      e.preventDefault();
      if (!e.repeat) press(word, e.code);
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
  }, []);

  function direction(word: Side) {
    const source = (e: PointerEvent) => "pointer" + e.pointerId;
    return (
      <button
        type="button"
        aria-label={word === "left" ? "Left" : "Right"}
        className={"push " + word}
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
        <kbd>{word === "left" ? "A" : "D"}</kbd>
      </button>
    );
  }

  return (
    <div className="controls" ref={root} onContextMenu={(e) => e.preventDefault()}>
      <Meters getState={getState} />
      <div className="pad">
        {direction("left")}
        <button className="grab" aria-label="Grab" type="button" onClick={() => press("grab", "button")}>
          Grab<kbd>Space</kbd>
        </button>
        {direction("right")}
      </div>
      <div className="pad-hint">{hint ?? "Hold to charge · Release to push"}</div>
    </div>
  );
}

function Meters({ getState }: Pick<Props, "getState">) {
  const charge = useRef<HTMLSpanElement>(null);
  const breath = useRef<HTMLSpanElement>(null);
  const grip = useRef<HTMLElement>(null);
  useEffect(() => {
    let frame: number;
    function update() {
      const s = getState();
      const p = s.players[0];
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
