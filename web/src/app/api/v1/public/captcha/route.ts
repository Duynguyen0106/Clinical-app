import { withPublic } from "@/server/api";
import { jsonOk } from "@/server/http";
import {
  turnstileSecretConfigured,
  turnstileSiteKey,
} from "@/server/turnstile";

/**
 * Public Turnstile config. NEXT_PUBLIC_* is build-time for the browser bundle;
 * Worker secrets are runtime-only. Clients must load the site key from here so
 * booking works when TURNSTILE_SECRET_KEY is set as a Wrangler secret.
 */
export const GET = withPublic(async () => {
  const siteKey = turnstileSiteKey();
  const required = turnstileSecretConfigured() && Boolean(siteKey);
  return jsonOk({
    siteKey,
    required,
  });
});
