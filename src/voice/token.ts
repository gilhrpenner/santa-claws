import type { ConvexReactClient } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { GetToken } from "./assembly";

export function voiceToken(client: ConvexReactClient | undefined, playerKey: string, ready?: Promise<string>): GetToken {
  return async () => {
    await ready;
    return client
      ? client.action(api.voice.getToken, { playerKey })
      : { ok: false, reason: "voice unavailable" };
  };
}
