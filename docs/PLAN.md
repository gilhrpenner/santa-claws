# Santa Claws: implementation plan (v6)

> Historical design notes. See the [README](../README.md) for the shipped game. Claw Rush replaced Scream-Off, and steering now requires a microphone.

## Context

Santa Claws is our Build Break week 2 entry: a Christmas claw machine where the claw is Santa in his boxers, steered by yelling. Entries close **Mon Dec 28, 1:59 AM CST** (Sun 11:59 PM PT).

The user approved a multiplayer mode, **Scream-Off**, as the main shared feature: one friend steers while the others scream to shove Santa off target. Force comes from how hard you scream compared with your own range.

Two risks come first: whether yelling steers well, and whether several browsers can fight over one Santa smoothly. Solo is built first, so there is always something to submit.

## Modes

**Solo, on a shared public pile.** 10 candy canes, one per grab; score is the total haul. A **Grumpy Elf** bot winds up and shoves Santa, so judges playing alone still get the tug-of-war. Aiming lasts up to 20 s. Other visitors take presents from the same pile, shown in a live feed.

**Scream-Off, 2-4 friends by link.** Everyone pilots once; a two-player match goes round twice.
1. The pilot has 15 s to line Santa up. Only the pilot can grab. When time runs out he drops wherever he is.
2. Saboteurs can shove him in any of the four directions.
3. Each repeated direction adds a shove. Louder words carry Santa farther.
4. Total sabotage, kicks included, is capped at 80% of the pilot's full force.
5. A caught prize scores its price for the pilot. On a miss, the saboteur with the most force in the last 5 s takes half the middle price of the nearest present's band. A tie is split; if nobody pushed, nobody scores.

Rooms have their own pile. Friends hear each other on their own call; in-game voice chat is out of scope.

**Left, right, forward, back and grab.** Santa starts over the middle. Forward moves away from the player (negative Z). Back moves towards the player.

**Presents.** Thirteen slots across three rows leave room for a chute at the front left. Wrapping shows the price band. The contents stay hidden until the unwrap. A taken slot restocks from its band after 3 s.

| Tier | Price | Where | Best possible grip |
|---|---|---|---|
| 1, brown paper | under $50 | centre cross | 0.90 |
| 2, stripes | $50-500 | outer rows and sides | 0.75 |
| 3, gold | $500-2,500 | three corners | 0.55 |
| 4 | over $2,500 | glowing box only | 0.60 |

**Keep or feed the claw (solo only).** Risk a prize on one free 8-second try at a glowing box that slides side to side, with no elf. The win is a random product from the next tier up costing at least 2x yours; the range is shown first and the option is hidden if none fits. Miss and get coal. A run ends only after this is settled.

**Without a mic.** "Play without mic" sits beside "Yell". Hold an arrow, WASD or a touch-pad direction to charge, then release to push. Space or the Grab button plunges. In rooms, key force is capped at 70%, kicks included, because keys have less lag. The control type is stored with each yell so replays match.

## Stack

| Package | Version |
|---|---|
| React, React DOM | 19.3.1 exactly (Fiber needs below 19.4) |
| Three.js | 0.187.0 exactly (post-processing rejects 0.188) |
| `@react-three/fiber`, `drei`, `postprocessing` | 9.8.2, 10.7.9, 3.2.2 |
| Vite, TypeScript, Vitest | 8.4.6, 7.1.2, 5.1.2 |
| Convex, rate limiter, `convex-test` | 1.52.0, 0.5.0, 0.0.76 |
| Sentry React and bundler plugin | 11.29.0 |
| Wrangler, Playwright | 4.177.0, latest |

**Tested together in a throwaway folder:**
- The Vite build with the Sentry plugin loaded, and a Cloudflare dry run. The bundle was about 400 KB gzipped.
- A **real local Convex server** with generated types, the rate limiter installed, and TypeScript 7 checking the Convex code.
- **Four automated players in one room**, 15 turns, using the input format below. Results matched on every client and the server in all 15, with 0, 50-150 and 150-400 ms of added round-trip lag.

| Added lag | Push seen on another screen, 9 in 10 | Jumps over half a slot |
|---|---|---|
| none | 26 ms | 0 |
| 50-150 ms | 139 ms | 0 |
| 150-400 ms | 357 ms | 0 |

These exclude the 150 ms display delay. Each turn used about 800 function calls and 170 KB of data across four players.

**Not tested yet:** 3D in a real browser, Convex in the cloud, Sentry uploads, phones, and AssemblyAI with real yelling.

**Not used:** TanStack Start (one screen, no server rendering), Rapier (our simulation is small and must replay exactly), WebRTC.

**Hosting:** `npx convex deploy --cmd 'npm run build'`, then `wrangler deploy` with static assets and single-page fallback. The 3D scene loads after a light start screen. Commit the lockfile. Use npm.

## Simulation (`shared/sim.ts`)

One pure function, 60 ticks a second, used in every browser and in Convex. It reads the input list once in order, sorted by tick, player, then sequence.

**Input format**, the same for voice, keys, touch, solo and rooms. Each yell has a number that rises per player.

| Input | Meaning |
|---|---|
| `hold(yell, level)` | Yelling now at this level. The first one starts the yell |
| `word(yell, left / right / forward / back / grab)` | The word was recognised |
| `end(yell)` | Yelling stopped |

- **Voice** gives the trolley a 12-tick push for each recognised direction, then it coasts. A normal word covers about a fifth of the distance from the centre to either rail. Shouting increases the push. Repeats carry successive pulse numbers so a replayed packet cannot add a second push.
- **Keys** send `hold` while pressed, then `word` and `end` on release. The kick uses the accumulated charge (capped at 1) times the peak level.
- **Lost connection** ends a yell after 1.2 seconds without input. A steady scream resends `hold` every 500 ms.
- **Late words** can still use the ended yell's peak and charge for 90 ticks.
- **Force caps** use the combined X/Z magnitude of kicks and pushes. All saboteurs share one budget, even when they push in opposite directions.
- **Swing** follows the trolley on both axes with a damped pendulum. Plain arithmetic keeps replay deterministic across browsers.
- **Rail bumpers** rebound the trolley and cut power into the wall for the current shove. A fresh voice command can immediately push again.
- **Grip:** `best * (1 - 0.6 * offset/0.75 - 0.4 * speed/maxSpeed)`, never below 0.05. Offset and speed use both axes. More than 0.75 from the nearest present, in the chute or outside the grid is a miss.
- **Elf and glowing box** are seeded from the round with integer maths.
- **Grab:** he drops where he is when the command registers. No rewinding, which would erase other people's shoves.

A 250 ms key hold moves about one column, 300 ms about one row. A settled catch takes about 3.5 s to show the plunge, grab, lift, carry and release into the chute. A failed grip can slip during lift or carry. After the first run, press Grab again to skip the animation. Presentation never changes the result.

## Voice (`src/voice/`)

**Loudness, on each player's device**
- Mic with `autoGainControl: false` and echo cancellation on; test noise suppression both ways.
- An AudioWorklet reports loudness every 20 ms. Setup records the room, a whispered left or right, a spoken forward or back and a loud grab.
- A yell starts halfway between the room and that player's whisper, and at least 4 dB above the room. If the whisper is too close to the room, drop that level and start from talking.
- A yell lasts at least 120 ms. It ends after 80 ms below the start level, or 80 ms at 12 dB below its own peak, so the soft "-ft" in "LEFT" is not cut off. A new 6 dB rise starts the next one. Tune these on Stage 0 clips.
- Level is your position between whisper and scream, in five steps. Send a change at most 4 times a second, with a small dead zone to stop flicker.
- Beating your maximum raises it for the match, so faking a weak scream does not pay.

**Words, from AssemblyAI**
- `assemblyai-stt-3-7-realtime-agent`, `mode=manual`, `inactivity_timeout=30`, 50 ms PCM frames at the browser's own `sample_rate`.
- Check the model and mode echoed in `Begin`, because unknown settings are silently ignored.
- The docs list `language_codes` only for older models, so do not rely on it. Compare `keyterms_prompt` and `previous_context_n_turns=0` on Stage 0 clips.

**One yell, one command**
1. Local loudness starts a yell. Santa and your meter react at once.
2. **Between yells, send silence.** When a yell starts, first send the last 150 ms of real sound so its opening consonant is not lost. Quiet chatter never reaches AssemblyAI. In Stage 0, check this does not add lag.
3. Send a `ForceEndpoint` `T` ms after the start, or when the yell ends if sooner. Choose `T` from 500, 700 and 1,200 ms on Stage 0 clips.
4. If a yell goes on past `T`: a saboteur's audio becomes silence until it ends. A pilot or solo player keeps streaming into a **grab-only follow-up**, with its own `ForceEndpoint` when the yell ends, so "LEEEEFT... GRAB!" in one breath works.
5. **Every `ForceEndpoint` has an entry in a queue: yell, grab-only or discard.** All partials and finals go to the oldest entry only, and its final removes it.
6. Each new direction fires once, including repeats. Allow short lead-ins like "go" and "Santa" on command-only phrases. Wait for a final transcript before firing "grab", including a grab after a direction.
7. A yell with no word 1.2 s after its `ForceEndpoint` fizzles, but its entry stays as discard until its final arrives.
8. Each entry is tied to its game turn and socket. Changing turn marks all entries discard.
9. **Out of step:** on a final with nothing queued, a `turn_order` that skips, or a final over 3 s overdue, mark everything discard and fire no commands until the queue is empty. If that fails, use keys and reconnect between turns.
10. If the server rejects a word while that yell is still going, resend it once.

**Sessions**
- One socket per player, opened when they tap Yell. Renew only between turns when under 90 s remain. Cap 10 minutes.
- `Terminate` after 45 s idle outside a turn, on tab hide and on `pagehide`. `inactivity_timeout` closes tabs that die. The steady silence should keep live ones open; if not, send `KeepAlive` every 10 s. Treat an inactivity close as a quiet reconnect.
- If refused or dropped, switch to keys and say so.

**Tokens (`convex/voice.ts`)**
- Only a valid player can get one: 15 s expiry, 600 s session cap, per-player and global rate limits.
- `access` disables `speech_to_speech`, `sync`, `dictation`, `tts` and `llm_gateway`.
- **Stop issuing at 300 tokens a day** (at most about $22 if each opens one full session), or at once with `VOICE_ENABLED`. Tokens can be reused until they expire, so also watch the dashboard, keep auto-pay off and set low-balance alerts. None of this is a hard cap: a balance can go below zero.

## Convex

| Table | Main fields |
|---|---|
| `players` | generated nickname, secret hash |
| `prizes` | name, cents, tier, source URL, checked date, toy shape, colour, approved |
| `slots` | machine (`public` or room), index, tier, prizeId, generation, restockAt |
| `runs` | player, canes left, haul, status |
| `rooms` | code, status, player order, turn index |
| `roomPlayers` | room, player, seat, score, lastSeen |
| `turns` | run or room, pilot, seed, startsAt, endsAt, status, pending prize, result |
| `inputs` | turn, bucket, tick, player, seq, yell, kind, value, level, control |

**Turn states:** `aiming → deciding → risking → done`. Rooms go straight from `aiming` to `done`.

**Solo.** Runs locally with no network lag. `finishSolo(turnId, log)` sends one log for the server to replay: at most 1,200 ticks and 400 inputs, covering no more time than has really passed plus 500 ms.

**Rooms**
1. Each input is a small insert, so players never write to the same document. The **server sets its tick**, so there is no backdated input.
2. The client also sends its estimate of the server time. Inputs over 1 second old are dropped, so nothing queued during a dropout fires late. `end` is always accepted.
3. Each browser runs the simulation 150 ms behind the server clock. If an input arrives behind the picture, replay from a saved state and ease Santa into place.
4. Your own meter and Santa's strain react instantly; his movement waits for the server.
5. Inputs are grouped in 2-second buckets. Subscribe to **all eight at turn start**. Finished buckets never resend, and a reload gets the whole turn, so rejoining is exact.
6. `hold` updates have their own rate limit, so they can never block `word` or `end`.
7. `grab`, or a scheduled `finishTurn` at 15 s, replays the log on the server and settles once. Later inputs are rejected.
8. A 10 s heartbeat marks players away after 25 s. Away pilots are skipped; mid-turn, the timer finishes. Rejoining uses the saved secret.

**Expected load:** about 3,200 function calls and 0.7 MB of input data a match, so the free 1 million calls cover around 300 matches a month. Database traffic is counted separately: read both from the dashboard in Stage 2.

**Result in one mutation.** Replay, find the slot, check it still holds the **same** present the player saw (its generation), roll the slip, take the prize, schedule the restock. If someone else took it first, even if it has restocked, solo players see "SNATCHED!" and get their cane back.

**Risking:** `keep(turnId)`, `startRisk(turnId)`, `finishRisk(turnId, log)`, each safe to repeat. An unanswered choice is kept after 2 minutes; an unfinished risk becomes coal.

**Server checks:** the secret matches; the caller has that role in that turn; states move only forward; levels are 0-1; sequences always rise. Yell numbers rise only when a new yell starts, so a word may still arrive for a yell from the last 90 ticks. Index `inputs` by turn, player and sequence, so this check never makes players conflict. The server cannot prove a level came from a real scream, which is fine for fake candy.

**Files:** `schema.ts`, `players.ts`, `runs.ts`, `turns.ts`, `rooms.ts`, `slots.ts`, `voice.ts`, `prizes.ts`, `prizeIngest.ts` (internal actions using `fetch`), `convex.config.ts`.

## Look and sound

**3D contract:** the scene only draws. It receives the simulation state and simple events, never changes them, and runs on made-up data in a demo view, so 3D and game code can be built separately.

A glowing glass claw machine has a red roof, silver posts and a front-left prize chute. A beaming, slightly daft Santa in candy-cane boxers grabs with two arms and the bobble of his stretchy tuque. The elf stays grumpy. The main view is 3D. The flat fallback shows all three rows without WebGL. Prizes use about 10 toy shapes with name and price tag. Phones get a lower pixel ratio, no bloom and smaller shadows. Physics stays at 60 ticks whatever the frame rate.

About 12 Santa lines and 8 sound effects are generated once and saved in the repo. They play only between yells, so they cannot steer the game. Until they exist, sounds are made in code.

## Partners

| Partner | Job | Evidence |
|---|---|---|
| Convex | Rooms, live inputs, pile, results, rate limits | `convex/` |
| AssemblyAI | Live voice commands for every player | `src/voice/`, `convex/voice.ts` |
| Sentry | Errors, yell-to-word time, room lag and corrections; never audio or transcripts. **Set up right after scaffolding** | `src/instrument.ts`, `vite.config.ts` |
| Firecrawl | Finds products, prices and links before launch, then refreshes them hourly | `convex/prizeIngest.ts`, `convex/crons.ts` |
| Anchor Browser | Four cloud browsers play a room on the live site with keys | `tests/rooms.anchor.ts` |
| Hedra | Santa's voice and sound effects, made once | `scripts/sounds.ts` |

- **Anchor Browser runs Chromium only.** Playwright covers Edge, Firefox and WebKit on this Mac; the user checks real Safari and iPhone. Whether Anchor can draw our 3D scene is unknown, so the room test must also work with a plain 2D view (`?view=flat`). Its free plan allows 5 sessions at once and 5 new ones a minute: reuse them, always delete them afterwards, and use four local Playwright pages if Anchor fails.
- **Hedra needs prepaid funds.** Use its free price estimate and get the user's yes first.
- Play makes no Firecrawl, Hedra or LLM calls. Products stay hidden until a reviewer, or the hourly refresh's own checks, approves them ([details](SOLO.md#hourly-refresh)).

## Build order

| Stage | Playable result | Finish by (CST) |
|---|---|---|
| **0. Scaffold and yell test** | Deployed app with Sentry, then grey-box machine: steering, targets, plunge, retry, keys, sweep mode, yell levels | Page live Sat 10:30 PM; yelling tonight or by Sun 9 AM |
| **1. Solo** | Full run with recognisable Santa, elf, risk box, 12 real products, mic, keys, touch | Sun 9 AM |
| **2. Rooms, grey-box** | Two to four players fighting over one Santa, with live volume meters | Sun noon |
| **3. Submit** | Public pile, feed, leaderboard, first iPhone check | Sun 2 PM |
| **4. Rooms, finished** | Lobby, link, turns, scoring, reconnects | Sun 6 PM |
| **5. Looks and sound** | Full diorama, snow, unwrap and match-end moments, Santa's voice | Sun 9 PM |
| **6. Polish** | Tuning, phone fixes, README | Sun 11 PM |
| **Freeze** | Bug fixes and final check | Mon 12 AM |

Convex, scene, products and keyboard rooms do not wait for the yelling test. An hour over on any stage triggers the next cut.

**First hour, in the real repo:** cloud Convex deploy, Convex types and TypeScript check, a Sentry test error with readable source maps, and Cloudflare deploy. If TypeScript 7 causes trouble, use the newest 5.x.

### Stage 0 gate (15 minutes with the user)

The page scores all five words at talk and scream levels, loudness and "held LEFT then GRAB". Each player gets 10 target attempts apiece with voice, sweep mode and keys.

| Measure | Pass | Fail |
|---|---|---|
| Instant local reaction | under 100 ms | must be fixed in any mode |
| Right command, talking and screaming | 90% | under 80% |
| "Held LEFT then GRAB" gives both | 8 in 10 | under 6 |
| False grabs in 40 directional yells | 0 | 2 or more |
| Yell start to command, 9 in 10 | under 700 ms | over 1,000 ms |
| Whisper, talk, scream told apart | 90% | under 75% |
| Voice hits compared with keys (keys must hit at least 5 in 10) | 70% | under 50% |

- **Words fail:** switch to sweep mode. The trolley moves by itself, loudness drives the swing, "grab" is the only word. It must reach 50% of the keyboard score. In rooms, saboteurs shove against the sweep.
- **Sweep fails too:** keys and touch become the default, and "GRAB" by voice stays as an option.
- **Levels fail:** use two levels, normal and scream.
- **In between:** the user decides by feel.
- **No session by Sunday 9 AM:** ship word steering with sweep mode as an option, tested only with computer-voice clips, and say so.

### Rooms gate (Sunday noon)

1. Four automated players on the live cloud deployment, including grabs and full results.
2. Four Anchor Browser sessions using keys.
3. Five minutes with the user: Mac on Wi-Fi against phone on mobile data, by voice.

- **Pass at up to 150 ms added lag:** every result matches; Santa visibly moves on another screen within 450 ms of the command for 9 in 10; no jumps over half a slot.
- **Pass at 400 ms added lag:** every result matches and there are no jumps over half a slot. Speed is not judged.
- **Too many jumps:** raise the display delay to 250 ms. **Too slow at 150 ms:** lower it to 80 ms. Then test again.
- **Still failing by Sunday 6 PM:** hide rooms behind a flag. The submitted solo game with the elf stands.

## Build log and commits

- The user approved committing and pushing to the public repo **at every milestone**. Scan for secrets first.
- Builders get a fresh agent per task: GPT-6.3 Astra (xhigh) for scaffolding, Sentry, Convex, rooms and voice; Claude Opus 5.6 (xhigh) for all 3D. They work in separate worktrees and commit there; the lead agent checks, merges and pushes.
- Update `hackathon.md` with the Build Break skill once per work session, at most about three entries a day (UTC): Sunday morning, before the 2 PM submission, Sunday evening, and before the final submission.
- List a partner only once code in the repo uses it.

## What to cut, in order

1. Snow and extra scenery
2. Hedra sounds (keep code-made ones)
3. Leaderboard (keep the feed)
4. Risk box
5. Room size from 4 to 2
6. Whole rooms mode, only through the gate above

Never cut: keys and touch, real prices, recognisable Santa, the elf.

## Known limits to test

- **Same physical room:** every mic hears everyone. Tell players to be apart and wear headphones.
- **Another call app using the mic:** it may change mic gain or, on iPhone, take the mic. Recommend computers for Scream-Off with a call; test Discord or Meet alongside the game.
- **Safari:** audio starts only after a tap, and `autoGainControl: false` may be ignored. Setup then relies on relative levels.

## What we need from the user

| When | What |
|---|---|
| **Tonight** | AssemblyAI, Firecrawl and Anchor Browser keys; Sentry upload token if sign-in does not cover it; which Convex team to use |
| **Tonight or by Sunday 9 AM, 15 min** | The yelling session |
| **Sunday morning, 10 min** | Approve 12 products; play a solo run |
| **Sunday noon, 5 min** | Mac against phone, by voice |
| **Before 2 PM** | Card on AssemblyAI: free accounts allow 5 new voice sessions a minute, and a full room uses 4 |
| **Sunday 2 PM, 10 min** | iPhone check; submit on buildbreak.sh |
| **Sunday 4 PM, 15 min** | Scream-Off with a friend on another network |
| **Sunday afternoon** | Hedra key and funds, after seeing the price |
| **Sunday evening** | Final play and approval |

Keys go through a private prompt and live in Convex environment variables, or local ones for test and sound scripts. A four-player room costs about $1.80 an hour at the listed $0.45 per player hour, first drawn from the $50 free credit.

## Verification

- **Simulation:** same log, same result; shuffled arrival gives the same result; every rule in the input table; full-force screaming never wins gold more often than aiming; every slot reachable; repeated words add momentum and the sabotage cap holds for kicks and pushes.
- **Yell matching:** scripted AssemblyAI messages covering changed partials, empty finals, unexpected finals, a final after its yell fizzled, an unexpected final followed by an empty one, quiet speech before a yell, two quick yells, turn change mid-yell, a rejected word, and "LEFT" then "GRAB" both with and without a pause. **Write these tests before the voice code.**
- **Convex:** two players on one slot; double finish by grab and timer; input after the end; stale input after a dropout; wrong role; repeated keep or risk; oversized solo log; pilot leaves mid-turn; reload at second 12; hidden contents never returned.
- **Balance:** simulate 10,000 solo rounds, so neither always keeping nor always risking clearly wins; simulate rooms so an equal pilot catches about 40-60%.
- **Voice regression:** replay Stage 0 clips after each voice change. Clips stay out of the public repo.
- **Browsers:** Playwright in Chromium, Edge, Firefox and WebKit by keys; Chrome, Safari and iPhone by hand with the mic; mic denied, voice refused, tab hidden and restored.
- **Token:** a minted token is refused by a non-streaming product.
- **Judge test:** private window to first swing in under 15 s, with and without a mic.
- **Before submitting:** a test error reaches Sentry, the Build Break skill's `check` passes, a secret scan is clean, and the site and repo open signed out.
- **Speed:** independent suites run at the same time, and routine checks aim to finish within a minute.
