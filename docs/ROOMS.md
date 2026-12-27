# Scream-Off

Run `npm ci`, then `npm run dev:convex -- --run slots:seedSamples` and `npm run dev` in separate terminals. On a shared machine, add free `--local-cloud-port` and `--local-site-port` values to the Convex command. Open Scream-Off, create a room and share the link or five-character code. Use separate browser profiles to play more than one seat on a computer. Tabs within one profile share a player.

Ready up in the lobby. The host starts once at least two people are present and all are ready. Two players pilot twice each. Three or four players pilot once each. Each turn has a countdown and 15 seconds to grab. Hold a direction and release to push, or yell a direction. Only the pilot can grab, including with Space. Yelling works best apart and with headphones. See [voice setup](VOICE.md) for the optional recognizer.

Catches pay the pilot the price of the toy. On a miss or slip, the greatest total force applied by a saboteur in the last five seconds earns half the midpoint of the nearest band ($12.50, $137.50 or $750). Tied shoves split that award down to whole cents. Nobody earns a shove award without pushing. The highest total haul wins, including shared wins for ties.

## How rooms work

- Convex stores up to four seats with a stable colour per seat. A turn freezes the player order with the pilot first. The server derives the role from the existing anonymous player secret. Turn inputs have independent per-player sequence indexes and separate rate limits for holds and words. A valid end bypasses both limits and the one-second age check.
- Rooms stock a separate machine from the same approved or sample catalogue as solo. Settlement replays the sorted log in the grab or timeout mutation, checks the slot generation, rolls once and schedules any refill. During the flight, the public snapshot includes the outcome and landing tick. The toy and score stay private until the scheduled unwrap. Room catches never appear in the solo feed or rankings.
- All eight two-second buckets subscribe at turn start. Each client displays the server clock 150 ms behind, predicting only its own level, charge, breath and shove feedback. Late inputs replay from half-second checkpoints. Corrections ease into the displayed pose. Reload rejoins by code and restores the log before enabling input. The mic stays off after reload.
- Heartbeats run every ten seconds. After 25 seconds away, a host hands off and future pilot slots are skipped. A turn already in progress always finishes on its own timer. Leaving explicitly gives up the seat. The last departure closes the room. A periodic check also closes abandoned rooms after two minutes or idle lobbies and scoreboards after ten minutes. Old logs are reclaimed in batches.

## Local checks

- `npm test` covers the server, ownership, rates, scoring, replay, late inputs and cleanup.
- `npm run test:e2e:convex` starts Vite against the running local anonymous backend. It plays a keyboard match in three independent Chromium contexts, including a portrait viewport and a reload. A separate synthetic controller checks pilot-only voice follow-ups and rejected words. No microphone or paid token is needed.
- `npm run bots -- ABCDE 3` fills an existing lobby with three ready bots. Use one or two for a smaller match. The script and benchmark are outside the app bundle and refuse non-local or non-anonymous deployments.
- `npm run bots` runs three independent four-player matches concurrently. `npm run bots -- --measure` runs them in sequence on a dedicated idle backend so Convex log totals can be attributed to each lag range. This takes about 4½ minutes. No raw logs are saved.

Each range adds round-trip latency split between sending an input and receiving bucket updates. Each match includes three explicit grabs and one timeout. Each client compares the exact replayed landing, grip, position, result, awards and resulting scores using the server-revealed roll and toy. The four full results must also match one another. Latency is the later of another client's receipt and the scheduled display tick, measured from sending a word. The benchmark samples the displayed trolley at 60 Hz and separately counts same-tick corrections before smoothing. Half the narrowest slot spacing is 0.85 world units.

The client counts input mutations, heartbeats and live query deliveries. Payload KiB measures their JSON, including input arguments and responses, excluding transport overhead and setup. In measured mode, function counts come from local Convex completion events for rooms, room inputs and slot refills, including scheduled work and unchanged queries. Database KiB sums logged read and write bytes. These are local observations, not cloud billing figures.

## Local measurements

A Dec 26 run against local anonymous Convex used four clients and four turns per range. Each row includes three pilot grabs and one timer drop. No inputs were rejected in these matches. The server tests separately exercise rejection reasons.

| Added round trip | Full matches by turn | Visibility p50 / p90 | Jumps / frames | Functions / turn | Client KiB / turn | Database KiB / turn |
| --- | --- | --- | --- | --- | --- | --- |
| 0 ms | 4/4 | 162 / 169 ms | 0 / 18,704 | 818 | 168 | 3,950 |
| 50–150 ms | 4/4 | 211 / 230 ms | 0 / 19,311 | 818 | 168 | 3,944 |
| 150–400 ms | 4/4 | 311 / 357 ms | 0 / 19,282 | 812 | 166 | 3,893 |

## Deployment

Deploy the Convex schema and functions with the matching frontend. Set the app's Convex URL and [publish the approved pile](SOLO.md) before opening rooms. Existing voice settings are sufficient. No room-specific keys, components, bot endpoints or data migration are required. Real microphones, phone networks and cloud latency still need a live check.
