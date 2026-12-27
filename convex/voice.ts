import { checkPlayerSecret, credentials } from "./players";
import { DAY, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { v, type Infer } from "convex/values";
import { components, internal } from "./_generated/api";
import { action, env, internalMutation } from "./_generated/server";

const limits = new RateLimiter(components.rateLimiter, {
  voicePlayer: { kind: "fixed window", rate: 2, period: MINUTE, start: 0 },
  voiceGlobal: { kind: "fixed window", rate: 5, period: MINUTE, start: 0 },
  voiceDaily: { kind: "fixed window", rate: 300, period: DAY, start: 0 },
});

export const reserve = internalMutation({
  args: credentials,
  returns: v.boolean(),
  handler: async (ctx, { playerKey }) => {
    const player = await checkPlayerSecret(ctx, playerKey);
    const key = player._id;
    // One transaction. Don't create per-player rows after exhausting the budget.
    if (!(await limits.check(ctx, "voiceDaily")).ok ||
        !(await limits.check(ctx, "voiceGlobal")).ok ||
        !(await limits.limit(ctx, "voicePlayer", { key })).ok) return false;
    await limits.limit(ctx, "voiceGlobal", { throws: true });
    await limits.limit(ctx, "voiceDaily", { throws: true });
    return true;
  },
});

const result = v.union(
  v.object({ ok: v.literal(true), token: v.string() }),
  v.object({
    ok: v.literal(false),
    reason: v.union(v.literal("voice unavailable"), v.literal("rate limited")),
  }),
);

export const getToken = action({
  args: credentials,
  returns: result,
  handler: async (ctx, args): Promise<Infer<typeof result>> => {
    const unavailable = { ok: false, reason: "voice unavailable" } as const;
    const key = env.ASSEMBLYAI_API_KEY;
    if (env.VOICE_ENABLED !== "true" || !key) return unavailable;
    try {
      // Count attempts before calling out. A lost response could still mean
      // a minted token, so never refund or retry automatically.
      if (!(await ctx.runMutation(internal.voice.reserve, args))) {
        return { ok: false, reason: "rate limited" };
      }
      const response = await fetch("https://token.assemblyai.com/v1/token", {
        method: "POST",
        headers: { Authorization: key, "Content-Type": "application/json" },
        redirect: "error",
        body: JSON.stringify({
          product: "streaming",
          expires_in_seconds: 15,
          max_session_duration_seconds: 600,
          access: {
            speech_to_speech: { enabled: false },
            sync: { enabled: false },
            dictation: { enabled: false },
            tts: { enabled: false },
            llm_gateway: { enabled: false },
          },
        }),
      });
      if (!response.ok) return unavailable;
      const { token } = await response.json();
      return typeof token === "string" && token ? { ok: true, token } : unavailable;
    } catch {
      return unavailable;
    }
  },
});
