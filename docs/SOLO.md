# Shared solo play

Run `npm ci`, then `npm run dev:convex -- --run slots:seedSamples` in one terminal and `npm run dev` in another. The first command starts the anonymous backend, writes the local Vite URL and seeds the development pile. Repeating it leaves an existing sample pile in place. Use separate free ports on a shared machine, for example `--local-cloud-port 3364 --local-site-port 3365` after the Convex flags.

When there is no published pile or the connection stalls at startup, **Practice machine** uses the local toy catalogue. Its scores stay in memory. A lost connection during a shared game offers retry or a separate practice run.

- `npm test` exercises server replay, ownership, deadlines, refunds, catalogue review and fake Firecrawl responses.
- `npm run test:e2e` runs offline keyboard, touch and synthetic voice checks.
- `npm run test:e2e:convex` needs the running anonymous sample backend above. Let Playwright start Vite itself. It uses port 4396 by default, overridable with `PLAYWRIGHT_PORT`. The two browser suites each own a Vite process, so run them in turn.
- `?view=flat` skips WebGL. Preview the lazy scene with `?view=3d`. Set `DEFAULT_3D` in `src/game/SceneLoader.ts` to true when the real scene lands.

## Prize review

Only internal actions use Firecrawl. Set `FIRECRAWL_API_KEY` in the Convex environment to enable them. Calling these actions can cost credits. The game and tests need no paid service. The actions follow the v2 [search](https://docs.firecrawl.dev/api-reference/endpoint/search) and [scrape](https://docs.firecrawl.dev/api-reference/endpoint/scrape) APIs.

1. Run `prizeIngest:pages` with `{ "urls": [...] }` for up to 12 product pages, or `prizeIngest:search` with `{ "phrase": "..." }` for up to five search results. New USD products enter review as pending. Duplicate URLs return the existing ID and preserve edits.
2. Run `prizes:list` with `{ "status": "pending", "paginationOpts": { "numItems": 20, "cursor": null } }`. Verify the source, price, suggested shape and hex colour. The checked date is Unix time in milliseconds.
3. Use `prizes:edit` with the ID and changed fields. Use `prizes:approve` or `prizes:reject` with `{ "id": "..." }`. Reject an approved item before editing it. Approval is limited to 64 products per tier to bound the cost of choosing a random toy.
4. Run `slots:publish` with `{}` to stock the whole public machine from approved products. Each ordinary tier needs stock. Tier 4 is optional. Publishing replaces all generations together. Samples have their own review state and separate runs, feed and rankings. Rerun publish after withdrawing products to refresh the stands.

## Backend boundaries

The browser generates a random 32-byte secret in local storage. The server looks up its SHA-256 hash. Use `checkPlayerSecret` for every player operation. Never pass the secret to the scene, diagnostics or scheduled jobs. Blocked storage limits identity to the current page.

A new turn costs one cane. Calling `turns:startTurn` again returns the current phase, seed, elapsed milliseconds, opened prizes, haul and remaining canes. Reload uses keys and restores the current tab's timed commands from session storage. Losing that log leaves the run intact but loses the local steering history. The server accepts up to 400 commands and 500 ms of clock skew. It allows two seconds for the final log to arrive after the simulation ends. Abandoned aims miss and unfinished risks pay nothing. Unanswered choices bank the catch after two minutes.

A client sends two mutations for a miss, slip or snatch, three for a keep and four for a risk. Each phase schedules one guarded timeout. A catch also schedules a refill. Player registration and the live pile subscription happen once on load. The board subscribes while open and ranks finished runs by UTC completion day and all time. Activity counts players who joined or started a turn in the past two minutes.

## Adding rooms

Use a room ID string for `machine` and leave `turns.runId` unset. Solo ownership and timers require a run. Keep the pilot, seed, status, start, end and captured generations on each turn. Reuse `stock`, `pile` and `take` from `convex/slots.ts`. Taking advances the generation immediately, including while the stand is empty. A refill keeps that generation. Expose only occupancy to room members.

`shared/machine.ts` adapts the layout to a list of tiers and declares the allowed command strings. Update these two exports with the new contract and rerun the seed or publish step. The validator in `convex/values.ts` derives its permitted words from this list. The server uses the simulation for all targeting and grip calculations.
