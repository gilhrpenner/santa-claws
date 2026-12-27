import type { ConvexReactClient } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { GetToken } from "./assembly";

export function voiceToken(client: ConvexReactClient | undefined, playerKey: string): GetToken {
  return async () => client
    ? client.action(api.voice.getToken, { playerKey })
    : { ok: false, reason: "voice unavailable" };
}
