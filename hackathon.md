# Hackathon log

- **Project:** Santa Claws
- **Event:** Build Break
- **What it does:** Steer Santa by voice, grab a capsule, then keep the product or risk it for a jackpot. Play solo or race up to three friends in Claw Rush.
- **Live app:** https://santa-claws.gilpenner.workers.dev
- **Repo:** https://github.com/gilhrpenner/santa-claws
- **Frontend:** Other (Cloudflare Workers static assets)
- **Convex deployment:** https://tame-hornet-614.convex.cloud
- **Components:** @convex-dev/rate-limiter
- **Partner stack:** convex, workos, firecrawl, assemblyai, sentry, anchorbrowser
- **Convex features:** queries, realtime queries, mutations, internal functions, actions, scheduled functions, crons, indexes, registered component, authentication
- **Auth:** WorkOS
- **AI models:** assemblyai-stt-3-7-realtime-agent
- **Started:** 2026-12-27T02:32:20Z
- **Last updated:** 2026-12-28T00:09:39Z

## Partner evidence

- **Convex:** Replays grabs, settles contested balls, updates daily challenges and broadcasts race standings (`convex/turns.ts`, `convex/races.ts`, `convex/jackpot.ts`, `convex/rooms.ts`).
- **WorkOS:** Optional GitHub sign-in lets a player publish a Top Haul after Convex verifies their identity (`src/game/account.ts`, `convex/auth.config.ts`, `convex/runs.ts`).
- **Firecrawl:** An opt-in hourly job rechecks store prices and can discover a new product once per day when stock is low (`convex/crons.ts`, `convex/prizeIngest.ts`, `convex/prizes.ts`).
- **AssemblyAI:** Recognizes five spoken commands using short-lived streaming tokens. A separate script records the announcer clips ahead of play (`convex/voice.ts`, `src/voice/assembly.ts`, `src/voice/matcher.ts`, `scripts/announcer.mjs`).
- **Sentry:** Tracks browser errors, voice latency, mic failures, grab outcomes and frame times. Filters exclude speech and player details (`src/telemetry.ts`, `src/instrument.ts`, `tests/monitoring.spec.ts`).
- **Anchor Browser:** Test tooling runs a private race in four cloud browsers with synthetic microphone input and checks all players see the same scores (`scripts/anchor-rooms.ts`, `scripts/anchor-lib.ts`).

## Log

### 2026-12-27 - working tree
Created the repository and started this build log. No app code yet.

### 2026-12-27 - a713e1a
Scaffolded the app: a Christmas start screen, a 3D placeholder that loads on
demand, and a flat view for devices without WebGL (`src/App.tsx`,
`src/scene/GameScene.tsx`). Added a live Convex health query and the rate
limiter component (`convex/health.ts`, `convex/convex.config.ts`). Sentry
received a test error with readable source maps (`src/instrument.ts`).

### 2026-12-27 - b909c87
Built the game on one deterministic simulation that runs in the browser and is
replayed on the server (`shared/sim.ts`). Solo play uses a live shared pile with
restocks, refunds and rankings (`convex/turns.ts`, `convex/slots.ts`). Santa
moves in four directions over 13 presents and carries catches to a chute.
Scream-Off rooms let 2 to 4 players take turns while the others shove
(`convex/rooms.ts`, `convex/roomInputs.ts`, `src/game/ScreamOff.tsx`).
Voice controls for AssemblyAI and a Firecrawl prize importer are written and
tested against fakes only (`src/voice/`, `convex/prizeIngest.ts`). Neither has
run against the real service yet, so they are not listed as partners.

### 2026-12-27 - 9a15c07
Added the 3D claw machine as the main view (`src/scene/GameScene.tsx`,
`src/game/SceneLoader.ts`): a snowy cabinet with a working gantry and prize
chute, where a cheerful Santa grabs presents with both arms and his long hat.
All of it is built in code with Three.js. A flat view remains for devices
without WebGL. The game went live on Cloudflare with a production Convex
backend and sample prizes.

### 2026-12-27 - voice and sound
Connected the live game to AssemblyAI streaming. In a test with 32 clips from
computer voices on the live site, 31 gave the right result, with a median of
0.44 seconds from yell to command and no false grabs. Command hints and a few
known mishearings fixed most early misses (`src/voice/words.ts`). Real people
yelling has not been tested yet. Added music and effects made in code, kept
silent while a microphone is listening (`src/sound/`).

### 2026-12-27 - working tree, partner integrations
Added a five-command voice tutorial and product links on prize cards. Convex
deals cached prizes at the start of a game, tracks daily challenges and records
rare wins and jackpot payouts (`src/game/VoiceWarmUp.tsx`, `src/game/PrizeSource.tsx`,
`convex/slots.ts`, `convex/jackpot.ts`). Guests can play without publishing a
score. Four Anchor Browser sessions finished a private match with matching
scores. Browser tests check the fields sent to Sentry.

### 2026-12-27 - Claw Rush
Replaced the turn-based room with a 30-second race. Each player steers their
own Santa. Convex replays each grab and awards a contested ball once.
The room reveals the prizes together. Capsule count decides the winner,
with value breaking ties (`shared/race.ts`, `convex/races.ts`,
`src/game/RaceResults.tsx`). AssemblyAI voices the countdown from bundled
clips, so starting a race makes no speech synthesis requests.

Four Anchor browsers tested the deployed race using synthetic microphone input.
All 24 spoken grabs started a dive and all four clients agreed on the standings.
See [the test and its limits](docs/ANCHOR.md).

### 2026-12-27 - 7e3e8ef, cabinet and videos
Capsules fall into uneven piles. Santa swings, tilts on contact and can lose
his grip during the lift. A dropped ball stays in the machine. A jackpot
attempt keeps the original capsule's design (`src/scene/rain.ts`, `shared/grab.ts`,
`src/scene/stage.ts`, `tests/jackpot-ball.spec.ts`).

Added a 45-second trailer and a 20-second tutorial. Watching the tutorial
during voice setup pauses recognition and keeps completed commands. The
buttons sit below the captions (`src/game/GameVideo.tsx`, `src/game/Start.tsx`,
`src/game/useVoice.ts`, `tests/tutorial.spec.ts`).

### 2026-12-27 - 32195a1
Both videos close on Escape or a click outside the player. The voice tutorial
resumes with completed commands intact (`src/game/GameVideo.tsx`, `tests/tutorial.spec.ts`).

### 2026-12-27 - 31deb80
The machine now reuses snow and tree geometry on return visits. The browser
unpacks compressed models and loads the scene in parallel. Versioned assets
can stay cached for a year. The page revalidates and live scores still come
from Convex (`src/scene/kit/keep.ts`, `src/scene/model.ts`, `src/game/SceneLoader.ts`,
`public/_headers`, `worker/index.ts`, `tests/caching.test.ts`).

### 2026-12-27 - 8f702c4
Converted Santa’s shading texture to WebP while keeping the mesh and rig intact
(`public/Santa.glb`). Sentry now measures when the 3D machine starts to appear
separately from page load. The metric reports once with a fixed graphics quality
label (`src/scene/GameScene.tsx`, `src/telemetry.ts`, `tests/monitoring.spec.ts`).

### 2026-12-27 - 7ada3a4
Web Workers shape snow and trees while Santa downloads. Repeat visits reuse
the geometry. A stalled worker falls back to local construction. Santa now
downloads in 283,389 bytes. We also split Sentry out of the initial bundle
and queue startup errors until it loads. In five cold Chrome visits per build
at 50 Mbps and 35 ms latency on a local server, median time to 90% opacity
with Play solo enabled fell from 1.57 s to 0.86 s
(`src/scene/kit/sculptStore.ts`, `tests/caching.test.ts`, `src/earlyErrors.ts`,
`src/instrument.ts`, `vite.config.ts`).
