import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type ComponentType,
  type RefObject,
} from "react";
import { api } from "../../convex/_generated/api";
import type { Control, GameSceneProps, YellEvent } from "../../shared/contract";
import { RACE_MS } from "../../shared/race";
import { view } from "../scene/view";
import { MuteButton, useGameSound } from "../sound";
import { raceCall } from "../sound/announcer";
import { Announcer } from "./Announcer";
import { Ball } from "./Ball";
import { Controls } from "./Controls";
import type { Connection } from "./convex";
import { recordRaceGrab } from "./monitoring";
import { Playfield } from "./Playfield";
import { RaceRun, type Race, type Room } from "./raceRun";
import type { useVoice } from "./useVoice";

type Props = {
  room: Room;
  race: Race;
  offset?: number;
  Scene?: ComponentType<GameSceneProps>;
  leave: () => void;
  connection: Connection;
  /** The mic only listens while this is set. A new value starts a new yell. */
  setListening: (turn?: string) => void;
  voice: ReturnType<typeof useVoice>;
  receiver: RefObject<((event: YellEvent) => void) | null>;
};

function Lineup({ room, race, mine }: { room: Room; race: Race; mine: readonly number[] }) {
  return (
    <div className="lineup" data-count={race.players.length}>
      {race.players.map(({ seat, collected }) => {
        const player = room.seats.find((s) => s.seat === seat);
        const balls = seat === room.me ? mine : collected;
        const name = seat === room.me ? "You" : (player?.nickname.split(" ").slice(1).join(" ") ?? "");
        return (
          <div
            className="player-tag"
            key={seat}
            data-seat={seat}
            data-race-seat={seat}
            data-balls={collected.length}
            data-me={seat === room.me || undefined}
            title={player?.nickname}
            role="group"
            aria-label={name + ": " + balls.length + (balls.length === 1 ? " ball" : " balls")}
          >
            <span>{name}</span>
            <div className="tally">
              <b key={balls.length}>{balls.length}</b>
              <div className="balls">
                {balls.map((slot, i) => (
                  <i key={i}>
                    <Ball pile={race.pile} slot={slot} />
                  </i>
                ))}
              </div>
            </div>
            {player?.away && <small>Away</small>}
          </div>
        );
      })}
    </div>
  );
}

/** What React has to know about the run. Everything that moves is read by the scene itself. */
const look = (run: RaceRun) => ({
  phase: run.phase,
  seconds: Math.max(0, Math.ceil((RACE_MS - Math.max(0, run.ms)) / 1000)),
  active: run.active,
  balls: run.balls,
  ear: run.ear,
  message: run.message,
});
type Look = ReturnType<typeof look>;
const same = (a: Look | undefined, b: Look) =>
  !!a && (Object.keys(b) as (keyof Look)[]).every((key) => String(a[key]) === String(b[key]));

export function RaceMatch({
  room,
  race,
  offset,
  Scene,
  connection,
  leave,
  receiver,
  setListening,
  voice,
}: Props) {
  const { client, key: playerKey } = connection;
  const [run] = useState(() => new RaceRun(race, room.me));
  const getState = useCallback(() => run.getState(), [run]);
  const [display, setDisplay] = useState<Look>();
  const [disconnected, setDisconnected] = useState(false);

  useLayoutEffect(() => {
    const settled = run.receive(race);
    if (settled) recordRaceGrab(settled);
  }, [run, race]);

  useEffect(() => {
    const check = () => setDisconnected(!client.connectionState().isWebSocketConnected);
    const stop = client.subscribeToConnectionState(check);
    check();
    return stop;
  }, [client]);

  useEffect(() => {
    if (offset === undefined) return;
    let frame: number;
    function draw() {
      run.frame(Date.now() + offset!);
      const next = look(run);
      setDisplay((before) => (same(before, next) ? before : next));
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [run, offset]);

  // With a dive every couple of seconds, the camera stays put instead of following each one.
  useEffect(() => {
    view.steady = true;
    return () => {
      view.steady = false;
    };
  }, []);

  function input(event: YellEvent, control: Control) {
    if (offset === undefined) return;
    const grab = run.input(event, control, Date.now() + offset);
    if (!grab) return;
    const refuse = (over: boolean) => {
      run.reject(grab.attempt, over);
      if (!over && control === "voice" && event.kind === "word" && receiver.current)
        voice.rejectWord(event.yell, event.word);
    };
    void client.mutation(api.races.grab, { ...grab, raceId: race.id, playerKey }).then(
      (response) => {
        if (response !== "ok") refuse(response === "closed" || response === "role");
      },
      () => refuse(false),
    );
  }
  useLayoutEffect(() => {
    receiver.current = (event) => input(event, "voice");
    return () => {
      receiver.current = null;
    };
  });

  // The introduction says the commands out loud, so nobody listens before the race starts. Then
  // the mic stays open through every flight, and the run ignores what it cannot use.
  const { phase, seconds = 0, active = false, balls = [], message = "", ear = 0 } = display ?? {};
  const racing = !!phase && phase !== "countdown" && seconds > 0;
  useEffect(() => {
    setListening(racing ? race.id + "-" + ear : undefined);
    return () => setListening(undefined);
  }, [racing, race.id, ear, setListening]);

  // The announcer speaks before the race and counts down its end.
  useGameSound("room", () =>
    run.ms < 0 ? undefined : { state: run.getState(), turn: run.turnId, miss: run.missed, player: 0 },
  );

  return (
    <main
      className={"arcade scream race" + (Scene ? " dimensional" : "")}
      data-race-phase={phase ?? "syncing"}
    >
      <header className="room-hud">
        <div className="scoreboard">
          <button className="back" aria-label="Leave room" onClick={leave}>
            ‹
          </button>
          <div className="score">
            <small>Claw Rush</small>
            Most balls wins!
          </div>
          <span className={"time" + (racing && seconds <= 5 ? " hurry" : "")} aria-label="Time left">
            {racing ? seconds + "s" : "★"}
          </span>
          <MuteButton />
        </div>
        <Lineup room={room} race={race} mine={display ? balls : (race.players.find((p) => p.seat === room.me)?.collected ?? [])} />
      </header>
      <Playfield Scene={Scene} getState={getState} heard={voice.feed} standIn />
      <div className="dock">
        <div role="status" className="notice">
          {message}
        </div>
        <Controls
          input={input}
          locked={!active}
          getState={getState}
        />
      </div>
      <Announcer
        live
        read={() => (offset === undefined ? null : raceCall(Date.now() + offset - race.startsAt))}
      />
      {(disconnected || offset === undefined) && (
        <div role="status" className="room-splash">
          {disconnected ? "Reconnecting…" : "Syncing…"}
        </div>
      )}
    </main>
  );
}
