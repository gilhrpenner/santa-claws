# Voice controls

Open `?demo=voice` over HTTPS or on localhost. **Local meter** needs only microphone permission. It runs calibration and yell detection without a token or recognition. To keep a WAV, check **Keep local clips** before starting the mic. It holds up to two minutes of raw test turns in memory, including pauses. Download before restarting the mic or leaving. Unchecking clears the buffer. Keep WAVs and labels in the ignored `voice-clips/` directory.

**Connect AssemblyAI** requests a token after mic permission. In the demo, this mode streams mic audio to AssemblyAI during test turns, including up to three preceding 50 ms frames per yell. Setup and other gaps send silence. The monitor shows accepted commands and elapsed time from the first hold. The queue includes the open segment receiving partials. A discarded segment waits for its final.

## Game integration

- Create one controller per player with `createVoiceController(handlers, voiceToken(client, playerKey, ready))`. The factory and Convex token adapter live in `src/voice/index.ts` and `src/voice/token.ts`.
- Call `start()` from a tap. Wait for the `calibrating` status. The demo then awaits each `calibrate(step)` in order, room, whisper, talk, scream. Each step samples 1.2 s.
- Pass `{ turnId, followUpGrab: true }` to `beginTurn` when the player can steer and grab. Pass events on in order. The player says “front”. The event, the simulation and the server call it `forward`. If the server rejects a word, call the returned controller's additional `rejectWord(yell, word)` method. It retries once while that yell is active.
- Before play, the game asks for the four directions and Grab between `warmUp()` and `endWarmUp()`. These yells go to AssemblyAI like those of a turn. Skipping is possible.
- `onHeard` delivers the recognised words of a yell for the overlay. They live in memory for about two seconds. Never store, send or log them.
- The game’s own sound reaches the mic. `spill` tells the yell detector how loud the game is playing at that moment, so its effects do not count as yells.
- Call `endTurn()` at every turn boundary. On `denied`, `refused` or `failed`, show the microphone prompt with a retry option. Steering requires live recognition. Hiding the page ends listening for that turn. Call `stop()` when leaving.

## Token gate

The Convex deployment needs both `VOICE_ENABLED=true` and `ASSEMBLYAI_API_KEY`. Never put that key in Vite. The game, yell drills and voice demo share an anonymous player. The token adapter waits for registration. The reservation mutation checks the secret and uses the server player ID for the rate limit. See [solo setup](SOLO.md).

Fixed windows allow two attempts per player and five globally per minute, and 300 globally per UTC day. The existing rate limiter stores the daily count. Upstream failures consume attempts. A 15-second token can be reused during its lifetime, so these limits cannot guarantee a spend ceiling.

## Offline replay

Run from the repo root with a mono or stereo PCM16 WAV. The default comparison uses 500, 700 and 1,200 ms. The live default of 700 ms is provisional.

```sh
node scripts/voice-replay.mjs voice-clips/test.wav
node scripts/voice-replay.mjs voice-clips/test.wav --levels=-65,-48,-30,-12 --labels voice-clips/labels.json --delay 200 --endpoints 500,700,1200
```

The four levels are room, whisper, talk and scream in dBFS. Add `--saboteur` to mute after the first endpoint. Optional labels are a chronological JSON array such as `[{"at":200,"word":"left"},{"at":900,"word":"front"}]` with milliseconds from the start of the clip. Each endpoint returns one scripted final after the chosen delay. Without labels all finals are empty. Output contains only timing and counts.

Use real players to choose the endpoint, noise suppression, context and keyterm settings. The offline tool cannot measure recognition, network latency or false grabs. The Stage 0 thresholds are in the implementation plan.
