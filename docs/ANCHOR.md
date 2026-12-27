# Four cloud browsers

`node scripts/anchor-rooms.ts` plays one live four-player Claw Rush race on the production site, with each player in a separate [Anchor](https://docs.anchorbrowser.io/quickstart/create-session.md) cloud browser. Anchor is for testing only. The app does not use it.

It needs macOS `say`, `ffmpeg` and Node 26. The key comes from `ANCHORBROWSER_API_KEY`, or straight from the production Convex deployment through the CLI into memory. Use the bare deployment name: with a `prod:` prefix, this CLI read the local deployment instead.

## What is real

| Simulated | Real |
| --- | --- |
| The capture device. `getUserMedia` returns a generated stream, because the cloud browsers have no audio input. | The app's audio worklet, loudness gate and matcher |
| The speech. Four stock system voices say the five commands. | The voice token, AssemblyAI recognition, Convex and all four clients |

So this does not test microphone permission, real microphones, background noise, phones or human yelling. Each browser hears only its own player, so yelling at once tests simultaneous commands, not voices leaking between mics. Game sound is muted, so echo and the game-sound filter are not tested either.

## What it checks

- The recogniser ticks off all five warm-up words for every player.
- The browsers try to grab simultaneously and then steer in different directions. Quiet and loud commands exercise the mic. The script counts visible heat levels without saving words.
- Every player must trigger at least two plunges by voice. The script never presses Grab or Space.
- All four browsers must see the shared collection grow, with no price data in the live standings.
- The final per-seat ball counts and tiebreak values must agree across all browsers. An empty race or a page error fails the check.

`tests/anchor.test.ts` covers the helpers offline and runs with `npm test`.

## Limits and privacy

- Video recording and console/network tracing are off, and no profile is saved. Anchor still keeps session metadata. Only its Enterprise [zero retention mode](https://docs.anchorbrowser.io/security/zdr-mode.md) promises more.
- Sessions end in `finally` and on Ctrl-C, by ID. Otherwise they expire after 8 minutes or 0.25 credits each.
- Output has counts and times only. It leaves out keys, URLs, room codes, names and recognised text. Speech files are deleted before the browsers open.
- Game sound is muted and Sentry is blocked in the test browsers.
- A run uses four of the five voice tokens shared by all players each minute, so do not run it while people are joining. If mic setup fails, it retries once after a minute.

## Claw Rush production check

On December 27, 2026, four Anchor browsers joined the same room on Cloudflare
build `b4a6b983`. All 20 tutorial commands registered on the first try. Each
player made six voice grabs, and every browser displayed both quiet and loud
command feedback. The players caught four balls in total. All screens agreed
on counts, values, ranks and winners. No price appeared in the live standings
and no page errors occurred.

The run took 85 seconds and used 0.068 reported credits. All four sessions
closed. These results describe one scripted race with synthetic speech.
