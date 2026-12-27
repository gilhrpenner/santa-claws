# Shared solo play

Run `npm ci`, then `npm run dev:convex -- --run slots:seedSamples` in one terminal and `npm run dev` in another. The first command starts the anonymous backend, writes the local Vite URL and seeds the development pile. Repeating it leaves an existing sample pile in place. Use separate free ports on a shared machine, for example `--local-cloud-port 3364 --local-site-port 3365` after the Convex flags.

Allow microphone access to start. The [voice setup](VOICE.md) is required for both shared and practice play. A short warm-up asks for the four directions and grab. Then the announcer counts in the first round, and play starts. The turn and the mic both wait until the countdown is over. [Announcer](ANNOUNCER.md) has the details. Say left, right, front or back to steer. Santa swings, bounces off the glass and the ends of the rail, and settles on his own. Say grab, press Space or tap Grab to drop him. The words of each yell show for a moment, with anything that isn’t a command in grey and struck through.

When there is no published pile or the connection stalls at startup, **Practice machine** uses the local toy catalogue. Its scores stay in memory. A lost connection during a shared game offers retry or a separate practice run.

- `npm test` exercises server replay, ownership, deadlines, refunds, catalogue review and fake Firecrawl responses.
- `npm run test:e2e` checks mic permission, synthetic voice commands, Space and tap grabs, and disabled keyboard steering.
- `npm run test:e2e:convex` needs the running anonymous sample backend above. Let Playwright start Vite itself. It uses port 4396 by default, overridable with `PLAYWRIGHT_PORT`. The two browser suites each own a Vite process, so run them in turn.
- `npm test` also checks that every filling can be played, that the rain lands on it exactly, and the swing, bounces and balance across random fillings.
- `?view=flat` skips WebGL. The default 3D view falls back to the flat machine if WebGL or Santa’s model is unavailable.

## Prize review

Only internal actions use Firecrawl. Set `FIRECRAWL_API_KEY` in the Convex environment to enable them. Calling these actions can cost credits. The automated tests use synthetic voice input and require no paid service. The actions follow the v2 [search](https://docs.firecrawl.dev/api-reference/endpoint/search) and [scrape](https://docs.firecrawl.dev/api-reference/endpoint/scrape) APIs.

1. Run `prizeIngest:pages` with `{ "urls": [...] }` for up to 12 product pages, or `prizeIngest:search` with `{ "phrase": "..." }` for up to five search results. New USD products enter review as pending. Duplicate URLs return the existing ID and preserve edits.
2. Run `prizes:list` with `{ "status": "pending", "paginationOpts": { "numItems": 20, "cursor": null } }`. Verify the source, price, suggested shape and hex colour. The checked date is Unix time in milliseconds.
3. Use `prizes:edit` with the ID and changed fields. Use `prizes:approve` or `prizes:reject` with `{ "id": "..." }`. Reject an approved item before editing it. Approval is limited to 64 products per tier to bound the cost of choosing a random toy.
4. Run `slots:publish` with `{}` to stock the whole public machine from approved products. Each ordinary tier needs stock. Tier 4 is optional. The first publish replaces the samples and all generations together, so turns in flight are refunded. Later ones only redraw the hidden contents. Samples have their own review state and separate runs, feed and rankings. Rejecting an approved product swaps it out of the capsules holding it, unless it is the last of its tier.

### Hourly refresh

`convex/crons.ts` runs `prizeIngest:hourly`. It stays idle until `FIRECRAWL_API_KEY` is set and you run `prizes:configure` with `{ "enabled": true }`. Run it with `{ "enabled": false }` to stop. Players never trigger a search.

- **Prices:** one approved product is rechecked each hour using the store’s JSON-LD offers, those waiting longest first, and none more than once in 20 hours. A new price must be in US dollars, on the same site, for a product with a similar name and between half and twice the old price. Otherwise the old price stays. After three failed checks in a row the product is retired, but a tier never drops below three. A shop that times out or blocks the request (`blocked` in the result) does not count as a failed check. To restore a retired product, run `prizes:edit` with only its ID, then `prizes:approve`.
- **Discovery:** once per UTC day while a tier has fewer than 24 products, one search and one page read look for another. The page must be a product at a shop in `stores` (`convex/prizes.ts`), cost $5 to $25,000, pass the safety checks and be new. Finds go live without review. Add `"autoApprove": false` to send them to `pending`.
- **Cost:** a budget of 31 credits per UTC day (one per hourly basic scrape, two for a daily search and five for a new product page with JSON extraction), counted before the requests are made. If Firecrawl fails, the run stops until the next hour and the stock is unchanged.
- **Check on it:** `prizes:refreshStatus` shows the switch, today's credits, the last result and the approved stock in tiers 1 to 4. Run `prizeIngest:hourly` with `{}` for an extra run. It returns `null` if it is switched off, already running, over budget or has nothing to do.

A new solo game or room match deals fresh contents from the approved stock. Tiers, stands and generations stay the same, so a turn already under way keeps its claim.

## Backend boundaries

The browser generates a random 32-byte secret in local storage. The server looks up its SHA-256 hash. Use `checkPlayerSecret` for every player operation. Never pass the secret to the scene, diagnostics or scheduled jobs. Blocked storage limits identity to the current page.

A new turn costs one cane. Calling `turns:startTurn` again returns the current phase, seed, elapsed milliseconds, opened prizes, haul and remaining canes. Reload uses keys and restores the current tab's timed commands from session storage. Losing that log leaves the run intact but loses the local steering history. The server accepts up to 400 commands and 500 ms of clock skew. It allows two seconds for the final log to arrive after the simulation ends. Abandoned aims miss and unfinished risks pay nothing. Unanswered choices bank the catch after two minutes.

A client sends two mutations for a miss, slip or snatch, three for a keep and four for a risk. Each phase schedules one guarded timeout. A catch also schedules a refill. Player registration and the live pile subscription happen once on load. The board subscribes while open and ranks finished runs by UTC completion day and all time. Activity counts players who joined or started a turn in the past two minutes.

## Global jackpot and daily challenges

Everything here is virtual score. `shared/jackpot.ts` holds the rules and amounts, `convex/jackpot.ts` applies them.

- **The pot** starts at $100 and is shared by everybody. A card lost on a jackpot try adds its price, and each finished daily challenge adds $100. It stops growing at $10,000, which limits what throwaway players can stuff into it.
- **Winning it** takes a jackpot try that lands a card worth $500 or more. There is no extra roll. The winner gets the whole pot as of that moment, and a new one starts at $100.
- **The payout** goes to the player's jackpot bonus, a separate running total. It never enters the haul or Top Hauls.
- **Rare wins** lists the last eight cards worth $500 or more that made it into a haul, with any pot they won. It shows the generated nickname, never an account name.
- **Challenges** are three a day, the same for everybody, picked from the UTC date. Kept cards and won tries count.

Guests can do all of this. Samples and real products have separate pots, histories, bonuses and progress. The practice machine has none.

`finish` in `convex/turns.ts` is the only way a solo turn ends. It settles the run and updates the jackpot in one mutation. `settle` rejects a turn that is already done, so a retry, a double tap or a late timer cannot pay twice. If two players win at once, one gets the pot and the other gets the new one.

## Filling the machine

Each page load and each new run picks a filling, a seed that `shared/pile.ts` turns into one settled heap. The seed is stored with each turn, so the browser, the server and a reload compute the same positions. The turn seed also picks where Santa starts: between the centre ball and one of its four neighbours, up to 0.36 off the middle of that gap on each axis. About one in ten of those starts catches something without steering. A turn without a filling uses the original heap and starts above the centre. `src/scene/rain.ts` animates the balls falling into exactly those positions. It changes nothing about the game, and reduced motion shows the settled heap at once. If a turn starts during the rain, the rain hurries up.

Changing the heap, `shared/swing.ts` or `shared/grab.ts` changes how recorded turns replay. Finish open turns before deploying such a change, and deploy the frontend with it.

## Multiplayer

[Claw Rush](ROOMS.md) uses a separate shared pile for each private race. Its
attempts do not consume solo candy canes or change a solo run.

## Optional Top Hauls

Guests can complete runs and collect jackpot bonuses. Only runs that the player
explicitly publishes after GitHub sign-in enter the public leaderboard. The
default is the game nickname. Players can opt into showing their GitHub first
name. The board shows only the chosen name and the score.

Set the public `VITE_WORKOS_CLIENT_ID` at build time. Set `WORKOS_CLIENT_ID`
and `WORKOS_API_KEY` from the same WorkOS environment in Convex before pushing
functions. In WorkOS, enable GitHub, allow the exact app origin for CORS and
register that origin plus `/callback` for redirects. Serve the app shell on
that route. Use separate credentials for a local development environment.

The browser uses AuthKit with PKCE. It tries GitHub directly, then offers the
hosted WorkOS flow if the first attempt is interrupted. The server checks the
linked identity and run ownership. To test without accounts, run the anonymous
Convex suite. Its sign-in responses are fixtures.
