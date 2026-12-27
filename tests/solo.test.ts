import { expect, test } from "vitest";
import { RoundClock } from "../src/game/clock";
import { replay } from "../shared/sim";
import { SoloRun } from "../src/game/solo";
import { createSampleService } from "../src/game/service";

test("60 Hz and stalled frames produce the same log and match server replay", () => {
  const play = (frameMs: number) => {
    const clock = new RoundClock({ seed: 16 }, 1000);
    clock.input({ kind: "hold", yell: 0, level: 1 }, "keys", 1000);
    for (let i = 0; i < 300; i += frameMs) clock.advance(1000 + i);
    clock.input({ kind: "word", word: "right", yell: 0 }, "keys", 1300);
    clock.input({ kind: "end", yell: 0 }, "keys", 1300);
    clock.input({ kind: "hold", yell: 1, level: 1 }, "keys", 1780);
    clock.input({ kind: "word", word: "grab", yell: 1 }, "keys", 1780);
    clock.advance(2100);
    return clock;
  };
  const smooth = play(1000 / 60);
  const stalled = play(500);
  expect(stalled.log).toEqual(smooth.log);
  expect(stalled.state).toEqual(smooth.state);
  expect(stalled.state).toEqual(replay({ seed: 16 }, stalled.log));
  expect(stalled.state.tick).toBe(47);
});

test("a snatched slot still refunds the cane after restock, and results are repeatable", async () => {
  let time = 0;
  const api = createSampleService(
    () => 0,
    () => time,
  );
  const first = await api.startTurn();
  const old = await api.startTurn();
  const drop = new RoundClock({ seed: first.seed }, 0);
  drop.input({ kind: "hold", level: 1, yell: 1 }, "keys", 0);
  drop.input({ kind: "word", word: "grab", yell: 1 }, "keys", 0);
  const win = await api.finishSolo(first.id, drop.log);
  expect(win.status).toBe("caught");
  expect(await api.finishSolo(first.id, [])).toEqual(win);
  expect((await api.startTurn()).restockMs[3]).toBe(3000);
  time += 3000;
  expect((await api.startTurn()).restockMs[3]).toBe(0);
  expect(await api.finishSolo(old.id, drop.log)).toEqual({ status: "snatched" });
});

test.each(["slipped", "snatched"] as const)(
  "a %s drop is settled once, with a refund only for snatched",
  async (status) => {
    let time = 0,
      finishes = 0;
    const run = new SoloRun(
      {
        ...createSampleService(),
        async finishSolo() {
          finishes++;
          return { status };
        },
      },
      () => time,
    );
    async function advance(ms: number) {
      time += ms;
      run.frame();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    run.start();
    await advance(0);
    expect(run.phase).toBe("aiming");
    expect(run.seconds).toBe(20);
    await advance(20000);
    expect(run.phase).toBe("plunging");
    await advance(500);
    if (status === "slipped") await advance(500);
    expect(run.phase).toBe(status);
    expect(run.canes).toBe(status === "slipped" ? 9 : 10);
    expect(run.haul).toBe(0);
    await advance(1200);
    expect(run.phase).toBe("aiming");
    expect(finishes).toBe(1);
  },
);

test("a restored input log preserves the swing and advances controller counters across reload", () => {
  const before = new RoundClock({ seed: 7 }, 0);
  before.input({ kind: "hold", level: 1, yell: 1 }, "keys", 11000);
  before.input({ kind: "word", word: "left", yell: 1 }, "keys", 11600);
  before.input({ kind: "end", yell: 1 }, "keys", 11600);
  before.advance(12000);
  const resumed = new RoundClock({ seed: 7 }, -12000, before.log);
  resumed.advance(0);
  expect(resumed.state).toEqual(before.state);
  resumed.input({ kind: "hold", level: 1, yell: 1 }, "keys", 100);
  resumed.input({ kind: "word", word: "grab", yell: 1 }, "keys", 100);
  resumed.advance(150);
  expect(resumed.log.at(-1)?.yell).toBe(2);
  expect(resumed.state).toEqual(replay({ seed: 7 }, resumed.log));
});
