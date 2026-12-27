import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { Control, SceneState, YellEvent } from "../../shared/contract";

type Props = {
  input: (event: YellEvent, control: Control) => void;
  getState: () => SceneState;
  hint?: ReactNode;
  locked?: boolean;
  skip?: () => void;
};

export function Controls({ input, getState, hint, locked, skip }: Props) {
  const grab = useRef<HTMLButtonElement>(null);
  const counter = useRef(0);

  function press() {
    const yell = ++counter.current;
    input({ kind: "hold", level: 1, yell }, "keys");
    input({ kind: "word", word: "grab", yell }, "keys");
    input({ kind: "end", yell }, "keys");
  }

  // Space and a tap share the same button, including its disabled and skip states.
  useLayoutEffect(() => {
    function down(event: KeyboardEvent) {
      if (event.code !== "Space" || event.metaKey || event.altKey || event.ctrlKey) return;
      if (event.target instanceof HTMLButtonElement && event.target !== grab.current) return;
      event.preventDefault();
      if (!event.repeat) grab.current?.click();
    }
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  return (
    <div className="controls">
      <Meters getState={getState} />
      <div className="pad">
        <button
          ref={grab}
          className="grab"
          aria-label={skip ? "Skip" : "Grab"}
          disabled={locked && !skip}
          type="button"
          onClick={skip ?? press}
        >
          {skip ? "Skip" : "Grab"}
          <kbd>Space</kbd>
        </button>
      </div>
      <div className="pad-hint">
        {locked
          ? skip
            ? "Press again to skip"
            : "Hang on, Santa!"
          : (hint ?? "Say left, right, front, back or grab")}
      </div>
    </div>
  );
}

function Meters({ getState }: Pick<Props, "getState">) {
  const volume = useRef<HTMLSpanElement>(null);
  const grip = useRef<HTMLElement>(null);
  useEffect(() => {
    let frame: number;
    let lastLevel = -1;
    function update() {
      const s = getState();
      const level = s.phase === "aiming" || s.phase === "risking" ? s.players[0].level : 0;
      if (volume.current && level !== lastLevel) {
        lastLevel = level;
        volume.current.style.transform = "scaleX(" + level + ")";
        volume.current.setAttribute("aria-valuenow", String(Math.round(level * 100)));
      }
      if (import.meta.env.DEV && grip.current) {
        const percent = Math.round(s.grip * 100) + "%";
        if (grip.current.textContent !== percent) grip.current.textContent = percent;
      }
      frame = requestAnimationFrame(update);
    }
    update();
    return () => cancelAnimationFrame(frame);
  }, [getState]);
  return (
    <div className="meters">
      <div>
        Volume
        <span className="gauge">
          <span ref={volume} role="meter" aria-label="Volume" aria-valuenow={0} />
        </span>
      </div>
      {import.meta.env.DEV && (
        <label>
          Grip <b ref={grip} />
        </label>
      )}
    </div>
  );
}
