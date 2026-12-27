import type { AuthConfig } from "convex/server";
import { env } from "./_generated/server";

// Reading an unset variable aborts the whole push, even when it is declared optional.
// Only a caught read works: `in` and Object.entries never see it, even when it is set.
let clientId: string | undefined;
try {
  clientId = env.WORKOS_CLIENT_ID;
} catch {
  /* Sign-in is optional. Without it nobody can save a Top Haul. */
}

export default {
  providers: clientId
    ? [
        {
          type: "customJwt",
          // WorkOS sends no `aud`. The issuer names our client instead.
          issuer: "https://api.workos.com/user_management/" + clientId,
          jwks: "https://api.workos.com/sso/jwks/" + clientId,
          algorithm: "RS256",
        },
      ]
    : [],
} satisfies AuthConfig;
