import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RaceResult } from "../../shared/race";
import { view } from "../scene/view";
import { useRoomWinner } from "../sound";
import { roomGain } from "../sound/mixer";
import { sound } from "../sound/session";
import { Ball } from "./Ball";
import { cash } from "./money";
import { revealAt } from "./reveal";
import type { Race, Room } from "./raceRun";

const title = (name: string) => name.replace(/^Sample · /, "");
const count = (n: number) => n + (n === 1 ? " ball" : " balls");

function headline(room: Room, results: readonly RaceResult[]) {
  const winners = results.filter((r) => r.winner);
  if (!winners.length) return "Nobody caught a ball!";
  if (winners.length > 1) return "It’s a tie!";
  const [{ seat }] = winners;
  return seat === room.me ? "You win!" : room.seats.find((s) => s.seat === seat)!.nickname + " wins!";
}

/** Opens everybody's balls side by side, one round at a time, then names the winner. */
export function RaceResults({
  room,
  race,
  results,
  offset,
  children,
}: {
  room: Room;
  race: Race;
  results: readonly RaceResult[];
  offset: number;
  /** What to do next, once every ball is open. */
  children: ReactNode;
}) {
  const read = () => revealAt(Date.now() + offset - race.finishesAt, results);
  const latest = useRef(read);
  latest.current = read;
  const [{ rounds, round, opened, done }, setReveal] = useState(read);
  const heard = useRef(opened);

  useEffect(() => {
    if (done) return;
    const timer = setInterval(() => {
      const next = latest.current();
      setReveal((now) =>
        now.round === next.round && now.opened === next.opened && now.done === next.done ? now : next,
      );
    }, 50);
    return () => clearInterval(timer);
  }, [done]);

  useEffect(() => {
    if (opened <= heard.current) return;
    heard.current = opened;
    const best = Math.max(...results.map((r) => r.prizes[opened - 1]?.prize.cents ?? 0));
    sound.running?.play(best >= 5000 ? "gold" : "unwrap", roomGain);
  }, [opened, results]);
  useRoomWinner(done && results.some((r) => r.winner) ? "finished" : "playing");
  useEffect(() => {
    view.party = done && results.some((r) => r.winner);
    return () => {
      view.party = false;
    };
  }, [done, results]);

  // Columns stay in seat order, so nobody's balls move while they open.
  const tiedOnCount = results.length > 1 && results[0].winner && results[0].balls === results[1].balls;
  const columns = [...results].sort((a, b) => a.seat - b.seat);
  return (
    <>
      <span className="kicker">
        Claw Rush · {done || !rounds ? "Final haul" : "Ball " + Math.max(1, round + 1) + " of " + rounds}
      </span>
      <div role="status">
        <h1 className="victory">{done ? headline(room, results) : "What did you catch?"}</h1>
      </div>
      {done && tiedOnCount && (
        <span>{results[1].winner ? "Same ball count and value. Shared win!" : "Ball count tied. Prize value breaks the tie."}</span>
      )}
      <ol className="race-board" data-count={columns.length} data-race-phase={done ? "finished" : "reveal"}>
        {columns.map(({ seat, prizes, balls, cents, winner, rank }) => {
          const player = room.seats.find((s) => s.seat === seat);
          const mine = prizes.slice(0, opened);
          const total = mine.reduce((sum, { prize }) => sum + prize.cents, 0);
          const current = prizes[round];
          const open = opened > round;
          return (
            <li
              key={seat}
              data-seat={seat}
              data-race-seat={seat}
              data-balls={balls}
              data-cents={done ? cents : undefined}
              data-rank={done ? rank : undefined}
              data-winner={(done && winner) || undefined}
            >
              <h2>{seat === room.me ? "You" : player?.nickname}</h2>
              <strong>{count(balls)}</strong>
              <small>{cash(total)}</small>
              {!done && (
                <div className="opening" aria-hidden="true">
                  {current ? (
                    open ? (
                      <div className="opened" key={round}>
                        <span>{title(current.prize.name)}</span>
                        <b>{cash(current.prize.cents)}</b>
                      </div>
                    ) : (
                      <Ball key={round} pile={race.pile} slot={current.slot} />
                    )
                  ) : null}
                </div>
              )}
              <ul>
                {prizes.map(({ slot, prize }, i) => (
                  <li key={i} data-sealed={i >= opened || undefined}>
                    <Ball pile={race.pile} slot={slot} />
                    {i < opened && (
                      <>
                        <span title={title(prize.name)}>{title(prize.name)}</span>
                        <b>{cash(prize.cents)}</b>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
      {done && children}
    </>
  );
}
