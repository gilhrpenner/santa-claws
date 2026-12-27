import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import { canSignIn } from "./account";
import type { Live } from "./convex";
import { cash } from "./money";

function grabName(live: Live, name: string) {
  return live.sample ? name.replace(/^Sample · /, "") : name;
}

/** `hold` keeps the last line up: while a present is in the air, the news would name our own prize. */
export function Feed({ live, hold }: { live?: Live; hold?: boolean }) {
  const latest = live?.grabs[0];
  const [grab, setGrab] = useState(latest);
  if (!hold && grab !== latest) setGrab(latest);
  return (
    <div className="ticker">
      {live ? (
        <>
          <span>
            {live.active} active{live.sample ? " · Samples" : ""}
          </span>
          {grab && (
            <span>
              {grab.nickname} got {grabName(live, grab.name)}
            </span>
          )}
        </>
      ) : (
        <span>Practice machine</span>
      )}
    </div>
  );
}

export function Community({
  playerKey,
  live,
  close,
}: {
  playerKey: string;
  live: Live;
  close: () => void;
}) {
  const [when, setWhen] = useState<"today" | "allTime">("today");
  const board = useQuery(api.runs.board, { playerKey, day: new Date().toISOString().slice(0, 10) });
  return (
    <dialog
      className="community"
      ref={(node) => {
        if (node && !node.open) node.showModal();
      }}
      onCancel={close}
    >
      <button className="close" onClick={close} aria-label="Close">
        ×
      </button>
      <h2>Top hauls</h2>
      <div className="period">
        <button aria-pressed={when === "today"} onClick={() => setWhen("today")}>
          Today
        </button>
        <button aria-pressed={when === "allTime"} onClick={() => setWhen("allTime")}>
          All time
        </button>
      </div>
      <ol>
        {board?.[when].map(({ name, haul }, i) => (
          <li key={i}>
            {name} <b>{cash(haul)}</b>
          </li>
        ))}
      </ol>
      {!board?.[when].length && <p>{board ? (canSignIn ? "Finish a run and save it with GitHub" : "No hauls yet") : "Loading…"}</p>}
      <h3>Recent grabs</h3>
      {live.grabs.map(({ nickname, name }, i) => (
        <p key={i}>
          {nickname} got {grabName(live, name)}
        </p>
      ))}
      {!live.grabs.length && <p>Be the first to grab!</p>}
      {live.sample && <small>Sample prizes</small>}
    </dialog>
  );
}
