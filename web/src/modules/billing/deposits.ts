/**
 * Deposit payments — PAYMENT_PROVIDER=console|stripe|bank_transfer
 * - console: marks paid immediately (pilot only — blocked in production)
 * - stripe: Checkout URL; PAID via verify_session / webhook
 * - bank_transfer: show clinic sort code / account + reference; staff mark paid
 * Public checkout/verify require a manage token (no bare appointment UUID fishing).
 */
import { DepositStatus, AppointmentStatus } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { badRequest, notFound, unauthorized } from "@/server/errors";
import { getAppBaseUrl } from "@/server/env";
import { withClinicTransaction } from "@/server/clinic-rls";
import {
  createManageToken,
  manageTokenTtlMs,
  verifyManageToken,
} from "@/modules/scheduling/manage";

export function getPaymentProvider() {
  return (process.env.PAYMENT_PROVIDER ?? "console").toLowerCase();
}

type BankDepositFields = {
  depositBankAccountName?: string | null;
  depositBankSortCode?: string | null;
  depositBankAccountNumber?: string | null;
};

/** UK bank details complete enough to show patients for bank_transfer deposits. */
export function hasCompleteBankDepositDetails(clinic: BankDepositFields) {
  const accountName = clinic.depositBankAccountName?.trim() || "";
  const sortDigits = (clinic.depositBankSortCode ?? "").replace(/\D/g, "");
  const accountNumber = (clinic.depositBankAccountNumber ?? "")
    .replace(/\D/g, "")
    .slice(0, 8);
  return (
    accountName.length > 0 &&
    sortDigits.length === 6 &&
    accountNumber.length >= 6
  );
}

/**
 * Whether online deposits can actually be collected right now.
 * Incomplete bank details (or missing Stripe) must not force a deposit
 * requirement on patients.
 */
export function canCollectOnlineDeposit(clinic?: BankDepositFields | null) {
  const provider = getPaymentProvider();
  if (provider === "stripe") {
    return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
  }
  if (provider === "bank_transfer") {
    return Boolean(clinic && hasCompleteBankDepositDetails(clinic));
  }
  // console provider is pilot-only
  return process.env.NODE_ENV !== "production";
}

/** Short reference patients put on their bank transfer. */
export function depositPaymentReference(appointmentId: string) {
  return `DEP-${appointmentId.replace(/[^a-zA-Z0-9]/g, "").slice(-8).toUpperCase()}`;
}

function formatSortCode(raw: string) {
  const digits = raw.replace(/\D/g, "").slice(0, 6);
  if (digits.length !== 6) return raw.trim();
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4, 6)}`;
}

export type BankTransferInstructions = {
  accountName: string;
  sortCode: string;
  accountNumber: string;
  amountPounds: string;
  reference: string;
  currency: "GBP";
};

async function resolveManageToken(opts: {
  token?: string;
  appointmentId?: string;
}): Promise<{ appointmentId: string; token: string }> {
  if (opts.token) {
    const { appointmentId } = verifyManageToken(opts.token);
    if (opts.appointmentId && opts.appointmentId !== appointmentId) {
      throw unauthorized("Manage token does not match this appointment");
    }
    return { appointmentId, token: opts.token };
  }
  if (!opts.appointmentId) {
    throw badRequest("Manage token required");
  }
  // Trusted server paths (post-book) mint a short-lived manage token
  const apt = await prisma.appointment.findUnique({
    where: { id: opts.appointmentId },
    select: {
      id: true,
      clinic: { select: { cancelMinNoticeHours: true } },
    },
  });
  if (!apt) throw notFound("Appointment not found");
  const hours = apt.clinic.cancelMinNoticeHours ?? 24;
  const token = createManageToken(
    apt.id,
    Date.now() + manageTokenTtlMs(hours),
  );
  return { appointmentId: apt.id, token };
}

/**
 * Read-only deposit payment details for manage / confirm pages.
 * Never creates a Stripe session or marks console deposits paid.
 */
export async function getDepositPaymentInfo(opts: { token: string }) {
  const { appointmentId } = await resolveManageToken(opts);
  const apt = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      clinic: true,
      appointmentType: true,
    },
  });
  if (!apt) throw notFound("Appointment not found");

  if (apt.depositStatus === DepositStatus.PAID) {
    return {
      status: "already_paid" as const,
      depositCents: apt.depositCents,
      provider: getPaymentProvider(),
    };
  }
  if (apt.depositStatus !== DepositStatus.REQUIRED || apt.depositCents <= 0) {
    return {
      status: "none" as const,
      depositCents: apt.depositCents,
      provider: getPaymentProvider(),
    };
  }

  const provider = getPaymentProvider();
  const pounds = (apt.depositCents / 100).toFixed(2);

  if (provider === "bank_transfer") {
    if (!hasCompleteBankDepositDetails(apt.clinic)) {
      // Do not require deposit info from patients when the clinic has not
      // finished bank details — booking stays without a payable deposit.
      return {
        status: "unavailable" as const,
        depositCents: apt.depositCents,
        provider: "bank_transfer" as const,
      };
    }
    const accountName = apt.clinic.depositBankAccountName?.trim() || "";
    const sortRaw = apt.clinic.depositBankSortCode?.trim() || "";
    const accountNumber = (apt.clinic.depositBankAccountNumber ?? "")
      .replace(/\D/g, "")
      .slice(0, 8);
    return {
      status: "bank_transfer" as const,
      depositCents: apt.depositCents,
      provider: "bank_transfer" as const,
      bankTransfer: {
        accountName,
        sortCode: formatSortCode(sortRaw),
        accountNumber,
        amountPounds: pounds,
        reference: depositPaymentReference(apt.id),
        currency: "GBP" as const,
      },
    };
  }

  return {
    status: "required" as const,
    depositCents: apt.depositCents,
    provider,
  };
}

export async function createDepositCheckout(opts: {
  token?: string;
  /** Trusted server-only: mint token when omitted */
  appointmentId?: string;
}) {
  const { appointmentId, token } = await resolveManageToken(opts);
  const apt = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      patient: true,
      clinic: true,
      appointmentType: true,
    },
  });
  if (!apt) throw notFound("Appointment not found");
  if (apt.depositStatus === DepositStatus.PAID) {
    return {
      status: "already_paid" as const,
      depositCents: apt.depositCents,
      checkoutUrl: null as string | null,
    };
  }
  if (apt.depositStatus !== DepositStatus.REQUIRED || apt.depositCents <= 0) {
    throw badRequest("No deposit is required for this appointment");
  }

  const provider = getPaymentProvider();
  const pounds = (apt.depositCents / 100).toFixed(2);
  // Do not put manage tokens in Stripe return URLs (Referer / browser history).
  // Success page verifies via Stripe session_id alone (server-side retrieve).
  const successUrl = `${getAppBaseUrl()}/book/manage/deposit-success`;
  const cancelUrl = `${getAppBaseUrl()}/book/${apt.clinic.slug}`;
  void token;

  if (provider === "bank_transfer") {
    if (!hasCompleteBankDepositDetails(apt.clinic)) {
      return {
        status: "unavailable" as const,
        depositCents: apt.depositCents,
        checkoutUrl: null as string | null,
        provider: "bank_transfer" as const,
      };
    }
    const accountName = apt.clinic.depositBankAccountName?.trim() || "";
    const sortRaw = apt.clinic.depositBankSortCode?.trim() || "";
    const accountNumber = (apt.clinic.depositBankAccountNumber ?? "")
      .replace(/\D/g, "")
      .slice(0, 8);
    const bankTransfer: BankTransferInstructions = {
      accountName,
      sortCode: formatSortCode(sortRaw),
      accountNumber,
      amountPounds: pounds,
      reference: depositPaymentReference(apt.id),
      currency: "GBP",
    };
    console.info(
      `[payments:bank_transfer] deposit £${pounds} apt=${apt.id} ref=${bankTransfer.reference}`,
    );
    return {
      status: "bank_transfer" as const,
      depositCents: apt.depositCents,
      checkoutUrl: null as string | null,
      provider: "bank_transfer" as const,
      bankTransfer,
    };
  }

  if (provider === "stripe") {
    const key = process.env.STRIPE_SECRET_KEY?.trim();
    if (!key) {
      // Match bank_transfer: do not hard-fail booking when Stripe is unset.
      return {
        status: "unavailable" as const,
        depositCents: apt.depositCents,
        checkoutUrl: null as string | null,
        provider: "stripe" as const,
      };
    }
    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set("success_url", `${successUrl}?session_id={CHECKOUT_SESSION_ID}`);
    params.set("cancel_url", cancelUrl);
    params.set("customer_email", apt.patient.email ?? "");
    params.set("line_items[0][price_data][currency]", "gbp");
    params.set(
      "line_items[0][price_data][product_data][name]",
      `Deposit — ${apt.appointmentType.name} at ${apt.clinic.name}`,
    );
    params.set(
      "line_items[0][price_data][unit_amount]",
      String(apt.depositCents),
    );
    params.set("line_items[0][quantity]", "1");
    params.set("metadata[appointmentId]", apt.id);
    params.set("metadata[clinicId]", apt.clinicId);

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params,
    });
    if (!res.ok) {
      const text = await res.text();
      console.error("Stripe checkout failed", text);
      throw badRequest("Could not start card payment");
    }
    const session = (await res.json()) as { id: string; url: string };
    console.info(
      `[payments:stripe] deposit checkout £${pounds} apt=${apt.id} session=${session.id}`,
    );
    return {
      status: "checkout" as const,
      depositCents: apt.depositCents,
      checkoutUrl: session.url,
      provider: "stripe" as const,
    };
  }

  // Console marks paid immediately — never in production (fake money)
  if (process.env.NODE_ENV === "production") {
    throw badRequest(
      "Deposits require PAYMENT_PROVIDER=stripe or bank_transfer in production. Disable deposit requirements or configure payments.",
    );
  }

  await markDepositPaid(apt.id);
  console.info(
    `[payments:console] deposit £${pounds} marked PAID for apt=${apt.id}`,
  );
  return {
    status: "paid" as const,
    depositCents: apt.depositCents,
    checkoutUrl: null as string | null,
    provider: "console" as const,
  };
}

const TERMINAL_APPOINTMENT: AppointmentStatus[] = [
  AppointmentStatus.CANCELLED,
  AppointmentStatus.COMPLETED,
  AppointmentStatus.NO_SHOW,
];

/** Internal — only call after Stripe session/webhook verification (or console pilot). */
export async function markDepositPaid(appointmentId: string) {
  const apt = await prisma.appointment.findUnique({
    where: { id: appointmentId },
  });
  if (!apt) throw notFound("Appointment not found");
  if (apt.depositStatus === DepositStatus.PAID) return apt;
  if (TERMINAL_APPOINTMENT.includes(apt.status)) {
    throw badRequest(
      "Cannot mark a deposit paid on a cancelled, completed, or no-show appointment",
    );
  }
  // Only BOOKED → CONFIRMED; never resurrect other statuses
  const promoteToConfirmed = apt.status === AppointmentStatus.BOOKED;
  return withClinicTransaction(apt.clinicId, async (tx) => {
    return tx.appointment.update({
      where: { id: appointmentId },
      data: {
        depositStatus: DepositStatus.PAID,
        depositPaidAt: new Date(),
        ...(promoteToConfirmed
          ? { status: AppointmentStatus.CONFIRMED }
          : {}),
      },
    });
  });
}

/**
 * Verify a Stripe Checkout session and mark the deposit paid.
 * Public success page calls this with session_id (Stripe retrieve is authoritative).
 * Optional manage token still accepted for older return URLs.
 * Response is minimal — no raw appointment row.
 */
export async function verifyStripeDepositSession(opts: {
  sessionId: string;
  token?: string;
}) {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw badRequest("STRIPE_SECRET_KEY is not configured");

  const res = await fetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(opts.sessionId)}`,
    {
      headers: { Authorization: `Bearer ${key}` },
    },
  );
  if (!res.ok) {
    const text = await res.text();
    console.error("Stripe session retrieve failed", text);
    throw badRequest("Could not verify payment session");
  }

  const session = (await res.json()) as {
    id: string;
    payment_status?: string;
    mode?: string;
    metadata?: { appointmentId?: string; clinicId?: string };
  };

  const metaApt = session.metadata?.appointmentId;
  if (!metaApt) {
    throw unauthorized("Session is missing appointment metadata");
  }
  if (opts.token) {
    const { appointmentId } = verifyManageToken(opts.token);
    if (metaApt !== appointmentId) {
      throw unauthorized("Session does not match this appointment");
    }
  }
  if (session.mode && session.mode !== "payment") {
    throw badRequest("Unexpected checkout mode");
  }
  if (session.payment_status !== "paid") {
    const apt = await prisma.appointment.findUniqueOrThrow({
      where: { id: metaApt },
      select: { depositCents: true, depositStatus: true },
    });
    return {
      status: "unpaid" as const,
      depositCents: apt.depositCents,
    };
  }

  const appointment = await markDepositPaid(metaApt);
  return {
    status: "paid" as const,
    depositCents: appointment.depositCents,
  };
}

/** Apply deposit paid from Stripe webhook checkout.session.completed */
export async function applyDepositCheckoutCompleted(session: {
  id?: string;
  mode?: string;
  payment_status?: string;
  metadata?: { appointmentId?: string; clinicId?: string };
}) {
  if (session.mode !== "payment") return { applied: false as const };
  if (session.payment_status !== "paid") return { applied: false as const };
  const appointmentId = session.metadata?.appointmentId;
  const clinicId = session.metadata?.clinicId;
  if (!appointmentId || !clinicId) return { applied: false as const };
  const apt = await prisma.appointment.findFirst({
    where: { id: appointmentId, clinicId },
    select: { id: true },
  });
  if (!apt) return { applied: false as const };
  try {
    const appointment = await markDepositPaid(appointmentId);
    return { applied: true as const, appointmentId: appointment.id };
  } catch {
    // Terminal appointments / already handled — do not fail the webhook
    return { applied: false as const, appointmentId };
  }
}

export async function waiveDeposit(
  clinicId: string,
  appointmentId: string,
  actorId?: string | null,
) {
  const apt = await prisma.appointment.findFirst({
    where: { id: appointmentId, clinicId },
  });
  if (!apt) throw notFound("Appointment not found");
  if (TERMINAL_APPOINTMENT.includes(apt.status)) {
    throw badRequest(
      "Cannot waive a deposit on a cancelled, completed, or no-show appointment",
    );
  }
  if (apt.depositStatus === DepositStatus.PAID) {
    throw badRequest("Cannot waive a deposit that is already marked paid");
  }
  if (apt.depositStatus === DepositStatus.WAIVED) return apt;
  const updated = await withClinicTransaction(clinicId, async (tx) => {
    return tx.appointment.update({
      where: { id: apt.id },
      data: {
        depositStatus: DepositStatus.WAIVED,
        depositPaidAt: null,
      },
    });
  });
  const { recordScheduleAudit } = await import("@/modules/scheduling/audit");
  await recordScheduleAudit({
    clinicId,
    appointmentId,
    actorId,
    action: "deposit_waived",
    meta: { depositCents: updated.depositCents },
  });
  return updated;
}

/**
 * Staff confirm bank transfer (or cash) deposit received.
 * Reception / owner only — not a public endpoint.
 * When PAYMENT_PROVIDER=stripe, staff must not mark card deposits paid without
 * a verified Stripe session (webhook / deposit-success handles that).
 */
export async function staffConfirmDepositPaid(
  clinicId: string,
  appointmentId: string,
  actorId?: string | null,
) {
  const provider = getPaymentProvider();
  if (provider === "stripe") {
    throw badRequest(
      "Card deposits are confirmed by Stripe. Wait for payment to complete, or waive the deposit if appropriate.",
    );
  }
  const apt = await prisma.appointment.findFirst({
    where: { id: appointmentId, clinicId },
    select: {
      id: true,
      status: true,
      depositStatus: true,
      depositCents: true,
    },
  });
  if (!apt) throw notFound("Appointment not found");
  if (TERMINAL_APPOINTMENT.includes(apt.status)) {
    throw badRequest(
      "Cannot mark a deposit paid on a cancelled, completed, or no-show appointment",
    );
  }
  if (apt.depositStatus === DepositStatus.PAID) {
    return markDepositPaid(appointmentId);
  }
  if (apt.depositStatus !== DepositStatus.REQUIRED || apt.depositCents <= 0) {
    throw badRequest("No outstanding deposit on this appointment");
  }
  console.info(
    `[payments:staff] deposit marked PAID apt=${appointmentId} clinic=${clinicId} provider=${provider}`,
  );
  const updated = await markDepositPaid(appointmentId);
  const { recordScheduleAudit } = await import("@/modules/scheduling/audit");
  await recordScheduleAudit({
    clinicId,
    appointmentId,
    actorId,
    action: "deposit_paid",
    meta: { depositCents: updated.depositCents, via: "staff" },
  });
  return updated;
}
