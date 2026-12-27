# Monitoring

The browser sends errors, startup timing and six metrics to Sentry. Without `VITE_SENTRY_DSN` nothing is measured or sent.

| Metric | Type | Labels | Limit per page load |
| --- | --- | --- | --- |
| `voice.recognition_latency` | distribution, ms | `mode` | 50 |
| `voice.microphone` | counter | `mode`, `result`, `stage` | 20 |
| `game.grab` | counter | `mode`, `round`, `result` | 60 |
| `render.scene_ready` | distribution, ms | `renderer` | 1 |
| `render.frame_time_p95` | distribution, ms | `mode`, `renderer` | 10 |
| `render.frame_rate` | distribution, frames per second | `mode`, `renderer` | 10 |

- **Scene ready** measures navigation to the frame after the 3D cabinet starts fading in, separately from the page load trace. Only visible 3D views report it, with `high` or `low` quality. Values cap at 120 seconds.
- `mode` is `solo` or `room`. Metrics also carry the release and environment.
- **Recognition latency** runs from the start of a yell to its first recognised command, so it includes speaking time. Yells that never become a command are not in it. Warm-up words and the drills are not measured.
- **Microphone** `result` is `ready` once per attempt, or `denied` (permission), `refused` (no token, or the service said no), `failed` or `timeout` (no answer to the prompt in 30 s). `stage` is `asking`, `connecting`, `live` or `reconnecting`. A hidden tab or an idle disconnect is not a failure.
- **Grab** `result` is `caught`, `slipped`, `miss` or `snatched`. A `jackpot` round is `caught` or `lost`. Practice on the sample machine counts as solo. Each racer reports their own settled attempts. A lost contest records `snatched`.
- **Frames** are sampled for ten seconds, about once a minute, while a game is on screen. `renderer` is `high` or `low` for the 3D machine and `flat` for the 2D one, also after a 3D failure. The 3D view lowers its resolution on slow devices, so a good frame rate can hide a softer picture.

## Privacy and cost

`src/telemetry.ts` holds the only list of names, labels and limits. `beforeSendMetric` builds each metric again from that list, so user, scope and unknown fields cannot pass. Add a label there only if its values are a fixed set. Never add words, codes, IDs or prices.

The SDK requires a trace ID. Each metric gets its own random one, so no stored ID links it to other metrics, to an error or to a player.

A page load sends at most 151 metrics. Every page load is measured, so the total grows with traffic. If that gets expensive, sample whole page loads. Sampling single events would skew the rates.

## Dashboard

These use the metric names above. They have not been built in Sentry yet.

| Panel | What to show | Look closer when |
| --- | --- | --- |
| Recognition speed | p50 and p95 of `voice.recognition_latency` by `mode` | p95 rises after a release |
| Mic start failures | `voice.microphone` with `stage` `asking` or `connecting`, divided by those plus `result` `ready` | `refused` or `failed` grows. `denied` is the player's choice |
| Mic lost in play | `voice.microphone` with `stage` `live` or `reconnecting` and `result` not `ready`, divided by `result` `ready` | it rises at all |
| Grab success | `game.grab` with `result` `caught` divided by all, by `mode`, for `round` `regular`. Leave out `snatched` | it moves after a balance change |
| Jackpot success | the same for `round` `jackpot` | it moves after a balance change |
| Smoothness | p75 of `render.frame_time_p95` and p25 of `render.frame_rate`, by `renderer` | frame time passes 33 ms |

Filter by environment `production`, and compare releases. Start alerts with a minimum number of events, since a few players can swing a rate.

## Checks

`tests/sentry-metrics.test.ts` and `tests/monitoring.spec.ts` read the envelopes the SDK really emits, and fail on any extra field. `tests/monitoring.convex.e2e.ts` does the same for a room and needs the local backend.

For a release build using the signed-in Sentry CLI, set `SENTRY_ORG` and
`SENTRY_PROJECT`, then run
`SENTRY_CLI_PATH="$(command -v sentry)" SENTRY_UPLOAD_SOURCEMAPS=1 SENTRY_RELEASE="santa-claws-$(date -u +%Y%m%d%H%M%S)" npm run build`.
The release must identify this bundle. Deploy that same dist directory. Only
the CLI receives the staged maps. Check the artifact bundle has one JavaScript
file and one source map per chunk, and that no maps are in the public build.
