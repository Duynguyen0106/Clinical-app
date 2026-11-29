import assert from "node:assert/strict";
import { describe, it, afterEach } from "node:test";
import { assertTurnstileToken } from "@/server/turnstile";

describe("assertTurnstileToken misconfiguration", () => {
  const prevSecret = process.env.TURNSTILE_SECRET_KEY;
  const prevSite = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = prevSecret;
    if (prevSite === undefined) delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    else process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = prevSite;
  });

  it("skips when secret is unset", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    await assertTurnstileToken(undefined);
  });

  it("skips when secret is set but site key is missing (Workers misconfig)", async () => {
    process.env.TURNSTILE_SECRET_KEY = "secret";
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    await assertTurnstileToken(undefined);
  });

  it("requires a token when both secret and site key are set", async () => {
    process.env.TURNSTILE_SECRET_KEY = "secret";
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "0xsite";
    await assert.rejects(
      () => assertTurnstileToken(undefined),
      /Captcha verification required/,
    );
  });
});
