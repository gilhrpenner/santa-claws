import { MuteButton, useMachineSound } from "../sound";
import { preloadAnnouncer } from "../sound/announcer";
import { useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { GameSceneProps, YellEvent } from "../../shared/contract";
import { Loading, useClearArea } from "./Backdrop";
import type { Connection } from "./convex";
import { machine } from "../scene/idle";
import { MicNote, MicPrompt } from "./MicPrompt";
import { RaceMatch } from "./RaceMatch";
import { RaceResults } from "./RaceResults";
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

/** A card next to the live machine, or on the snow when there is no 3D. */
function Party({
  beside,
  hush = false,
  wide = false,
  children,
}: {
  beside: boolean;
  hush?: boolean;
  /** Room for everybody's balls, in front of the machine. */
  wide?: boolean;
  children: ReactNode;
}) {
  const area = useClearArea();
  useMachineSound(!hush);
  return (
    <main className={"snow-party" + (beside ? " dimensional" : "") + (wide ? " wide" : "")}>
      {beside && (
        <div className="clear-area" ref={area}>
          <Loading />
        </div>
      )}
      <section className="party-card">{children}</section>
    </main>
  );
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
    <Party beside={!!props.Scene}>
      <MuteButton />
      <span className="kicker">Santa Claws · 2–4 friends</span>
      <h1>Claw Rush</h1>
      <p>
        30 seconds. One pile. Everybody yells at their own Santa.
        <br />
        Catch the most balls to win!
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
    </Party>
  );
}

type TableProps = Omit<Props, "connection"> & { connection: Connection; roomId: Id<"rooms"> };

function Table({ connection, back, roomId, createVoice, Scene }: TableProps) {
  const { client, key: playerKey } = connection;
  const args = { roomId, playerKey };
  const room = useQuery(api.rooms.live, args);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [offset, setOffset] = useState<number>();
  const [listening, setListening] = useState<string>();
  const wantsReady = useRef(false);
  const receiver = useRef<((event: YellEvent) => void) | null>(null);
  const race = room?.race;
  const voice = useVoice(
    createVoice,
    race && !race.results ? listening : undefined,
    {
      onEvent: (e) => receiver.current?.(e),
      onMeter: () => {},
    },
    true,
    "room",
  );

  useEffect(() => {
    if (room?.code) history.replaceState(null, "", roomLink(room.code));
  }, [room?.code]);

  // Everybody in the room stands in front of the same filling.
  const pile = room?.pile;
  useLayoutEffect(() => {
    if (room) machine.pile = pile;
  }, [!room, pile]);

  const closed = room === null;
  const lobby = room?.status === "lobby";
  const me = room?.seats.find((s) => s.seat === room.me);

  // Ready up is a single gesture. Never let a saved seat stand in for a live
  // mic after a reload, a permission change, or a recognizer disconnect.
  useEffect(() => {
    if (!lobby || voice.failed) wantsReady.current = false;
    if (!lobby) return;
    if (voice.ready && wantsReady.current) {
      wantsReady.current = false;
      void act(client.mutation(api.rooms.ready, { roomId, playerKey, ready: true }));
    } else if (me?.ready && !voice.ready) {
      void act(client.mutation(api.rooms.ready, { roomId, playerKey, ready: false }));
    }
  }, [client, roomId, playerKey, lobby, me?.ready, voice.ready, voice.failed]);

  useEffect(() => {
    if (!lobby) return;
    function unready() {
      void client.mutation(api.rooms.ready, { roomId, playerKey, ready: false }).catch(() => {});
    }
    window.addEventListener("pagehide", unready);
    return () => window.removeEventListener("pagehide", unready);
  }, [client, roomId, playerKey, lobby]);

  useEffect(() => {
    if (lobby) preloadAnnouncer();
  }, [lobby]);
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
  if (!room || !me)
    return (
      <Party beside={!!Scene} hush={voice.pending || voice.warming}>
        <h2>{room === null ? "Room closed" : "Connecting…"}</h2>
        <button onClick={back}>Back to start</button>
      </Party>
    );
  const host = room.host === room.me;
  const present = room.seats.filter((s) => !s.away);
  const ready = present.length >= 2 && present.every((s) => s.ready);

  // A race keeps going through a short break in recognition. Space and taps still work.
  if (race && !race.results && !voice.ready && voice.status !== "reconnecting")
    return (
      <Party beside={!!Scene} hush={voice.pending || voice.warming}>
        <MuteButton />
        <h1>Claw Rush</h1>
        <p>The race is on! Your balls are safe.</p>
        <MicPrompt voice={voice} onStart={() => voice.start(false)} />
        <MicNote />
        <button className="plain" onClick={leave}>
          Leave room
        </button>
      </Party>
    );

  if (race && !race.results)
    return (
      <RaceMatch
        key={race.id}
        room={room}
        race={race}
        connection={connection}
        offset={offset}
        Scene={Scene}
        leave={leave}
        receiver={receiver}
        setListening={setListening}
        voice={voice}
      />
    );

  if (race?.results)
    return (
      <Party beside={!!Scene} hush={voice.pending || voice.warming} wide>
        <MuteButton />
        {offset === undefined ? (
          <h2 role="status">Counting the balls…</h2>
        ) : (
          <RaceResults key={race.id} room={room} race={race} results={race.results} offset={offset}>
            {host ? (
              <button
                className="ribbon-button"
                onClick={() => act(client.mutation(api.rooms.rematch, args))}
                disabled={busy}
              >
                Rematch
              </button>
            ) : (
              <p className="party-note">Waiting for the host…</p>
            )}
          </RaceResults>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="plain" onClick={leave}>
          Leave room
        </button>
      </Party>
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
    <Party beside={!!Scene} hush={voice.pending || voice.warming}>
      <MuteButton />
      <span className="kicker">Claw Rush · Share this code</span>
      <h1 className="invite" aria-label="Room code">
        {room.code}
      </h1>
      <button className="plain" onClick={() => copy(roomLink(room.code))}>
        {copied || "Copy invite link"}
      </button>
      <ol className="guest-list">
        {room.seats.map((s) => (
          <li key={s.seat} data-seat={s.seat}>
            <i className="player-dot" />
            <span>
              {s.nickname}
              {s.seat === room.me && " (you)"}
            </span>
            <b>
              {s.away
                ? "Away"
                : s.ready && (s.seat !== room.me || voice.ready)
                  ? "Ready!"
                  : s.seat === room.host
                    ? "Host"
                    : "Joined"}
            </b>
          </li>
        ))}
        {present.length === 1 && <li>Waiting for a friend…</li>}
      </ol>
      {!voice.ready ? (
        <MicPrompt
          voice={voice}
          label="Ready up"
          disabled={busy}
          onStart={() => {
            wantsReady.current = true;
            voice.start();
          }}
        />
      ) : host && ready ? (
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
      {voice.ready && me.ready && !host && <p className="party-note">Waiting for the host…</p>}
      <MicNote />
      {error && <p role="alert">{error}</p>}
      <button className="plain" onClick={leave}>
        Leave room
      </button>
    </Party>
  );
}
