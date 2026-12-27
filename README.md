# Santa Claws

**You’re the joystick. Santa’s the claw.** Say “left” softly to line up a grab, or shout it and watch Santa swing past the prize.

[Play Santa Claws](https://santa-claws.gilpenner.workers.dev/) · [45-second trailer](https://santa-claws.gilpenner.workers.dev/video/trailer.mp4) · [20-second tutorial](https://santa-claws.gilpenner.workers.dev/video/how-to-play.mp4) · [Build Break log](hackathon.md)

## Try it

1. Choose **Play solo**, allow your microphone and say the five words on screen. You can play as a guest.
2. Say **left**, **right**, **front** or **back**. Front brings Santa toward the glass. Try a quiet command followed by a louder one. Drag to see the pile from the side.
3. Say **grab**, press **Space** or tap **Grab**. The swing carries into the dive. A ball can slip on the way up.
4. Keep the product’s price as points or risk it for a shot at the jackpot. Candy canes are play tokens. No money changes hands and no products are shipped.

For **Claw Rush**, share a room link with up to three friends. Everyone sees their own Santa over the same pile. If two players reach the same ball, Convex awards it once and the other player sees it slip. After 30 seconds, the capsules open together. Most balls wins, with total value breaking ties.

A microphone is required to play. The game streams speech to AssemblyAI for recognition and doesn't save recordings. You can watch either video without granting access. The [flat view](https://santa-claws.gilpenner.workers.dev/?view=flat) works without WebGL.

## How it works

| Integration | Where to look |
| --- | --- |
| Convex | [Race settlement](convex/races.ts) replays attempts against the shared pile. [Solo turns](convex/turns.ts) settle scores and update the [global jackpot and daily challenges](convex/jackpot.ts). |
| WorkOS | Optional [GitHub sign-in](src/game/account.ts) lets players publish a Top Haul. [Convex checks the identity](convex/runs.ts) before saving it. |
| Firecrawl | An [optional scheduled job](convex/prizeIngest.ts) refreshes store prices and discovers new products. Players draw from cached stock. |
| AssemblyAI | [Streaming recognition](src/voice/assembly.ts) supplies the words. Local microphone levels determine force. [Recorded countdowns](docs/ANNOUNCER.md) play without a synthesis call during a race. |
| Sentry | [Monitoring](docs/MONITORING.md) covers mic failures, recognition delay, frame times and grab outcomes. [Event filters](src/instrument.ts) exclude speech and player details. |
| Anchor Browser | [Four-browser testing](docs/ANCHOR.md) checks concurrent commands and matching results using synthetic mic streams. This is test tooling. |

The [swing](shared/swing.ts) and [grip calculation](shared/grab.ts) run in shared TypeScript. The [3D scene](src/scene/GameScene.tsx) uses Three.js and [cannon-es for falling capsules](src/scene/rain.ts). The trailer intercuts captured gameplay with AI-generated player reactions.

## Run locally

Use Node 26 and npm. Run `npm ci`, then start each command in a separate terminal.

```sh
npm run dev:convex -- --run slots:seedSamples
```

```sh
npm run dev
```

Open the localhost URL printed by Vite. For live speech, set `VOICE_ENABLED=true` and `ASSEMBLYAI_API_KEY` on your local Convex deployment. Keep the key server-side. See [voice setup](docs/VOICE.md), [solo and prize configuration](docs/SOLO.md) and [room rules](docs/ROOMS.md).

## Check the build

Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. Install browsers with `npx playwright install`, then run `npm run test:e2e`. For the separate backend suite, keep the anonymous sample deployment running and run `npm run test:e2e:convex`. These suites use simulated voice input.
