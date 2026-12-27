# Claw Rush

Create a private room, then share the link or five-character code with one to
three friends. Use separate browser profiles for separate players on the same
computer. Tabs in one profile share a player.

Allow microphone access when you ready up in the lobby. The host starts once two to four people are present and all are ready. After a six second introduction everyone plays at once for 30 seconds, each with their own Santa over the same pile. Say left, right, front or back to steer and grab to dive, as often as you like. A dive takes two seconds. See [voice setup](VOICE.md) for the required AssemblyAI settings.

A ball goes to the first grab that reaches the server. Anyone else who went for it sees it slip away. The stand refills after three seconds. Nobody sees what is inside a ball until the end, when all cards are revealed. Most balls wins, the total price breaks ties, and exact ties share the win. Nobody wins without a ball.

## How rooms work

- Convex stores up to four seats with a stable colour per seat, and one race document per match. The server derives the player from the existing anonymous player secret.
- The server picks a filling for each match, so every player sees the same balls in the same places. Rooms stock a separate machine from the same catalogue as solo. Room catches never appear in the solo feed or rankings.
- `shared/race.ts` holds the rules. A race is a chain of attempts per player. The browser simulates its own Santa without delay and sends that attempt's inputs with each grab. `races.grab` replays them, judges the landing against the live pile and awards the ball in the same transaction. The browser never states a result. After a catch he restarts at the chute, otherwise where he dived.
- A grab must reach the server before the buzzer, within 1.5 seconds of its own tick and at most 250 ms ahead of the server clock. The flight may finish after the buzzer. As in solo, a modified browser could still send inputs nobody yelled.
- During the race the public snapshot has the balls each player has collected, but no names or prices. A scheduled job publishes them 2.15 seconds after the buzzer.
- Reload rejoins by code and restores the clock, the collected balls and the start of the current attempt.
- Heartbeats run every ten seconds. After 25 seconds away, a host hands off. Leaving gives up the seat but keeps the balls. The last departure closes the room. A periodic check also closes abandoned rooms after two minutes or idle lobbies and scoreboards after ten minutes.

## Local checks

Run `npm ci`, then `npm run dev:convex -- --run slots:seedSamples` and
`npm run dev` in separate terminals. Use the anonymous local backend for tests.

- `npm test` checks the game rules and backend.
- `npm run test:e2e:convex` runs muted browser tests against the local backend.
- [Four cloud browsers](ANCHOR.md) describes the separate live microphone test.

## Local bots

Run `npm run bots -- ABCDE 3` with your local room code to add up to three
ready players. Use `npm run bots` for independent races with two, three and four
players. The bots replay inputs and compare standings under simulated round-trip
delays of 0, 50–150 and 150–400 ms. Use `npm run bots -- --measure` on an idle
local backend for sequential four-player measurements.

## Timing

Convex sets the start six seconds ahead to make room for the spoken countdown.
Each browser simulates movement locally and submits the attempt's inputs with
the grab. Convex replays the inputs against the current pile and awards a ball
in one transaction. The next attempt opens two seconds after the grab.
The reveal starts 2.15 seconds after time runs out so the last flight can land.
