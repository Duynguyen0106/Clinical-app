"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          callback: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
          theme?: "light" | "dark" | "auto";
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
    onTreowTurnstileLoad?: () => void;
  }
}

const SCRIPT_ID = "cf-turnstile-script";
/** Build-time fallback only — prefer runtime site key from /public/captcha. */
const BUILD_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || "";

type Props = {
  onToken: (token: string | null) => void;
  /** Runtime site key from the Worker (overrides build-time key). */
  siteKey?: string | null;
};

/**
 * Cloudflare Turnstile widget. Renders nothing when no site key is available.
 * Pair with TURNSTILE_SECRET_KEY on the server.
 */
export function TurnstileField({ onToken, siteKey }: Props) {
  const resolvedKey = (siteKey ?? BUILD_SITE_KEY).trim();
  const hostRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    if (!resolvedKey || !hostRef.current) return;

    let cancelled = false;

    function mount() {
      if (cancelled || !hostRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
      widgetIdRef.current = window.turnstile.render(hostRef.current, {
        sitekey: resolvedKey,
        callback: (token) => onTokenRef.current(token),
        "expired-callback": () => onTokenRef.current(null),
        "error-callback": () => onTokenRef.current(null),
        theme: "auto",
      });
    }

    if (window.turnstile) {
      mount();
    } else {
      window.onTreowTurnstileLoad = () => {
        if (!cancelled) mount();
      };
      if (!document.getElementById(SCRIPT_ID)) {
        const script = document.createElement("script");
        script.id = SCRIPT_ID;
        script.src =
          "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTreowTurnstileLoad&render=explicit";
        script.async = true;
        document.head.appendChild(script);
      } else if (window.turnstile) {
        mount();
      }
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [resolvedKey]);

  if (!resolvedKey) return null;

  return (
    <div className="turnstile-field" aria-label="Security check">
      <div ref={hostRef} />
    </div>
  );
}

export function turnstileEnabledInBrowser() {
  return Boolean(BUILD_SITE_KEY);
}

/** Load Turnstile site key / required flag from the Worker at runtime. */
export function useTurnstileConfig() {
  // Until /public/captcha resolves, treat captcha as pending so forms cannot
  // race ahead when the site key only exists as a Worker runtime secret.
  const [siteKey, setSiteKey] = useState<string | null>(BUILD_SITE_KEY || null);
  const [required, setRequired] = useState(Boolean(BUILD_SITE_KEY));
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api<{ siteKey: string | null; required: boolean }>("/public/captcha", {
      auth: false,
    })
      .then((d) => {
        if (cancelled) return;
        const key = d.siteKey?.trim() || BUILD_SITE_KEY || null;
        setSiteKey(key);
        setRequired(Boolean(d.required && key));
        setLoadError(false);
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        const key = BUILD_SITE_KEY || null;
        setSiteKey(key);
        // Fail closed when the runtime config is unreachable and we have no
        // build-time key — otherwise booking would skip captcha while the
        // server still requires a token.
        setRequired(true);
        setLoadError(!key);
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { siteKey, required, loaded, loadError };
}
