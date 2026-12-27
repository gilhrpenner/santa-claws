import type { ConvexReactClient } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Input } from "../../shared/contract";
import type { SoloService } from "./service";

export type Live = NonNullable<FunctionReturnType<typeof api.slots.live>>;

function playerKey() {
  const key = "santa-claws.player";
  const fresh = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  try {
    const stored = localStorage.getItem(key);
    if (stored && /^[0-9a-f]{64}$/.test(stored)) return stored;
    const value = fresh();
    localStorage.setItem(key, value);
    return value;
  } catch {
    return fresh(); // Storage blocked. The player still lasts for this page.
  }
}

function deadline<T>(operation: Promise<T>, ms = 6000) {
  let timer: number;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("Offline")), ms);
  });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

export function connect(client: ConvexReactClient) {
  const key = playerKey();
  const auth = { playerKey: key };
  const ready = client.mutation(api.players.join, auth);
  // The lobby, game and test pages share one registration, even in Strict Mode.
  const turn = (id: string) => ({ ...auth, turnId: id as Id<"turns"> });
  const service: SoloService = {
    async startTurn(pile) {
      const snapshot = await deadline(client.mutation(api.turns.startTurn, { ...auth, pile }));
      const { id, seed, restockMs, phase } = snapshot;
      let log: Input[] = [];
      try {
        const saved = JSON.parse(sessionStorage.getItem("santa-claws.turn") ?? "null");
        if (saved?.id === id + "-" + phase && Array.isArray(saved.log)) log = saved.log;
        sessionStorage.removeItem("santa-claws.turn");
      } catch {
        /* Resuming the run also works without a local log. */
      }
      return { id, seed, pile: snapshot.pile, restockMs, snapshot, log };
    },
    save(id, log) {
      try {
        sessionStorage.setItem("santa-claws.turn", JSON.stringify({ id, log }));
      } catch {
        /* Storage blocked. Never interrupt the game. */
      }
    },
    finishSolo: (id, log) =>
      deadline(client.mutation(api.turns.finishSolo, { ...turn(id), log: [...log] })),
    async keep(id) {
      await deadline(client.mutation(api.turns.keep, turn(id)));
    },
    startRisk: (id) => deadline(client.mutation(api.turns.startRisk, turn(id))),
    finishRisk: (id, log) =>
      deadline(client.mutation(api.turns.finishRisk, { ...turn(id), log: [...log] })),
  };
  return { client, key, ready, service };
}

export type Connection = ReturnType<typeof connect>;

export function usePile(connection?: Connection) {
  const [nickname, setNickname] = useState("");
  const [live, setLive] = useState<Live | null | undefined>(connection ? undefined : null);
  useEffect(() => {
    if (!connection) return;
    const { client, key, ready } = connection;
    let closed = false;
    let unsubscribe: (() => void) | undefined;
    const timer = window.setTimeout(() => setLive(null), 2500);
    void ready
      .then((name) => {
        if (closed) return;
        setNickname(name);
        const watch = client.watchQuery(api.slots.live, { playerKey: key });
        function update() {
          try {
            const value = watch.localQueryResult();
            if (value === undefined) return;
            clearTimeout(timer);
            setLive(value);
          } catch {
            setLive(null);
          }
        }
        unsubscribe = watch.onUpdate(update);
        update();
      })
      .catch(() => {
        if (!closed) setLive(null);
      });
    return () => {
      closed = true;
      unsubscribe?.();
      clearTimeout(timer);
    };
  }, [connection]);
  return { nickname, live };
}
