import rateLimiter from "@convex-dev/rate-limiter/convex.config";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    FIRECRAWL_API_KEY: v.optional(v.string()),
    VOICE_ENABLED: v.optional(v.string()),
    ASSEMBLYAI_API_KEY: v.optional(v.string()),
    WORKOS_CLIENT_ID: v.optional(v.string()),
    WORKOS_API_KEY: v.optional(v.string()),
  },
});
app.use(rateLimiter);
export default app;
