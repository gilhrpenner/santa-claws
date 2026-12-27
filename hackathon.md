# Hackathon log

- **Project:** Santa Claws
- **Event:** Build Break
- **What it does:** A Christmas claw machine where the claw is Santa. Steer him in four directions by keys, touch or yelling, solo on a shared pile or in Scream-Off rooms where friends shove him off target. In development, live with sample prizes.
- **Live app:** https://santa-claws.gilpenner.workers.dev
- **Repo:** https://github.com/gilhrpenner/santa-claws
- **Frontend:** Cloudflare Workers static assets
- **Convex deployment:** https://tame-hornet-614.convex.cloud
- **Components:** @convex-dev/rate-limiter
- **Partner stack:** convex, sentry, assemblyai
- **Convex features:** queries, realtime queries, mutations, internal functions, actions, scheduled functions, indexes, registered component
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-27T01:01:56Z
- **Last updated:** 2026-12-27T04:24:09Z

## Partner evidence

- **Convex:** shared pile, runs, scores, live rooms and rate limits (`convex/turns.ts`, `convex/slots.ts`, `convex/rooms.ts`, `convex/roomInputs.ts`)
- **AssemblyAI:** live recognition of five yelled commands over streaming, with short-lived tokens minted on the server (`src/voice/assembly.ts`, `src/voice/matcher.ts`, `convex/voice.ts`)
- **Sentry:** browser error capture with personal data stripped, plus source maps (`src/instrument.ts`, `src/main.tsx`, `vite.config.ts`)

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
