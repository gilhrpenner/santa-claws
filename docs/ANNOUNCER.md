# Announcer

A recorded voice introduces the first round after the warm-up: “Say left, right, front, back and grab to move your Santa! Good luck! Three! Two! One! Go!” It takes 6 seconds, and Skip ends it. Later rounds, “One more go” and a turn restored after a reload start without it.

- `src/sound/announcer.ts` lists the recordings with the times of their words. `raceCall(t)` picks the call for a moment in a race: the introduction before the start, 15 seconds before the end, and “Three! Two! One! Over!” on the last seconds.
- `src/game/Announcer.tsx` speaks and shows whatever its `read` prop returns. The caller owns the clock, so late arrivals join in the middle.
- The countdown runs on time with sound muted, blocked or missing. Mute silences the voice at once. Reduced motion removes the zoom. With sound off, a screen reader hears “Get ready” without any command word.

## Keeping the voice out of the mic

The introduction names every command, so recognition must be off while it plays. `useVoice` only listens during a turn, and `SoloGame` starts the first turn after the countdown. Rooms must keep `turnId` undefined until the race starts.

The race calls play into open mics. They are quiet, the detector ignores the game's own output, and the recordings contain no command. That is why the voice says “Fifteen seconds!” while the screen shows “15 seconds left!”.

## Recording

The voice is Brayden from [AssemblyAI text to speech](https://www.assemblyai.com/docs/tts/getting-started/quickstart). The files are generated once and served with the game. Players never call the service. To record again, with ffmpeg installed:

```sh
ASSEMBLYAI_API_KEY="$(npx convex env get ASSEMBLYAI_API_KEY)" node scripts/announcer.mjs
```

Copy the printed word times into `src/sound/announcer.ts`. A human recording works too: save it as an MP3 in `src/sound/clips/` and set its beats.
