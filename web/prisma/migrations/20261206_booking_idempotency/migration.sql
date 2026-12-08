-- Public-book idempotency key (client retry after timeout / overloaded).
ALTER TABLE "Appointment"
ADD COLUMN IF NOT EXISTS "clientBookingKey" TEXT;

-- Prisma @@unique allows multiple NULLs on Postgres.
CREATE UNIQUE INDEX IF NOT EXISTS "Appointment_clientBookingKey_key"
ON "Appointment" ("clientBookingKey");

-- Cancel older open-booking duplicates only (never COMPLETED / IN_PROGRESS).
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
WHERE a.id = r.id AND r.rn > 1;

-- Exact-slot guard for live appointments (Workers skip advisory xact locks).
-- Overlapping different startsAt still rely on assertNoConflict; exact same
-- instant cannot be double-booked for a practitioner.
CREATE UNIQUE INDEX IF NOT EXISTS "Appointment_practitioner_live_starts_uidx"
ON "Appointment" ("practitionerId", "startsAt")
WHERE status NOT IN ('CANCELLED', 'NO_SHOW');
