"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { BRAND } from "@/modules/config/brand";
import { BrandLogo } from "@/components/BrandLogo";
import {
  AvailabilityPicker,
  type AvailabilitySlot,
} from "@/components/AvailabilityPicker";
import {
  TurnstileField,
  useTurnstileConfig,
} from "@/components/TurnstileField";
import { api, ApiError } from "@/lib/api";
import { stashBookingHandoff } from "@/lib/booking-handoff";

type Clinic = {
  id: string;
  name: string;
  slug: string;
  timezone?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  brandColour?: string | null;
  hasLogo?: boolean;
  logoUrl?: string | null;
  booking?: {
    minNoticeHours: number;
    maxAdvanceDays: number;
    cancelMinNoticeHours: number;
    depositMode: string;
    depositDefaultCents: number;
    policyText: string;
  };
  appointmentTypes: {
    id: string;
    name: string;
    durationMinutes: number;
    defaultPriceCents?: number;
    effectiveDepositCents?: number;
  }[];
  practitioners: ({
    id: string;
    displayName: string;
    appointmentTypeIds?: string[] | null;
  } | null)[];
};

type Props = {
  slug: string;
  /** Compact chrome for iframe embeds on clinic websites */
  embed?: boolean;
};

export function PublicBookingFlow({ slug, embed = false }: Props) {
  const router = useRouter();
  const [rebookToken, setRebookToken] = useState("");
  const [clinic, setClinic] = useState<Clinic | null>(null);
  const [serviceId, setServiceId] = useState("");
  const [practitionerId, setPractitionerId] = useState("");
  const [slots, setSlots] = useState<string[]>([]);
  /** When browsing “any practitioner”, slots carry who is free. */
  const [anySlots, setAnySlots] = useState<
    { startsAt: string; practitionerId: string; practitionerName: string }[]
  >([]);
  const [anyMode, setAnyMode] = useState(true);
  const [slot, setSlot] = useState("");
  const [step, setStep] = useState<"pick" | "details">("pick");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");
  const [privacy, setPrivacy] = useState(false);
  const [recordingPref, setRecordingPref] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const {
    siteKey: captchaSiteKey,
    required: captchaRequired,
    loaded: captchaLoaded,
    loadError: captchaLoadError,
  } = useTurnstileConfig();
  const [policyText, setPolicyText] = useState<string | null>(null);
  /** Returning patient — identity fields locked from sealed token. */
  const [rebookLocked, setRebookLocked] = useState(false);
  /** Promo from win-back / sealed rebook link (e.g. 15). */
  const [promoPercentOff, setPromoPercentOff] = useState<number | null>(null);

  useEffect(() => {
    try {
      const token =
        new URLSearchParams(window.location.search).get("rebook")?.trim() ||
        "";
      setRebookToken(token);
    } catch {
      setRebookToken("");
    }
  }, []);

  useEffect(() => {
    void api<{ clinic: Clinic }>(`/public/clinics/${slug}`, { auth: false })
      .then((d) => {
        setClinic(d.clinic);
        setServiceId(d.clinic.appointmentTypes[0]?.id ?? "");
        const pracs = d.clinic.practitioners.filter(Boolean);
        setAnyMode(pracs.length > 1);
        setPractitionerId(pracs.length === 1 ? (pracs[0]?.id ?? "") : "");
        setPolicyText(d.clinic.booking?.policyText ?? null);
      })
      .catch((e: Error) => setError(e.message));
  }, [slug]);

  useEffect(() => {
    if (!rebookToken) {
      setRebookLocked(false);
      return;
    }
    void api<{
      rebook: {
        clinicSlug: string;
        practitionerId?: string | null;
        percentOff?: number | null;
        patient: {
          firstName: string;
          lastName: string;
          email: string | null;
          phone: string | null;
        };
      };
    }>(`/public/rebook?token=${encodeURIComponent(rebookToken)}`, {
      auth: false,
    })
      .then((d) => {
        if (d.rebook.clinicSlug !== slug) {
          setError("This rebook link is for a different clinic");
          return;
        }
        const p = d.rebook.patient;
        setName(`${p.firstName} ${p.lastName}`.trim());
        setEmail(p.email ?? "");
        setPhone(p.phone ?? "");
        setRebookLocked(true);
        setPromoPercentOff(
          d.rebook.percentOff && d.rebook.percentOff > 0
            ? d.rebook.percentOff
            : null,
        );
        if (d.rebook.practitionerId) {
          setAnyMode(false);
          setPractitionerId(d.rebook.practitionerId);
        }
      })
      .catch((e: Error) =>
        setError(
          e instanceof ApiError ? e.message : "Could not open rebook link",
        ),
      );
  }, [rebookToken, slug]);

  useEffect(() => {
    if (!serviceId || !clinic || !anyMode) return;
    const pracs = ((clinic.practitioners ?? []).filter(Boolean) as {
      id: string;
      displayName: string;
      appointmentTypeIds?: string[] | null;
    }[]).filter(
      (p) =>
        !p.appointmentTypeIds?.length ||
        p.appointmentTypeIds.includes(serviceId),
    );
    if (pracs.length < 2) return;
    let cancelled = false;
    void api<{
      slots: {
        startsAt: string;
        practitionerId: string;
        practitionerName: string;
      }[];
    }>(
      `/public/clinics/${slug}/slots?appointmentTypeId=${serviceId}&practitionerId=any`,
      { auth: false },
    )
      .then((d) => {
        if (cancelled) return;
        const merged = [...d.slots].sort((a, b) =>
          a.startsAt.localeCompare(b.startsAt),
        );
        setAnySlots(merged);
        setSlots([]);
        const first = merged[0];
        if (first) {
          setSlot(first.startsAt);
          setPractitionerId(first.practitionerId);
        } else {
          setSlot("");
        }
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, serviceId, anyMode, clinic]);

  useEffect(() => {
    if (!serviceId || anyMode || !practitionerId) return;
    let cancelled = false;
    void api<{ slots: string[] }>(
      `/public/clinics/${slug}/slots?appointmentTypeId=${serviceId}&practitionerId=${practitionerId}`,
      { auth: false },
    )
      .then((d) => {
        if (cancelled) return;
        // Multi-prac endpoint returns objects; single-prac returns ISO strings.
        const starts = d.slots.map((s) =>
          typeof s === "string" ? s : (s as { startsAt: string }).startsAt,
        );
        setSlots(starts);
        setAnySlots([]);
        setSlot(starts[0] ?? "");
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, serviceId, practitionerId, anyMode]);

  const practitioners = (
    (clinic?.practitioners ?? []).filter(Boolean) as {
      id: string;
      displayName: string;
      appointmentTypeIds?: string[] | null;
    }[]
  ).filter((p) => {
    if (!serviceId) return true;
    if (!p.appointmentTypeIds?.length) return true;
    return p.appointmentTypeIds.includes(serviceId);
  });

  function bookingAttemptKey() {
    const storageKey = `treow.bookKey:${slug}:${serviceId}:${practitionerId}:${slot}:${email.trim().toLowerCase()}`;
    try {
      const existing = sessionStorage.getItem(storageKey)?.trim();
      if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
      const next =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      // Only persist real UUIDs the server accepts.
      if (/^[0-9a-f-]{36}$/i.test(next)) {
        sessionStorage.setItem(storageKey, next);
        return next;
      }
    } catch {
      /* private mode */
    }
    return typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : undefined;
  }

  async function confirm() {
    if (!clinic || !privacy) return;
    if (!captchaLoaded) {
      setError("Security check is still loading — try again in a moment.");
      return;
    }
    if (captchaLoadError) {
      setError("Security check could not load — refresh the page and try again.");
      return;
    }
    if (captchaRequired && !captchaToken) {
      setError("Complete the security check before booking.");
      return;
    }
    const [firstName, ...rest] = name.trim().split(/\s+/);
    const lastName = rest.join(" ") || "Patient";
    const clientBookingKey = bookingAttemptKey();
    setBusy(true);
    setError(null);
    try {
      const booked = await api<{
        appointment: { id: string };
        deposit?: {
          status: string;
          depositCents: number;
          checkoutUrl: string | null;
          provider?: string;
          bankTransfer?: {
            accountName: string;
            sortCode: string;
            accountNumber: string;
            amountPounds: string;
            reference: string;
            currency: "GBP";
          };
        } | null;
        policyText?: string;
        confirmation?: {
          emailSent: boolean;
          emailDelivered: boolean;
          emailProvider: "resend" | "console" | null;
          smsSent: boolean;
        } | null;
        replayed?: boolean;
      }>(`/public/clinics/${slug}`, {
        method: "POST",
        auth: false,
        body: JSON.stringify({
          appointmentTypeId: serviceId,
          practitionerId,
          startsAt: slot,
          patient: { firstName, lastName, email, phone },
          ...(rebookToken ? { rebookToken } : {}),
          ...(clientBookingKey ? { clientBookingKey } : {}),
          intake: {
            reasonForVisit: reason || undefined,
            privacyConsent: true,
            recordingConsentPreferred: recordingPref,
          },
          captchaToken: captchaToken || undefined,
        }),
      });
      // Success — drop the attempt key so a later rebook of another slot is fresh.
      try {
        const storageKey = `treow.bookKey:${slug}:${serviceId}:${practitionerId}:${slot}:${email.trim().toLowerCase()}`;
        sessionStorage.removeItem(storageKey);
      } catch {
        /* ignore */
      }
      if (booked.policyText) setPolicyText(booked.policyText);
      if (booked.deposit?.checkoutUrl) {
        window.location.href = booked.deposit.checkoutUrl;
        return;
      }

      const serviceName =
        clinic.appointmentTypes.find((t) => t.id === serviceId)?.name ?? "";
      const practitionerName =
        practitioners.find((p) => p.id === practitionerId)?.displayName ??
        anySlots.find((s) => s.practitionerId === practitionerId)
          ?.practitionerName ??
        "";

      // Deposit status + bank details for this tab only — manage link is email-only.
      stashBookingHandoff(slug, {
        depositStatus: booked.deposit?.status,
        depositCents: booked.deposit?.depositCents,
        policyText: booked.policyText,
        bankTransfer: booked.deposit?.bankTransfer,
      });

      const qs = new URLSearchParams();
      if (name.trim()) qs.set("name", name.trim());
      if (email.trim()) qs.set("email", email.trim());
      if (slot) qs.set("startsAt", slot);
      if (serviceName) qs.set("service", serviceName);
      if (practitionerName) qs.set("practitioner", practitionerName);
      if (booked.confirmation?.emailDelivered) qs.set("emailSent", "1");
      if (embed) qs.set("embed", "1");

      router.push(`/book/${slug}/confirmed?${qs.toString()}`);
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Booking failed";
      const maybeCreated =
        e instanceof ApiError &&
        (e.status >= 500 || /overloaded|temporarily unavailable/i.test(msg));
      setError(
        maybeCreated
          ? `${msg} If you already got a confirmation email, do not book again — check your inbox or wait a moment and retry once (we will not create a second appointment).`
          : msg,
      );
    } finally {
      setBusy(false);
    }
  }

  const availabilitySlots: AvailabilitySlot[] = useMemo(() => {
    if (anyMode && anySlots.length > 0) {
      return anySlots.map((s) => ({
        startsAt: s.startsAt,
        practitionerId: s.practitionerId,
        practitionerName: s.practitionerName,
      }));
    }
    return slots.map((startsAt) => ({ startsAt }));
  }, [anyMode, anySlots, slots]);

  const shellClass = embed ? "book-page book-page-embed" : "book-page";
  const accent = clinic?.brandColour || undefined;
  const clinicLogo = clinic?.logoUrl ?? null;

  return (
    <div className={shellClass}>
      <div className="book-shell">
        {!embed ? (
          <div className="book-brand">
            {clinicLogo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={clinicLogo} alt="" className="book-clinic-logo" />
            ) : (
              <BrandLogo variant="mark" className="book-mark" priority />
            )}
            <p
              className="brand-word"
              style={accent ? { color: accent } : undefined}
            >
              {clinic?.name ?? BRAND.shortName}
            </p>
            <p className="brand-motto">{BRAND.motto}</p>
          </div>
        ) : null}
        <div className="book-card">
          {clinic?.name ? (
            <p
              className="eyebrow book-clinic-name"
              style={accent ? { color: accent } : undefined}
            >
              {clinic.name}
            </p>
          ) : (
            <p className="eyebrow book-clinic-name muted">Loading clinic…</p>
          )}
          {clinic?.address || clinic?.phone ? (
            <p className="muted book-fineprint">
              {[clinic?.address, clinic?.phone].filter(Boolean).join(" · ")}
            </p>
          ) : null}
          <h1>Book online</h1>
          <p className="muted book-lead">
            Physio, osteopathy, and manual therapy — short intake, then confirm.
          </p>
          {error ? <p className="form-error">{error}</p> : null}

          {step === "pick" && clinic && (
            <>
              <div className="book-pick-row">
              <label className="field">
                <span>Service</span>
                <select
                  value={serviceId}
                  onChange={(e) => setServiceId(e.target.value)}
                >
                  {clinic.appointmentTypes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.durationMinutes} min
                      {s.defaultPriceCents != null && s.defaultPriceCents > 0
                        ? promoPercentOff
                          ? ` · £${(
                              (s.defaultPriceCents *
                                (100 - promoPercentOff)) /
                              100 /
                              100
                            ).toFixed(2)} (${promoPercentOff}% off)`
                          : ` · £${(s.defaultPriceCents / 100).toFixed(2)}`
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Practitioner</span>
                <select
                  value={anyMode ? "__any__" : practitionerId}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "__any__") {
                      setAnyMode(true);
                      setPractitionerId("");
                    } else {
                      setAnyMode(false);
                      setPractitionerId(v);
                    }
                  }}
                >
                  {practitioners.length > 1 ? (
                    <option value="__any__">Any available</option>
                  ) : null}
                  {practitioners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </label>
              </div>
              <AvailabilityPicker
                slots={availabilitySlots}
                value={slot}
                practitionerId={practitionerId}
                initialVisiblePerPeriod={4}
                timeZone={clinic.timezone ?? "Europe/London"}
                onSelect={(s) => {
                  setSlot(s.startsAt);
                  if (s.practitionerId) setPractitionerId(s.practitionerId);
                }}
                legend="Availability"
              />
              {slot ? (
                <p className="avail-selected muted">
                  Selected:{" "}
                  <strong>
                    {format(new Date(slot), "EEE d MMM · HH:mm")}
                    {anyMode &&
                    practitioners.find((p) => p.id === practitionerId)
                      ? ` · ${practitioners.find((p) => p.id === practitionerId)?.displayName}`
                      : ""}
                  </strong>
                </p>
              ) : null}
              <div className="book-cta-bar">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!slot}
                  onClick={() => setStep("details")}
                >
                  Continue to intake
                </button>
              </div>
              {policyText ? (
                <p className="muted book-fineprint">{policyText}</p>
              ) : null}
            </>
          )}

          {step === "details" && (
            <>
              {rebookLocked ? (
                <p className="muted book-fineprint" role="status">
                  Welcome back — booking as {name}
                  {email ? ` (${email})` : ""}. Your details are locked from
                  your clinic link so we don’t create a duplicate record.
                  {promoPercentOff
                    ? ` ${promoPercentOff}% off your visit fee will apply automatically.`
                    : ""}
                </p>
              ) : null}
              <label className="field">
                <span>Full name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  required
                  readOnly={rebookLocked}
                />
              </label>
              <label className="field">
                <span>Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                  readOnly={rebookLocked}
                />
              </label>
              <label className="field">
                <span>Phone</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  autoComplete="tel"
                  readOnly={rebookLocked}
                />
              </label>
              <label className="field">
                <span>Reason for visit (optional)</span>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  placeholder="e.g. Right shoulder pain for 3 weeks"
                />
              </label>
              <label className="consent-label">
                <input
                  type="checkbox"
                  checked={privacy}
                  onChange={(e) => setPrivacy(e.target.checked)}
                />
                <span>
                  I agree to the{" "}
                  <Link href="/privacy" target="_blank" rel="noreferrer">
                    clinic privacy notice
                  </Link>{" "}
                  and processing of my health information for this appointment
                  (UK GDPR).
                </span>
              </label>
              <div className="sheet-more">
                <button
                  type="button"
                  className="btn-ghost btn-sm sheet-more-toggle"
                  aria-expanded={prefsOpen}
                  aria-controls="book-prefs-panel"
                  onClick={() => setPrefsOpen((o) => !o)}
                >
                  {prefsOpen ? "Hide preferences" : "Preferences (optional)"}
                </button>
                {prefsOpen ? (
                  <div id="book-prefs-panel" className="sheet-more-body">
                    <label className="consent-label">
                      <input
                        type="checkbox"
                        checked={recordingPref}
                        onChange={(e) => setRecordingPref(e.target.checked)}
                      />
                      <span>
                        I&apos;m happy for the clinician to record the
                        consultation to help write clinical notes. Recording may
                        be processed by a secure third-party AI service to draft
                        notes — confirmed again at the visit before anything is
                        signed.
                      </span>
                    </label>
                  </div>
                ) : null}
              </div>
              <TurnstileField
                siteKey={captchaSiteKey}
                onToken={setCaptchaToken}
              />
              {captchaLoadError ? (
                <p className="form-error">
                  Security check could not load — refresh the page and try
                  again.
                </p>
              ) : null}
              <button
                type="button"
                className="btn-primary"
                disabled={
                  busy ||
                  !name ||
                  !email ||
                  !privacy ||
                  !captchaLoaded ||
                  captchaLoadError ||
                  (captchaRequired && !captchaToken)
                }
                onClick={() => void confirm()}
              >
                {busy
                  ? "Booking…"
                  : !captchaLoaded
                    ? "Loading security check…"
                    : "Confirm booking"}
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setStep("pick")}
              >
                Back
              </button>
            </>
          )}
          {embed ? (
            <p className="muted embed-powered">
              Booking powered by {BRAND.name}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
