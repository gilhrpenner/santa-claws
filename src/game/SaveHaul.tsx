import { useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import {
  canSignIn,
  forgetHaul,
  githubName,
  returning,
  saveHaul,
  signIn,
  type Finished,
} from "./account";
import type { Connection } from "./convex";
import { cash } from "./money";

type Step = "offer" | "busy" | "confirm" | "saved";
type Props = { connection: Connection; run: Finished };

/** Nothing becomes public until the player has seen the exact name and pressed Publish. Their
 * GitHub first name is only used if they pick it. */
function SaveHaul({ connection, run }: Props) {
  const [step, setStep] = useState<Step>(() => (returning() ? "busy" : "offer"));
  const [first, setFirst] = useState("");
  const [github, setGithub] = useState(false);
  const name = github ? first : run.nickname;
  const [note, setNote] = useState("");
  // The server turned this account down, so ask GitHub again instead of reusing it.
  const [refused, setRefused] = useState(false);
  const [unfinished, setUnfinished] = useState(false);

  function show(next: Step, message = "") {
    setStep(next);
    setNote(message);
  }

  useEffect(() => {
    if (!returning()) return;
    let closed = false;
    githubName()
      .catch(() => null)
      .then((found) => {
        if (closed) return;
        setFirst(found ?? "");
        if (found !== null) show("confirm");
        else {
          setUnfinished(true);
          show("offer", "GitHub sign-in didn’t finish. Try again to confirm your email if asked.");
        }
      });
    return () => {
      closed = true;
    };
  }, []);

  async function begin() {
    show("busy");
    try {
      const found = refused ? null : await githubName();
      if (found !== null) {
        setFirst(found);
        show("confirm");
        return;
      }
      await signIn(run, unfinished);
      show("offer"); // Pressing Back returns to this page as it was left.
    } catch {
      show("offer", "Couldn’t open GitHub sign-in.");
    }
  }

  async function publish() {
    show("busy");
    try {
      const result = await saveHaul(connection, run.id, { github, name });
      if (result === "saved") {
        forgetHaul();
        show("saved");
      } else if (result === "unavailable" || result === "wrong name") {
        show("confirm", "Couldn’t save right now. Nothing was published.");
      } else {
        setRefused(true);
        show(
          "offer",
          {
            "sign in": "Your sign-in ended. Sign in again.",
            taken: "Another account already saved this haul.",
            "not github": "That account isn’t linked to GitHub. Try again.",
          }[result],
        );
      }
    } catch {
      show("confirm", "Couldn’t save right now. Nothing was published.");
    }
  }

  return (
    <div className="save-haul" aria-live="polite">
      {step === "offer" && (
        <>
          <button onClick={begin}>Save to Top hauls</button>
          <p>Sign in with GitHub. You’ll see what goes public first.</p>
        </>
      )}
      {step === "busy" && <p>One moment…</p>}
      {step === "confirm" && (
        <>
          {first && (
            <fieldset>
              <legend>Name to show</legend>
              {[run.nickname, first].map((option, i) => (
                <label key={i}>
                  <input
                    type="radio"
                    name="public-name"
                    checked={github === !!i}
                    onChange={() => setGithub(!!i)}
                  />
                  {option}
                  {!!i && " (from GitHub)"}
                </label>
              ))}
            </fieldset>
          )}
          <p>
            Everyone will see only “{name}” and {cash(run.haul)} on Top hauls.
          </p>
          <button onClick={publish}>Publish</button>
        </>
      )}
      {step === "saved" && <p>Saved to Top hauls as {name}</p>}
      {note && <p>{note}</p>}
    </div>
  );
}

/** For the end of a shared run. Practice runs have no score on the server to save. */
export function SaveLatest({ connection }: { connection: Connection }) {
  const run = useQuery(api.runs.latest, canSignIn ? { playerKey: connection.key } : "skip");
  // Saving updates the query too, so judge a run once and let SaveHaul report the rest.
  const [offered, setOffered] = useState<Finished>();
  if (run && !offered && !run.saved && run.haul > 0) setOffered(run);
  return offered && <SaveHaul connection={connection} run={offered} />;
}

/** Back from GitHub, where the page has started over. */
export function SaveReturn({ connection, run, close }: Props & { close: () => void }) {
  function done() {
    forgetHaul();
    close();
  }
  return (
    <dialog
      className="community"
      aria-labelledby="save-haul"
      ref={(node) => {
        if (node && !node.open) node.showModal();
      }}
      onCancel={done}
    >
      <button className="close" onClick={done} aria-label="Close">
        ×
      </button>
      <h2 id="save-haul">Your {cash(run.haul)} haul</h2>
      <SaveHaul connection={connection} run={run} />
    </dialog>
  );
}
