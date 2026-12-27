import { ConvexClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import {
  RAIL_HALF_DEPTH,
  RAIL_HALF_WIDTH,
  type Control,
  type Direction,
  type Input,
  type YellEvent,
} from "../shared/contract";
import { pileFor } from "../shared/pile";
import {
  firstStart,
  nextStart,
  RACE_CYCLE_TICKS,
  RACE_TICKS,
  raceState,
  raceTick,
  rankRace,
  replayAttempt,
  type RaceStart,
} from "../shared/race";
import { evaluateLanding, runToTick } from "../shared/sim";

type Room = NonNullable<FunctionReturnType<typeof api.rooms.live>>;
type Race = NonNullable<Room["race"]>;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));
const pick = <T>(options: T[]): T | undefined =>
  options[Math.floor(Math.random() * options.length)];
const percentile = (data: number[], n: number) =>
  data.length ? Math.round([...data].sort((a, b) => a - b)[Math.ceil(data.length * n) - 1]!) : null;

// A held key accelerates at once and coasts to a stop, 0.7 units per tick of full force.
const KEY_FORCE = 0.7;
const KEY_TRAVEL = 0.7;
// Twelve ticks of the voice impulse in shared/sim.ts.
const voiceTravel = (level: number, depth: boolean) =>
  12 *
  KEY_TRAVEL *
  (0.025 + 0.22 * level ** 2 + 0.5 * Math.max(0, level - 0.6) ** 2) *
  (depth ? RAIL_HALF_DEPTH / RAIL_HALF_WIDTH : 1);

function voiceLevel(distance: number, depth: boolean) {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (voiceTravel(middle, depth) < distance) low = middle;
    else high = middle;
  }
  return high;
}

/** The opening and these moments send every free bot at one present on the same tick.
 * Nobody goes near those presents in between, so they are there to fight over. */
const OPENING_SLOT = 8;
const volleys = [
  { tick: 500, slot: 4 },
  { tick: 1000, slot: 12 },
  { tick: 1500, slot: 5 },
];

/** One attempt at a present, beginning at `from`. Grabs at the best moment of the swing.
 * A careless pilot grabs right after the last shove, wherever that is. */
export function aimAttempt(
  start: RaceStart,
  slot: number,
  options: {
    pile?: number;
    filled: readonly boolean[];
    from?: number;
    /** Hang still over it and grab at exactly this tick. */
    at?: number;
    control?: Control;
    careless?: boolean;
  },
) {
  const { pile, filled, control = "keys", careless = false } = options;
  const target = pileFor(pile).seats[slot]!;
  const log: Input[] = [];
  let tick = Math.max(start.tick, options.from ?? 0);
  let yell = 0;
  const send = (event: YellEvent) =>
    log.push({ ...event, tick, player: 0, control, seq: log.length });

  function shove(word: Direction, distance: number, depth: boolean) {
    if (control === "keys") {
      if (distance < 0.01) return;
      const ticks = Math.ceil(distance / (KEY_TRAVEL * KEY_FORCE));
      send({ kind: "hold", yell: ++yell, level: distance / (KEY_TRAVEL * ticks) });
      send({ kind: "word", yell, word });
      tick += ticks;
      send({ kind: "end", yell });
      return;
    }
    // The quietest possible word still moves him a little.
    if (distance < voiceTravel(0, depth) / 2) return;
    const words = Math.ceil(distance / voiceTravel(1, depth));
    for (let i = 0; i < words; i++) {
      send({ kind: "hold", yell: ++yell, level: voiceLevel(distance / words, depth) });
      tick += 6;
      send({ kind: "word", yell, word });
      tick += 6;
      send({ kind: "end", yell });
      tick += 8;
    }
  }
  const dx = target.x - start.x;
  const dz = target.z - start.z;
  shove(dx < 0 ? "left" : "right", Math.abs(dx), false);
  shove(dz < 0 ? "forward" : "back", Math.abs(dz), true);

  let at = tick + 2;
  let caught = false;
  if (!careless) {
    let best = -1;
    const first = options.at ?? tick + 12;
    const last = options.at === undefined ? tick + 110 : first + 1;
    let state = runToTick(raceState(start, pile), first, log);
    for (; state.tick < last; state = runToTick(state, state.tick + 1, log)) {
      const { slot: hit, status, grip } = evaluateLanding(state, filled);
      if (hit !== slot || status !== "caught" || grip <= best) continue;
      [best, at, caught] = [grip, state.tick, true];
    }
  }
  tick = at;
  send({ kind: "hold", yell: ++yell, level: 1 });
  send({ kind: "word", yell, word: "grab" });
  return { log, tick: at, caught };
}

/** Everything the bots of one match compare with each other. */
class Match {
  bytes = 0;
  calls = 0;
  grabs = 0;
  outcomes: Record<string, number> = {};
  rejected: Record<string, number> = {};
  /** From the grab until its pilot knows the outcome. */
  replies: number[] = [];
  /** From the grab until an opponent sees the present gone. */
  claims: number[] = [];
  failures = new Set<string>();
  /** Each present may be awarded once: slot/generation to the time of its grab. */
  awarded = new Map<string, number>();
  /** Grabs on their way to the server, to time when opponents see the claim. */
  pending = new Map<string, number>();
  /** Presents a bot was told somebody else got to first. */
  contested: string[] = [];
  opening: { outcome: string; contested: boolean }[] = [];
  finals: { seat: number; caught: number[]; room: Room }[] = [];

  constructor(
    readonly lo: number,
    readonly hi: number,
    readonly size: number,
    /** Bots filling in for friends play slower and never gang up on a present. */
    readonly casual = false,
  ) {}
  delay() {
    return (this.lo + Math.random() * (this.hi - this.lo)) / 2;
  }
  count(value: unknown) {
    this.calls++;
    this.bytes += Buffer.byteLength(JSON.stringify(value) ?? "");
  }
  check(ok: boolean, failure: string) {
    if (!ok) this.failures.add(failure);
  }

  /** Every client must end with the same race, and it must follow from the claims. */
  settle() {
    this.check(this.finals.length === this.size, "a bot never got results");
    const [first] = this.finals;
    if (!first) return;
    const shared = ({ race, seats }: Room) => ({
      results: race!.results,
      players: race!.players,
      scores: seats.map(({ seat, score }) => ({ seat, score })),
    });
    const results = first.room.race!.results!;
    for (const { seat, caught, room } of this.finals) {
      this.check(isDeepStrictEqual(shared(room), shared(first.room)), "clients disagree");
      const mine = results.find((r) => r.seat === seat);
      const players = room.race!.players.find((p) => p.seat === seat);
      this.check(isDeepStrictEqual(players?.collected, caught), "collected differs from catches");
      this.check(
        isDeepStrictEqual(mine?.prizes.map((p) => p.slot), caught),
        "revealed prizes differ from catches",
      );
      this.check(
        room.seats.find((s) => s.seat === seat)?.score === mine?.cents,
        "score differs from results",
      );
    }
    this.check(results.length === this.size, "results are missing a player");
    this.check(isDeepStrictEqual(rankRace(results), results), "ranking differs");
    this.check(
      results.reduce((n, r) => n + r.balls, 0) === this.awarded.size,
      "balls differ from awards",
    );
    // Everyone opened with the same grab at the same tick on the same present.
    this.check(
      this.opening.length === this.size &&
        this.opening.filter((o) => o.outcome === "caught").length === 1 &&
        this.opening.filter((o) => o.outcome === "slipped" && o.contested).length ===
          this.size - 1,
      "opening claim was not won exactly once",
    );
    this.check(
      this.contested.every((key) => this.awarded.has(key)),
      "a contested present went to nobody",
    );
    for (const code of Object.keys(this.rejected))
      this.check(code === "closed", "rejected: " + code);
  }

  report() {
    return {
      players: this.size,
      lag: [this.lo, this.hi],
      // Filled lobbies include people, whose view the bots cannot compare.
      ...(!this.casual && { converged: !this.failures.size }),
      failures: [...this.failures],
      balls: this.finals[0]?.room.race!.results!.map((r) => r.balls) ?? [],
      grabs: this.grabs,
      outcomes: this.outcomes,
      rejected: this.rejected,
      replyP50: percentile(this.replies, 0.5),
      replyP90: percentile(this.replies, 0.9),
      claimP50: percentile(this.claims, 0.5),
      claimP90: percentile(this.claims, 0.9),
      clientCalls: this.calls,
      KiB: Math.round(this.bytes / 1024),
    };
  }
}

class Bot {
  readonly client: ConvexClient;
  readonly auth = { playerKey: randomBytes(32).toString("hex") };
  roomId!: Id<"rooms">;
  private offset = 0;
  private best = Infinity;
  private closed = false;
  private gone = false;
  private room?: Room;
  private previous?: Race;
  private caught: number[] = [];
  private changed = new Set<() => void>();
  // One socket each way. Messages are late but never overtake each other.
  private up = Promise.resolve();
  private down = Promise.resolve();
  private pulse?: ReturnType<typeof setInterval>;
  private unwatch?: () => void;

  constructor(
    url: string,
    private match: Match,
  ) {
    this.client = new ConvexClient(url);
  }
  get args() {
    return { ...this.auth, roomId: this.roomId };
  }
  private now = () => Date.now() + this.offset;

  private send<T>(args: unknown, call: () => Promise<T>) {
    const { match } = this;
    this.up = Promise.all([this.up, sleep(match.delay())]).then(() => {});
    return this.up.then(call).then(async (response) => {
      match.count([args, response]);
      await this.receive();
      return response;
    });
  }
  private receive() {
    this.down = Promise.all([this.down, sleep(this.match.delay())]).then(() => {});
    return this.down;
  }

  async join(code?: string) {
    await this.client.mutation(api.players.join, this.auth);
    this.roomId = code
      ? await this.client.mutation(api.rooms.join, { ...this.auth, code })
      : await this.client.mutation(api.rooms.create, this.auth);
    const ping = async () => {
      const before = Date.now();
      const time = await this.send(this.args, () =>
        this.client.mutation(api.rooms.heartbeat, this.args),
      );
      const rtt = Date.now() - before;
      if (rtt < this.best) {
        this.best = rtt;
        this.offset = time - before - rtt / 2;
      }
    };
    for (let i = 0; i < 3; i++) await ping();
    this.pulse = setInterval(() => void ping().catch(() => {}), 10_000);
    await this.client.mutation(api.rooms.ready, { ...this.args, ready: true });
  }

  /** Waits for a snapshot that satisfies `found`. */
  private until<T>(found: () => T | null | undefined | false, ms: number, what: string) {
    return new Promise<T>((resolve, reject) => {
      const check = () => {
        if (this.gone) {
          finish();
          return reject(new Error("The room closed."));
        }
        const value = found();
        if (!value) return;
        finish();
        resolve(value);
      };
      const timer = setTimeout(() => {
        finish();
        reject(new Error("Timed out: " + what));
      }, ms);
      const finish = () => {
        clearTimeout(timer);
        this.changed.delete(check);
      };
      this.changed.add(check);
      check();
    });
  }

  private onRoom(room: Room) {
    const { match } = this;
    const { race } = room;
    this.room = room;
    if (race) {
      const before = this.previous?.id === race.id ? this.previous : undefined;
      for (const [slot, { generation }] of race.slots.entries()) {
        const old = before?.slots[slot]!.generation;
        if (old === undefined) continue;
        match.check(generation >= old, "a stand went back in time");
        if (generation === old) continue;
        const key = slot + "/" + old;
        const grabbed = match.awarded.get(key) ?? match.pending.get(key);
        if (grabbed && !this.mine.has(key)) match.claims.push(this.now() - grabbed);
      }
      for (const { seat, collected } of race.players) {
        const old = before?.players.find((p) => p.seat === seat)?.collected ?? [];
        match.check(
          isDeepStrictEqual(collected.slice(0, old.length), old),
          "a collected present disappeared",
        );
      }
      if (!race.results)
        match.check(!/"(prize|prizes|cents|name)":/.test(JSON.stringify(race)), "prize leaked early");
      this.previous = race;
    }
    for (const check of this.changed) check();
  }
  private mine = new Set<string>();

  private choose(race: Race, opening: boolean, now: number): { slot?: number; at?: number } {
    if (opening) return { slot: OPENING_SLOT };
    const filled = race.slots.flatMap((s, i) => (s.filled ? [i] : []));
    if (this.match.casual) return { slot: pick(filled) };
    const volley = volleys.find((v) => v.tick - now > 150 && v.tick - now < 300);
    if (volley && race.slots[volley.slot]!.filled) return { slot: volley.slot, at: volley.tick };
    return { slot: pick(filled.filter((i) => !volleys.some((v) => v.slot === i))) };
  }

  private async play(race: Race) {
    const { match } = this;
    // The same for everyone, but not above a ball that a blind grab would win.
    let expected = firstStart(race.pile);
    for (;;) {
      const now = this.room!.race!;
      const { attempt, start } = now.mine;
      match.check(isDeepStrictEqual(start, expected), "next start differs from replay");
      const at = race.startsAt + (start.tick * 1000) / 60;
      if (start.tick >= RACE_TICKS) return;
      // Choose on what is visible when he can move again, like a person would.
      const opening = attempt === 0 && !match.casual;
      if (!opening)
        await sleep(at - this.now() + (match.casual ? 600 + Math.random() * 1400 : 0));
      if (this.closed) return;
      const view = this.room!.race!;
      const from = opening ? 30 : raceTick(this.now() - race.startsAt) + 1;
      const { slot, at: together } = this.choose(view, opening, from);
      if (slot === undefined) {
        await sleep(200);
        continue;
      }
      const plan = aimAttempt(start, slot, {
        pile: race.pile,
        filled: view.slots.map((s) => s.filled),
        from,
        at: together,
        control: opening || attempt % 2 ? "keys" : "voice",
        careless: !opening && !together && Math.random() < (match.casual ? 0.4 : 0.15),
      });
      let { log, tick } = plan;
      if (tick >= RACE_TICKS) {
        // Out of time. Try a last grab right at the buzzer, wherever he hangs.
        tick = RACE_TICKS - 1;
        log = log.filter((i) => i.tick < tick && i.seq < log.length - 2);
        const yell = Math.max(0, ...log.map((i) => i.yell)) + 1;
        const { control } = plan.log[0]!;
        const base = { tick, player: 0, control, yell };
        log.push({ ...base, seq: 1000, kind: "hold", level: 1 });
        log.push({ ...base, seq: 1001, kind: "word", word: "grab" });
      }
      const replay = replayAttempt(start, log, race.pile);
      if (!replay) throw new Error("A bot made an invalid log");
      const due = race.startsAt + (tick * 1000) / 60;
      await sleep(due - this.now());
      if (this.closed) return;
      const { slots } = this.room!.race!;
      const landing = evaluateLanding(replay, slots.map((s) => s.filled));
      const key = landing.nearest + "/" + slots[landing.nearest]!.generation;
      if (landing.status === "caught") {
        match.pending.set(key, Math.min(due, match.pending.get(key) ?? Infinity));
      }
      this.mine.add(key);
      const generations = slots.map((s) => s.generation);
      const args = { ...this.auth, raceId: race.id, attempt, log, generations };
      const response = await this.send(args, () => this.client.mutation(api.races.grab, args));
      if (response !== "ok") {
        this.mine.delete(key);
        match.rejected[response] = (match.rejected[response] ?? 0) + 1;
        if (response === "closed" || response === "role") return;
        if (match.rejected[response]! > 20) throw new Error("Grabs keep failing: " + response);
        continue;
      }
      const { mine } = await this.until(
        () => {
          const race = this.room!.race;
          return race && race.mine.attempt > attempt && race;
        },
        5000,
        "the outcome of a grab",
      );
      match.replies.push(this.now() - due);
      match.grabs++;
      const last = mine.last!;
      const outcome = last.contested ? "contested" : last.outcome;
      match.outcomes[outcome] = (match.outcomes[outcome] ?? 0) + 1;
      if (opening) match.opening.push(last);
      match.check(mine.attempt === attempt + 1, "attempt skipped");
      match.check(
        last.tick === tick && last.x === replay.trolleyX && last.z === replay.trolleyZ,
        "grab position differs from replay",
      );
      match.check(!last.contested || last.outcome === "slipped", "contested grab was not a slip");
      // Neighbours may have changed on the way, which can alter the hold but never the target.
      if (last.slot !== null) match.check(last.slot === landing.nearest, "slot differs from replay");
      if (last.outcome === "caught") {
        match.check(!match.awarded.has(key), "a present was awarded twice");
        match.awarded.set(key, due);
        this.caught.push(last.slot!);
      } else this.mine.delete(key);
      if (last.contested) match.contested.push(key);
      if (opening) {
        // A resent grab must not count twice.
        const again = await this.send(args, () => this.client.mutation(api.races.grab, args));
        match.check(again === "sequence", "a resent grab was " + again);
      }
      expected = nextStart(last, replay);
      match.check(mine.start.tick === tick + RACE_CYCLE_TICKS, "flight length differs");
    }
  }

  /** Plays the race once it starts, then waits for the reveal. */
  async race() {
    const { match } = this;
    this.unwatch = this.client.onUpdate(api.rooms.live, this.args, (room) => {
      match.count(room);
      void this.receive().then(() => {
        if (this.closed) return;
        if (room) return this.onRoom(room);
        this.gone = true;
        for (const check of this.changed) check();
      });
    });
    // The host starts a filled lobby from the browser, whenever they like.
    const race = await this.until(
      () => this.room?.race,
      match.casual ? 15 * 60_000 : 20_000,
      "the start of the race",
    );
    await this.play(race);
    const room = await this.until(
      () => this.room?.race?.results && this.room.status === "finished" && this.room,
      race.finishesAt - this.now() + 8000,
      "the results",
    );
    match.check(this.now() >= race.finishesAt - 250, "results came early");
    match.finals.push({ seat: room.me, caught: this.caught, room });
  }

  async close() {
    this.closed = true;
    clearInterval(this.pulse);
    this.unwatch?.();
    if (this.roomId) await this.client.mutation(api.rooms.leave, this.args);
    await this.client.close();
  }
}

async function play(url: string, lo: number, hi: number, size = 4, code?: string) {
  const match = new Match(lo, hi, size, !!code);
  const bots = Array.from({ length: size }, () => new Bot(url, match));
  const [host] = bots as [Bot];
  try {
    await host.join(code);
    const room = (await host.client.query(api.rooms.live, host.args))!;
    for (const bot of bots.slice(1)) await bot.join(room.code);
    const finished = Promise.all(bots.map((bot) => bot.race()));
    if (!code) await host.client.mutation(api.rooms.start, host.args);
    else console.log("Bots ready. Start the match in the browser.");
    await finished;
    if (!code) match.settle();
    return match.report();
  } finally {
    await Promise.allSettled(bots.map((bot) => bot.close()));
  }
}

// Local log entries also count unchanged reactive queries and scheduled work.
// Use a dedicated anonymous backend. Only totals leave this process.
async function measured(url: string, lo: number, hi: number) {
  const log = spawn("./node_modules/.bin/convex", [
    "logs",
    "--success",
    "--history",
    "1",
    "--jsonl",
  ]);
  let start = Infinity;
  let calls = 0;
  let read = 0;
  let written = 0;
  let failures = 0;
  const lines = createInterface({ input: log.stdout });
  lines.on("line", (line) => {
    if (!line.startsWith("{")) return;
    const row = JSON.parse(line);
    if (
      row.kind !== "Completion" ||
      row.executionTimestamp * 1000 < start ||
      !/^(rooms:|races:|slots:refill)/.test(row.identifier)
    )
      return;
    calls++;
    if (row.error && !row.willRetry) failures++;
    read += row.usageStats.databaseReadBytes;
    written += row.usageStats.databaseWriteBytes;
  });
  try {
    await sleep(1500);
    start = Date.now();
    const report = await play(url, lo, hi);
    await sleep(6000); // the last refills and cleanup run after everyone has left
    if (!calls || failures || log.exitCode !== null)
      throw new Error("Check local Convex function logs");
    return {
      ...report,
      functions: calls,
      databaseKiB: Math.round((read + written) / 1024),
    };
  } finally {
    lines.close();
    log.kill();
  }
}

export async function runBots(url: string, code?: string, size = "3") {
  if (code && code !== "--measure") {
    if (!/^[1-3]$/.test(size)) throw new Error("Choose one to three bots.");
    const report = await play(url, 0, 0, Number(size), code);
    console.log(JSON.stringify(report));
    if (report.failures.length) process.exitCode = 1;
    return;
  }
  const results = [];
  if (code) {
    for (const [lo, hi] of [[0, 0], [50, 150], [150, 400]] as const) {
      const result = await measured(url, lo, hi);
      console.log(JSON.stringify(result));
      results.push(result);
    }
  } else {
    results.push(
      ...(await Promise.all([
        play(url, 0, 0),
        play(url, 50, 150),
        play(url, 150, 400),
        play(url, 150, 400, 3),
        play(url, 150, 400, 2),
      ])),
    );
    console.log(JSON.stringify(results, null, 2));
  }
  // Santa holds for about 558 ms after a grab. A later answer freezes him on screen.
  if (results.some((r) => r.failures.length || (r.lag[1]! <= 150 && (r.replyP90 ?? Infinity) > 558)))
    process.exitCode = 1;
}
