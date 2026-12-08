import type { PrismaClient } from "@/generated/prisma/client";

/** Detect Prisma/Postgres errors for the undeployed clientBookingKey column. */
export function isMissingBookingKeyColumn(err: unknown) {
  const chunks: string[] = [];
  const walk = (value: unknown, depth = 0) => {
    if (value == null || depth > 4) return;
    if (typeof value === "string") {
      chunks.push(value);
      return;
    }
    if (value instanceof Error) {
      chunks.push(value.message);
      walk((value as { cause?: unknown }).cause, depth + 1);
      return;
    }
    if (typeof value === "object") {
      const obj = value as Record<string, unknown>;
      for (const key of ["message", "code", "meta", "detail", "hint"]) {
        if (key in obj) walk(obj[key], depth + 1);
      }
    }
  };
  walk(err);
  const msg = chunks.join(" | ");
  return (
    (/clientBookingKey/i.test(msg) &&
      /does not exist|column|unknown/i.test(msg)) ||
    (/42703/.test(msg) && /clientBookingKey/i.test(msg))
  );
}

let ensurePromise: Promise<boolean> | null = null;

/**
 * Apply migration 20261206_booking_idempotency against a live Neon DB that
 * already runs Prisma client code expecting Appointment.clientBookingKey.
 * Safe to call concurrently / repeatedly (IF NOT EXISTS + promise lock).
 * Returns true when the column is usable afterward.
 */
export async function ensureBookingIdempotencySchema(
  prisma: PrismaClient,
): Promise<boolean> {
  if (!ensurePromise) {
    ensurePromise = applyBookingIdempotencySchema(prisma).catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

async function applyBookingIdempotencySchema(prisma: PrismaClient) {
  // Fast path — column already present.
  try {
    await prisma.$queryRaw`SELECT "clientBookingKey" FROM "Appointment" LIMIT 1`;
    return true;
  } catch (err) {
    if (!isMissingBookingKeyColumn(err)) throw err;
  }

  console.warn(
    "[treow] Applying booking idempotency schema (clientBookingKey + live-slot index)",
  );

  await prisma.$executeRaw`
    ALTER TABLE "Appointment"
    ADD COLUMN IF NOT EXISTS "clientBookingKey" TEXT
  `;

  await prisma.$executeRaw`
    CREATE UNIQUE INDEX IF NOT EXISTS "Appointment_clientBookingKey_key"
    ON "Appointment" ("clientBookingKey")
  `;

  // Only cancel open bookings — never COMPLETED / IN_PROGRESS clinical rows.
  await prisma.$executeRaw`
    WITH ranked AS (
      SELECT
        id,
        ROW_NUMBER() OVER (
          PARTITION BY "practitionerId", "startsAt"
          ORDER BY "createdAt" ASC, id ASC
        ) AS rn
      FROM "Appointment"
      WHERE status IN ('BOOKED', 'CONFIRMED')
    )
    UPDATE "Appointment" AS a
    SET status = 'CANCELLED', "updatedAt" = NOW()
    FROM ranked AS r
    WHERE a.id = r.id AND r.rn > 1
  `;

  await prisma.$executeRaw`
    CREATE UNIQUE INDEX IF NOT EXISTS "Appointment_practitioner_live_starts_uidx"
    ON "Appointment" ("practitionerId", "startsAt")
    WHERE status NOT IN ('CANCELLED', 'NO_SHOW')
  `;

  // Payment indexes from the same migration (harmless if already present).
  await prisma.$executeRaw`
    CREATE INDEX IF NOT EXISTS "Payment_paidAt_idx" ON "Payment" ("paidAt")
  `;
  await prisma.$executeRaw`
    CREATE INDEX IF NOT EXISTS "Payment_invoiceId_idx" ON "Payment" ("invoiceId")
  `;

  return true;
}
