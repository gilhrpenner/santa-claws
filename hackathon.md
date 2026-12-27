# Hackathon log

- **Project:** Santa Claws
- **Event:** Build Break
- **What it does:** A Christmas claw machine where the claw is Santa and players steer him by yelling. In development: the start screen and a 3D placeholder work so far.
- **Live app:** not deployed
- **Repo:** https://github.com/gilhrpenner/santa-claws
- **Frontend:** not deployed
- **Convex deployment:** not deployed
- **Components:** @convex-dev/rate-limiter
- **Partner stack:** convex, sentry
- **Convex features:** queries, realtime queries, registered component
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-27T01:01:56Z
- **Last updated:** 2026-12-27T02:32:20Z

## Partner evidence

- **Convex:** live health query and the rate limiter component (`convex/health.ts`, `convex/convex.config.ts`, `src/App.tsx`)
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
