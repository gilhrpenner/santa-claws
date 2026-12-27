/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as health from "../health.js";
import type * as players from "../players.js";
import type * as prizeIngest from "../prizeIngest.js";
import type * as prizes from "../prizes.js";
import type * as roomInputs from "../roomInputs.js";
import type * as roomValues from "../roomValues.js";
import type * as rooms from "../rooms.js";
import type * as runs from "../runs.js";
import type * as slots from "../slots.js";
import type * as turns from "../turns.js";
import type * as values from "../values.js";
import type * as voice from "../voice.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  health: typeof health;
  players: typeof players;
  prizeIngest: typeof prizeIngest;
  prizes: typeof prizes;
  roomInputs: typeof roomInputs;
  roomValues: typeof roomValues;
  rooms: typeof rooms;
  runs: typeof runs;
  slots: typeof slots;
  turns: typeof turns;
  values: typeof values;
  voice: typeof voice;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
