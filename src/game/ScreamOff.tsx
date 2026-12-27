import { MuteButton, useRoomWinner } from "../sound";
import { useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { GameSceneProps, YellEvent } from "../../shared/contract";
import type { Connection } from "./convex";
import { cash } from "./money";
import { RoomMatch } from "./RoomMatch";
import type { Room } from "./roomClock";
import { useVoice, type CreateVoice } from "./useVoice";
import "./game.css";
import "./rooms.css";

type Props = {
  back: () => void;
  connection?: Connection;
  Scene?: ComponentType<GameSceneProps>;
  createVoice: CreateVoice;
};

function failure(error: unknown) {
  return error instanceof ConvexError && typeof error.data === "string"
    ? error.data
    : "Connection lost. Try again.";
}

function roomLink(code?: string) {
  const url = new URL(location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  return url.href;
}

export default function ScreamOff({ connection, back, ...props }: Props) {
  const [roomId, setRoomId] = useState<Id<"rooms">>();
  const [code, setCode] = useState(() => new URLSearchParams(location.search).get("room") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const opened = useRef(false);

  async function enter(invite?: string) {
    if (busy || !connection) return;
    setBusy(true);
    setError("");
    try {
      const { client, key, ready } = connection;
      await ready;
      const id =
        invite === undefined
          ? await client.mutation(api.rooms.create, { playerKey: key })
          : await client.mutation(api.rooms.join, { playerKey: key, code: invite });
      setRoomId(id);
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!opened.current && code) void enter(code);
    opened.current = true;
  }, []);

  function exit() {
    history.replaceState(null, "", roomLink());
    back();
  }
  if (connection && roomId)
    return <Table {...props} connection={connection} roomId={roomId} back={exit} />;
  return (
    <main className="snow-party">
      <section className="party-card">
        <span className="kicker">Santa Claws · 2–4 friends</span>
        <h1>Scream-Off</h1>
        <p>
          Take turns steering Santa.
          <br />
          Everyone else shoves him off target!
        </p>
        {connection ? (
          <>
            <button className="ribbon-button" disabled={busy} onClick={() => enter()}>
              Create room
            </button>
            <span className="solo-label">or</span>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === 5) void enter(code);
              }}
            >
              <input
                aria-label="Room code"
                value={code}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                placeholder="CODE"
                maxLength={5}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
              />
              <button disabled={busy || code.length !== 5}>Join</button>
            </form>
            <div role="status">{busy ? "Connecting…" : error}</div>
          </>
        ) : (
          <p role="status">Rooms need a connection to the shared machine.</p>
        )}
        <button className="plain" onClick={exit}>
          Back to start
        </button>
      </section>
    </main>
  );
}

type TableProps = Omit<Props, "connection"> & { connection: Connection; roomId: Id<"rooms"> };

function Table({ connection, back, roomId, createVoice, Scene }: TableProps) {
  const { client, key: playerKey } = connection;
  const args = { roomId, playerKey };
  const room = useQuery(api.rooms.live, args);
  useRoomWinner(room?.status);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [offset, setOffset] = useState<number>();
  const [turn, setTurn] = useState<string>();
  const receiver = useRef<{ event: (event: YellEvent) => void; level: (n: number) => void } | null>(
    null,
  );
  const pilot = !!room?.turn && room.turn.order[0] === room.me;
  const voice = useVoice(
    createVoice,
    room?.turn?.id === turn ? turn : undefined,
    {
      onEvent: (e) => receiver.current?.event(e),
      onMeter: (meter) => receiver.current?.level(meter.level),
    },
    pilot,
  );

  useEffect(() => {
    if (room?.code) history.replaceState(null, "", roomLink(room.code));
  }, [room?.code]);

  const closed = room === null;
  useEffect(() => {
    if (closed) return;
    let active = true;
    let fastest = Infinity;
    async function ping() {
      const start = Date.now();
      try {
        const time = await client.mutation(api.rooms.heartbeat, { roomId, playerKey });
        const rtt = Date.now() - start;
        if (active && rtt < fastest) {
          fastest = rtt;
          setOffset(time - start - rtt / 2);
        }
      } catch {
        if (active) setError("Reconnecting…");
      }
    }
    void ping();
    const timer = setInterval(ping, 10_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client, roomId, playerKey, closed]);

  async function act(request: Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await request;
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  function leave() {
    voice.stop();
    void client.mutation(api.rooms.leave, args).catch(() => {});
    back();
  }
  if (!room)
    return (
      <main className="snow-party">
        <section className="party-card">
          <h2>{room === null ? "Room closed" : "Connecting…"}</h2>
          <button onClick={back}>Back to start</button>
        </section>
      </main>
    );
  const me = room.seats.find((s) => s.seat === room.me)!;
  const host = room.host === room.me;
  const present = room.seats.filter((s) => !s.away);
  const ready = present.length >= 2 && present.every((s) => s.ready);
  const ended = room.status === "finished";

  if (room.turn)
    return (
      <RoomMatch
        room={room}
        turn={room.turn}
        connection={connection}
        offset={offset}
        Scene={Scene}
        leave={leave}
        receiver={receiver}
        setTurn={setTurn}
        voice={voice}
      />
    );

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied("Copied!");
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("Share the code above");
    }
  }

  return (
    <main className="snow-party">
      <MuteButton />
      <section className="party-card">
        <span className="kicker">Scream-Off · {ended ? "Final haul" : "Share this code"}</span>
        {ended ? (
          <Winners room={room} />
        ) : (
          <>
            <h1 className="invite" aria-label="Room code">
              {room.code}
            </h1>
            <button className="plain" onClick={() => copy(roomLink(room.code))}>
              {copied || "Copy invite link"}
            </button>
          </>
        )}
        <ol className="guest-list">
          {[...room.seats]
            .sort((a, b) => b.score - a.score)
            .map((s) => (
              <li key={s.seat} data-seat={s.seat}>
                <i className="player-dot" />
                <span>
                  {s.nickname}
                  {s.seat === room.me && " (you)"}
                </span>
                <b>
                  {ended
                    ? cash(s.score)
                    : s.away
                      ? "Away"
                      : s.ready
                        ? "Ready!"
                        : s.seat === room.host
                          ? "Host"
                          : "Joined"}
                </b>
              </li>
            ))}
          {present.length === 1 && !ended && <li>Waiting for a friend…</li>}
        </ol>
        {ended ? (
          host ? (
            <button
              className="ribbon-button"
              onClick={() => act(client.mutation(api.rooms.rematch, args))}
              disabled={busy}
            >
              Rematch
            </button>
          ) : (
            <p>Waiting for the host…</p>
          )
        ) : (
          <>
            <div className="mic-choices">
              <button aria-pressed={voice.status === "idle" || voice.failed} onClick={voice.stop}>
                Keys & touch
              </button>
              <button
                aria-pressed={voice.status === "ready"}
                disabled={voice.sampling}
                onClick={voice.start}
              >
                {voice.sampling ? "Listening…" : voice.label}
              </button>
            </div>
            {voice.status === "calibrating" && (
              <button className="plain" disabled={voice.sampling} onClick={voice.skip}>
                Skip setup
              </button>
            )}
            <p className="party-note">
              Wear headphones and play apart.
              <br />
              Yells go to AssemblyAI. We don’t keep them.
            </p>
            {host && ready ? (
              <button
                className="ribbon-button"
                onClick={() => act(client.mutation(api.rooms.start, args))}
                disabled={busy}
              >
                Start match
              </button>
            ) : (
              <button
                className="ribbon-button"
                disabled={busy}
                aria-pressed={me.ready}
                onClick={() => act(client.mutation(api.rooms.ready, { ...args, ready: !me.ready }))}
              >
                {me.ready ? "Ready ✓" : "Ready up"}
              </button>
            )}
            {me.ready && !host && <p className="party-note">Waiting for the host…</p>}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="plain" onClick={leave}>
          Leave room
        </button>
      </section>
    </main>
  );
}

function Winners({ room }: { room: Room }) {
  const top = Math.max(...room.seats.map((s) => s.score));
  const winners = room.seats.filter((s) => s.score === top);
  return (
    <>
      <h1 className="victory">
        {winners.length > 1 ? "It’s a tie!" : winners[0].seat === room.me ? "You win!" : "Winner!"}
      </h1>
      <h2>{winners.map((s) => s.nickname).join(" & ")}</h2>
      <strong className="jackpot">{cash(top)}</strong>
    </>
  );
}
