import { ConvexClient } from "convex/browser";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { YellEvent } from "../shared/contract";
import { award, BUCKETS, DISPLAY_MS, resolveRoom, TURN_MS } from "../shared/room";
import { RoomClock, type Room, type RoomTurn } from "../src/game/roomClock";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));
const directions = ["left", "forward", "right", "back"] as const;
const percentile = (data: number[], n: number) =>
  Math.round(data.sort((a, b) => a - b)[Math.ceil(data.length * n) - 1]);

class Measurements {
  bytes = 0;
  calls = 0;
  visible: number[] = [];
  jumps = 0;
  frames = 0;
  reference = new Map<string, RoomTurn["result"]>();
  corrections = 0;
  rawJumps = 0;
  rejected: Record<string, number> = {};
  sent = new Map<string, number>();
  results = new Map<string, boolean[]>();
  grabs = new Set<string>();
  constructor(
    readonly lo: number,
    readonly hi: number,
  ) {}
  delay() {
    return (this.lo + Math.random() * (this.hi - this.lo)) / 2;
  }
  count(value: unknown) {
    this.calls++;
    this.bytes += Buffer.byteLength(JSON.stringify(value));
  }
  report() {
    const turns = this.results.size;
    const matched = [...this.results.values()].filter(
      (checks) => checks.length === 4 && checks.every(Boolean),
    ).length;
    return {
      lag: [this.lo, this.hi],
      matched,
      turns,
      grabs: this.grabs.size,
      commandsSeen: this.visible.length,
      p50: percentile(this.visible, 0.5),
      p90: percentile(this.visible, 0.9),
      jumps: this.jumps,
      frames: this.frames,
      rawJumps: this.rawJumps,
      corrections: this.corrections,
      rejected: this.rejected,
      clientCallsPerTurn: Math.round(this.calls / turns),
      KiBPerTurn: Math.round(this.bytes / turns / 1024),
    };
  }
}

class Bot {
  readonly client: ConvexClient;
  readonly auth = { playerKey: randomBytes(32).toString("hex") };
  roomId!: Id<"rooms">;
  private offset = 0;
  private best = Infinity;
  private active?: RoomClock;
  private cancel: (() => void)[] = [];
  private unwatch?: () => void;
  private pulse?: ReturnType<typeof setInterval>;
  private timer?: ReturnType<typeof setInterval>;
  private waiting = new Set<Promise<void>>();
  private scores = new Map<number, number>();
  private checked = new Set<string>();

  constructor(
    url: string,
    private stats: Measurements,
  ) {
    this.client = new ConvexClient(url);
  }
  get args() {
    return { ...this.auth, roomId: this.roomId };
  }
  private now = () => Date.now() + this.offset;

  async join(code?: string) {
    await this.client.mutation(api.players.join, this.auth);
    this.roomId = code
      ? await this.client.mutation(api.rooms.join, { ...this.auth, code })
      : await this.client.mutation(api.rooms.create, this.auth);
    const ping = async () => {
      const before = Date.now();
      const time = await this.client.mutation(api.rooms.heartbeat, this.args);
      const rtt = Date.now() - before;
      if (rtt < this.best) {
        this.best = rtt;
        this.offset = time - before - rtt / 2;
      }
    };
    for (let i = 0; i < 3; i++) await ping();
    this.pulse = setInterval(() => {
      this.stats.count(this.args);
      void ping();
    }, 10000);
    await this.client.mutation(api.rooms.ready, { ...this.args, ready: true });
  }

  private async play(clock: RoomClock, index: number) {
    const { turn, player } = clock;
    const stats = this.stats;
    let yell = 0;
    const waitUntil = (ms: number) => sleep(turn.startsAt + ms - this.now());
    // Keep writes ordered just as they are on a single Convex socket.
    let prior = Promise.resolve();
    const emit = (event: YellEvent) => {
      if (clock !== this.active || clock.turn.outcome) return;
      const packet = clock.predict(event, "voice", this.now());
      if (!packet) return;
      const sent = Date.now();
      stats.sent.set([turn.id, player, packet.seq].join("/"), sent);
      prior = Promise.all([prior, sleep(stats.delay())]).then(() => {});
      const job = prior.then(async () => {
        const args = { ...this.auth, ...packet };
        const response = await this.client.mutation(api.roomInputs.push, args);
        stats.count([args, response]);
        if (response !== "ok") {
          clock.reject(packet.seq);
          stats.rejected[response] = (stats.rejected[response] ?? 0) + 1;
        }
      });
      this.waiting.add(job);
      void job.finally(() => this.waiting.delete(job));
    };
    const grabAt = [9500, 11200, 12800, TURN_MS][index];
    for (let at = 100 + 47 * player; at + 1000 < grabAt; at += 1250 + Math.random() * 350) {
      await waitUntil(at);
      if (this.active !== clock || clock.turn.outcome) return;
      const level = 0.2 * (1 + Math.floor(Math.random() * 5));
      const word = directions[Math.floor(Math.random() * 4)];
      emit({ kind: "hold", yell: ++yell, level });
      await waitUntil(at + 450);
      emit({ kind: "word", yell, word });
      await waitUntil(at + 700);
      emit({ kind: "hold", yell, level: Math.max(0.2, level - 0.2) });
      await waitUntil(at + 900);
      emit({ kind: "end", yell });
    }
    if (player === 0 && grabAt < TURN_MS) {
      await waitUntil(grabAt - 300);
      emit({ kind: "hold", yell: ++yell, level: 0.5 });
      await waitUntil(grabAt);
      emit({ kind: "word", yell, word: "grab" });
    }
  }

  private begin(room: Room, turn: RoomTurn) {
    this.cancel.forEach((off) => off());
    const stats = this.stats;
    this.scores = new Map(room.seats.map((s) => [s.seat, s.score]));
    const clock = (this.active = new RoomClock(turn, room.me));
    this.cancel = Array.from({ length: BUCKETS }, (_, bucket) =>
      this.client.onUpdate(
        api.roomInputs.bucket,
        { ...this.auth, turnId: turn.id, bucket },
        async (rows) => {
          stats.count(rows);
          await sleep(stats.delay());
          if (this.active !== clock) return;
          const raw = clock.state;
          const fresh = clock.receive(bucket, rows);
          for (const i of fresh) {
            const sent = stats.sent.get([turn.id, i.player, i.seq].join("/"));
            if (sent && i.kind === "word" && i.player !== clock.player) {
              const display = turn.startsAt + ((i.tick + 1) * 1000) / 60 + DISPLAY_MS - this.offset;
              stats.visible.push(Math.max(Date.now(), display) - sent);
            }
          }
          if (!fresh.length || !clock.ready) return;
          stats.corrections++;
          if (
            Math.hypot(raw.trolleyX - clock.state.trolleyX, raw.trolleyZ - clock.state.trolleyZ) >
            0.85
          )
            stats.rawJumps++;
        },
      ),
    );
    void this.play(clock, room.index);
  }

  watch() {
    // Sample the presented trajectory independently of bucket callbacks. The
    // narrowest slot spacing is 1.7. Also report unsmoothed same-tick rewinds.
    let previous: ReturnType<RoomClock["getState"]> | undefined;
    let lastId = "";
    this.timer = setInterval(() => {
      const clock = this.active;
      if (!clock?.ready) return;
      clock.frame(this.now());
      const pose = clock.getState();
      if (previous && lastId === clock.turn.id) {
        this.stats.frames++;
        if (Math.hypot(pose.trolleyX - previous.trolleyX, pose.trolleyZ - previous.trolleyZ) > 0.85)
          this.stats.jumps++;
      }
      previous = pose;
      lastId = clock.turn.id;
    }, 1000 / 60);
    return new Promise<void>((resolve, reject) => {
      this.unwatch = this.client.onUpdate(
        api.rooms.live,
        this.args,
        (room) => {
          this.stats.count(room);
          if (!room || room.status === "finished") return resolve();
          const turn = room.turn;
          if (!turn) return;
          if (this.active?.turn.id !== turn.id) this.begin(room, turn);
          const clock = this.active!;
          clock.turn = turn;
          if (!turn.result || this.checked.has(turn.id)) return;
          this.checked.add(turn.id);
          const server = turn.result;
          const replay = resolveRoom(turn.seed, turn.order.length, clock.log, server.roll);
          const check = award(replay, server.prize);
          const grab = clock.log.find((i) => i.kind === "word" && i.word === "grab");
          if (grab) this.stats.grabs.add(turn.id);
          const checks = this.stats.results.get(turn.id) ?? [];
          if (!this.stats.reference.has(turn.id)) this.stats.reference.set(turn.id, server);
          const paid = room.seats.every(
            (s) => s.score === this.scores.get(s.seat)! + check.points[turn.order.indexOf(s.seat)],
          );
          checks.push(
            clock.ready &&
              paid &&
              replay.status === server.status &&
              isDeepStrictEqual(check, server) &&
              isDeepStrictEqual(server, this.stats.reference.get(turn.id)) &&
              clock.state.tick === server.tick &&
              clock.state.trolleyX === server.trolleyX &&
              clock.state.trolleyZ === server.trolleyZ &&
              (grab ? grab.tick + 1 : 900) === server.tick,
          );
          this.stats.results.set(turn.id, checks);
        },
        reject,
      );
    });
  }

  async close() {
    clearInterval(this.pulse);
    clearInterval(this.timer);
    this.active = undefined;
    this.unwatch?.();
    this.cancel.forEach((off) => off());
    await Promise.all(this.waiting);
    if (this.roomId) await this.client.mutation(api.rooms.leave, this.args);
    await this.client.close();
  }
}

async function match(url: string, lo: number, hi: number, code?: string, count = 4) {
  const stats = new Measurements(lo, hi);
  const bots = Array.from({ length: count }, () => new Bot(url, stats));
  const [host] = bots;
  try {
    await host.join(code);
    const room = (await host.client.query(api.rooms.live, host.args))!;
    for (const bot of bots.slice(1)) await bot.join(room.code);
    const finished = bots.map((bot) => bot.watch());
    if (!code) await host.client.mutation(api.rooms.start, host.args);
    else console.log("Bots ready. Start the match in the browser.");
    await Promise.all(finished);
    return stats.report();
  } finally {
    await Promise.all(bots.map((bot) => bot.close()));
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
      !/^(rooms:|roomInputs:|slots:refill)/.test(row.identifier)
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
    const report = await match(url, lo, hi);
    await sleep(6000); // final discard runs five seconds after the winner screen
    if (!calls || failures || log.exitCode !== null)
      throw new Error("Check local Convex function logs");
    const result = {
      ...report,
      functionsPerTurn: Math.round(calls / report.turns),
      databaseKiBPerTurn: Math.round((read + written) / report.turns / 1024),
    };
    console.log(JSON.stringify(result));
    return result;
  } finally {
    lines.close();
    log.kill();
  }
}

export async function runBots(url: string, code?: string, size = "3") {
  if (code && code !== "--measure") {
    if (!/^[1-3]$/.test(size)) throw new Error("Choose one to three bots.");
    await match(url, 0, 0, code, Number(size));
    return;
  }
  const ranges = [
    [0, 0],
    [50, 150],
    [150, 400],
  ];
  const results = [];
  if (code === "--measure") {
    for (const [lo, hi] of ranges) results.push(await measured(url, lo, hi));
  } else {
    results.push(...(await Promise.all(ranges.map(([lo, hi]) => match(url, lo, hi)))));
    console.log(JSON.stringify(results, null, 2));
  }
  if (
    results.some(
      (r) => r.matched !== 4 || r.grabs !== 3 || r.jumps || (r.lag[1] <= 150 && r.p90 > 450),
    )
  )
    process.exitCode = 1;
}
