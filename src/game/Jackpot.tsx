import type { FunctionReturnType } from "convex/server";
import { useEffect, useId, useState } from "react";
import { api } from "../../convex/_generated/api";
import { challengesFor, isDone, POT, utcDay } from "../../shared/jackpot";
import type { Connection } from "./convex";
import { cash } from "./money";
import "./jackpot.css";

export type JackpotState = NonNullable<FunctionReturnType<typeof api.jackpot.state>>;
/** The day the counts belong to travels with them, so midnight never mixes two sets. */
type Today = JackpotState & { day: string };

const DAY_MS = 86_400_000;

/** Stays undefined offline, in practice and on any error. The game never waits for it. */
export function useJackpot(connection?: Connection): Today | undefined {
  const [day, setDay] = useState(() => utcDay(Date.now()));
  const [state, setState] = useState<Today>();

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDay(utcDay(Date.now())),
      DAY_MS - (Date.now() % DAY_MS) + 500,
    );
    return () => clearTimeout(timer);
  }, [day]);

  useEffect(() => {
    if (!connection) return;
    const { client, key, ready } = connection;
    let closed = false;
    let unsubscribe: (() => void) | undefined;
    void ready
      .then(() => {
        if (closed) return;
        const watch = client.watchQuery(api.jackpot.state, { playerKey: key, day });
        function update() {
          try {
            const value = watch.localQueryResult();
            if (value !== undefined) setState(value ? { ...value, day } : undefined);
          } catch {
            setState(undefined);
          }
        }
        unsubscribe = watch.onUpdate(update);
        update();
      })
      .catch(() => {});
    return () => {
      closed = true;
      unsubscribe?.();
    };
  }, [connection, day]);

  return connection ? state : undefined;
}

/** `hold` keeps the last amounts up: a pot that moves mid-air would give our own result away. */
export function PotSign({ jackpot, hold }: { jackpot?: JackpotState; hold: boolean }) {
  const [shown, setShown] = useState(jackpot);
  if (!hold && shown !== jackpot) setShown(jackpot);
  if (!shown) return null;
  return (
    <div className="pot-sign">
      <span>
        <small>Global jackpot</small> <b>{cash(shown.pot)}</b>
      </span>
      {shown.bonus > 0 && (
        <span>
          <small>Your bonus</small> <b>{cash(shown.bonus)}</b>
        </span>
      )}
    </div>
  );
}

/** The way in from the start screen. */
export function JackpotButton({ jackpot, open }: { jackpot: Today; open: () => void }) {
  const challenges = challengesFor(jackpot.day);
  const done = challenges.filter((c) => isDone(c, jackpot.progress)).length;
  return (
    <button className="jackpot-open" onClick={open}>
      <span>
        <small>Global jackpot</small>
        <b>{cash(jackpot.pot)}</b>
      </span>
      <span>
        <small>Daily challenges</small>
        <b>
          {done}/{challenges.length}
        </b>
      </span>
    </button>
  );
}

export function JackpotDialog({ jackpot, close }: { jackpot: Today; close: () => void }) {
  const id = useId();
  const toy = (name: string) => (jackpot.sample ? name.replace(/^Sample · /, "") : name);
  return (
    <dialog
      className="jackpot-dialog"
      aria-labelledby={id}
      ref={(node) => {
        if (node && !node.open) node.showModal();
      }}
      onClose={close}
      // A click outside closes it where the browser knows this. Escape and × work everywhere.
      {...{ closedby: "any" }}
    >
      <div className="jackpot-page">
        {/* Closing natively hands focus back to the button that opened it. */}
        <form method="dialog">
          <button className="close" autoFocus aria-label="Close">
            ×
          </button>
        </form>
        <h1 id={id}>Global jackpot</h1>
        <strong>{cash(jackpot.pot)}</strong>
        <p>Win a $500+ card on a jackpot try to take it. Every card lost on a try adds its price.</p>
        {jackpot.bonus > 0 && (
          <p className="bonus">
            Your jackpot bonus <b>{cash(jackpot.bonus)}</b>
          </p>
        )}

        <h2>Today’s challenges</h2>
        <ul className="challenges">
          {challengesFor(jackpot.day).map((challenge) => {
            const { label, count, goal } = challenge;
            const value = Math.min(goal, jackpot.progress[count]);
            const text = count === "cents" ? cash : String;
            return (
              <li key={label} data-done={isDone(challenge, jackpot.progress) || undefined}>
                <span>{label}</span>
                <b>{value === goal ? "Done" : text(value) + " / " + text(goal)}</b>
                <progress aria-label={label} max={goal} value={value} />
              </li>
            );
          })}
        </ul>
        <p>Each one adds {cash(POT.challenge)} to the jackpot. New set at midnight UTC.</p>

        <h2>Rare wins</h2>
        {jackpot.rares.length ? (
          <ol className="rares">
            {jackpot.rares.map(({ nickname, name, cents, pot, mine }, i) => (
              <li key={i}>
                <span>
                  {mine ? "You" : nickname} <small>{toy(name)}</small>
                </span>
                <b>
                  {cash(cents)}
                  {pot !== null && <small>+ {cash(pot)} jackpot</small>}
                </b>
              </li>
            ))}
          </ol>
        ) : (
          <p>No $500+ cards yet. Be the first!</p>
        )}
        <footer>
          Virtual score, no real prizes. Jackpots go to your bonus, not your haul.
        </footer>
      </div>
    </dialog>
  );
}
