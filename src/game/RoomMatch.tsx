import { MuteButton, useGameSound } from "../sound";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type RefObject,
} from "react";
import { api } from "../../convex/_generated/api";
import type { Control, GameSceneProps, YellEvent } from "../../shared/contract";
import { BUCKETS, TURN_MS } from "../../shared/room";
import type { Connection } from "./convex";
import { Controls } from "./Controls";
import { Playfield } from "./Playfield";
import { RoomClock, type Room, type RoomTurn } from "./roomClock";
import type { useVoice } from "./useVoice";
import { cash } from "./money";

type Props = {
  room: Room;
  turn: RoomTurn;
  offset?: number;
  Scene?: ComponentType<GameSceneProps>;
  leave: () => void;
  connection: Connection;
  setTurn: (turn?: string) => void;
  voice: ReturnType<typeof useVoice>;
  receiver: RefObject<{ event: (event: YellEvent) => void; level: (n: number) => void } | null>;
};

const arrow = { left: "←", right: "→", forward: "↑", back: "↓" };

function Lineup({ clock, room }: { clock: RoomClock; room: Room }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame: number;
    const meters = [...root.current!.querySelectorAll("meter")];
    const shoves = [...root.current!.querySelectorAll("b")];
    const until = meters.map(() => 0);
    function draw(time: number) {
      const state = clock.getState();
      state.players.forEach((p, i) => {
        meters[i].value = p.level;
        const force = clock.forces[i];
        if (p.push && force > 0) {
          const shove = arrow[p.push] + " " + Math.round(force * 100) + "%";
          if (shoves[i].textContent !== shove) shoves[i].textContent = shove;
          until[i] = time + 350;
        } else if (time > until[i] && shoves[i].textContent) shoves[i].textContent = "";
      });
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [clock]);

  return (
    <div ref={root} className="lineup" data-count={clock.turn.order.length}>
      {clock.turn.order.map((seat, i) => {
        const s = room.seats.find((s) => s.seat === seat)!;
        return (
          <div className="player-tag" key={seat} data-seat={seat} title={s.nickname}>
            <span>
              {!i && "★ "}
              {seat === room.me ? "You" : s.nickname.split(" ").slice(1).join(" ")}
            </span>
            <meter min="0" max="1" aria-label={s.nickname + " loudness"} />
            <div>
              {s.away ? "Away" : cash(s.score)}
              <b />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function resultText(turn: RoomTurn, room: Room) {
  const result = turn.result;
  if (!result) return "";
  if (result.prize)
    return result.prize.name.replace(/^Sample · /, "") + " · " + cash(result.prize.cents);
  const paid = turn.order.filter((_, i) => result.points[i]);
  if (!paid.length) return result.status === "miss" ? "Missed!" : "Slipped!";
  const name =
    paid.length > 1
      ? "Team shove"
      : paid[0] === room.me
        ? "Your shove"
        : room.seats.find((s) => s.seat === paid[0])!.nickname + "’s shove";
  return name + "! +" + cash(Math.max(...result.points)) + (paid.length > 1 ? " each" : "");
}

export function RoomMatch({
  room,
  turn,
  offset,
  Scene,
  connection,
  leave,
  receiver,
  setTurn,
  voice,
}: Props) {
  const { client, key: playerKey } = connection;
  // Keep the cabinet mounted between turns. Only the log and controls reset.
  const clock = useMemo(() => new RoomClock(turn, room.me), [turn.id, room.me]);
  const current = useRef(clock);
  const getState = useCallback(() => current.current.getState(), []);
  const [failed, setFailed] = useState(false);
  const [display, setDisplay] = useState<{ clock: RoomClock; seconds: number }>();
  const seconds = display?.clock === clock ? display.seconds : undefined;
  const [disconnected, setDisconnected] = useState(false);
  const pilot = room.seats.find((s) => s.seat === turn.order[0])!;
  const me = clock.player === 0;
  const active = seconds !== undefined && seconds > 0 && !turn.outcome;

  useLayoutEffect(() => {
    current.current = clock;
    clock.turn = turn;
  }, [clock, turn]);
  useEffect(() => {
    const stops = Array.from({ length: BUCKETS }, (_, bucket) => {
      const watch = client.watchQuery(api.roomInputs.bucket, {
        playerKey,
        turnId: turn.id,
        bucket,
      });
      function update() {
        try {
          const rows = watch.localQueryResult();
          if (rows) clock.receive(bucket, rows);
        } catch {
          setDisconnected(true);
        }
      }
      const stop = watch.onUpdate(update);
      update();
      return stop;
    });
    const check = () => setDisconnected(!client.connectionState().isWebSocketConnected);
    const stop = client.subscribeToConnectionState(check);
    check();
    return () => {
      stop();
      stops.forEach((off) => off());
    };
  }, [clock, client, playerKey, turn.id]);

  useEffect(() => {
    if (offset === undefined) return;
    let frame: number;
    let last: number | undefined;
    function draw() {
      const now = Date.now() + offset!;
      clock.frame(now);
      const elapsed = now - turn.startsAt;
      const time =
        elapsed < 0
          ? Math.floor(elapsed / 1000)
          : Math.max(0, Math.ceil((TURN_MS - elapsed) / 1000));
      if (clock.ready && time !== last) {
        last = time;
        setDisplay({ clock, seconds: time });
      }
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [clock, offset, turn.startsAt]);

  function input(event: YellEvent, control: Control) {
    if (!active || offset === undefined || disconnected) return;
    const message = clock.predict(event, control, Date.now() + offset);
    if (!message) return;
    const reject = () => {
      clock.reject(message.seq);
      if (
        event.kind === "word" &&
        control === "voice" &&
        receiver.current &&
        current.current === clock &&
        !clock.turn.outcome
      )
        voice.rejectWord(event.yell, event.word);
    };
    void client.mutation(api.roomInputs.push, { ...message, playerKey }).then((response) => {
      if (response !== "ok") reject();
    }, reject);
  }
  const onVoice = (event: YellEvent) => input(event, "voice");
  useLayoutEffect(() => {
    receiver.current = {
      event: onVoice,
      level: (level) => {
        clock.localLevel = level;
      },
    };
    return () => {
      receiver.current = null;
    };
  });
  useEffect(() => {
    setTurn(active ? turn.id : undefined);
    return () => setTurn(undefined);
  }, [active, turn.id, setTurn]);

  const countdown = seconds !== undefined && seconds < 0;
  const paused = disconnected || seconds === undefined;
  useGameSound("room", () => {
    if (!paused) return { state: getState(), turn: turn.id, seconds, miss: turn.outcome === "miss" };
  });
  const shout = resultText(turn, room);
  const shove = turn.result?.points.slice(1).some((points) => points > 0);
  const hint = voice.failed
    ? "Mic off · Use keys or touch"
    : voice.status === "ready"
      ? me
        ? "Yell to steer · Grab to drop"
        : "Yell a direction to shove"
      : "Hold to charge · Release to push";

  return (
    <main
      className={"arcade scream" + (Scene && !failed ? " dimensional" : "")}
      data-turn={room.index + 1}
      data-role={me ? "pilot" : "shove"}
    >
      <header className="room-hud">
        <div className="scoreboard">
          <button className="back" aria-label="Leave room" onClick={leave}>
            ‹
          </button>
          <div className="score">
            <small>
              Turn {room.index + 1} / {room.total}
            </small>
            {me ? "You pilot!" : "You shove!"}
          </div>
          <span
            className={"time" + (active && seconds! <= 5 ? " hurry" : "")}
            aria-label="Time left"
          >
            {active ? seconds + "s" : "★"}
          </span>
          <MuteButton />
        </div>
        <Lineup clock={clock} room={room} />
      </header>
      <Playfield
        Scene={failed ? undefined : Scene}
        failed={() => setFailed(true)}
        getState={getState}
      />
      <div className="dock">
        <Controls
          key={turn.id}
          input={input}
          locked={!active || disconnected}
          player={clock.player}
          getState={clock.getState}
          hint={hint}
        />
      </div>
      {(countdown || shout || paused) && (
        <div
          role="status"
          data-shove={shove || undefined}
          className={"room-splash" + (shout ? " payoff" : "") + (shout.length > 42 ? " long" : "")}
        >
          {paused
            ? disconnected
              ? "Reconnecting…"
              : "Syncing…"
            : shout || (
                <>
                  <span>{me ? "You’re up!" : "Shove " + pilot.nickname + "!"}</span>
                  <strong>{-seconds!}</strong>
                </>
              )}
        </div>
      )}
    </main>
  );
}
