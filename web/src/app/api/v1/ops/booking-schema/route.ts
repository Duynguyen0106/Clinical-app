import { withAuth } from "@/server/api";
import { jsonOk } from "@/server/http";
import { forbidden } from "@/server/errors";
import { prisma } from "@/server/db";
import {
  ensureBookingIdempotencySchema,
  isMissingBookingKeyColumn,
} from "@/server/booking-idempotency-schema";

/** Owner-only probe / self-heal for Appointment.clientBookingKey. */
export const POST = withAuth(async (_req, ctx) => {
  if (ctx.role !== "OWNER") throw forbidden("Owner only");

  let probeError: string | null = null;
  try {
    await prisma.$queryRaw`SELECT "clientBookingKey" FROM "Appointment" LIMIT 1`;
    return jsonOk({ status: "present" });
  } catch (err) {
    probeError = err instanceof Error ? err.message : String(err);
  }

  try {
    await ensureBookingIdempotencySchema(prisma);
    await prisma.$queryRaw`SELECT "clientBookingKey" FROM "Appointment" LIMIT 1`;
    return jsonOk({
      status: "applied",
      matchedMissingColumn: isMissingBookingKeyColumn(
        new Error(probeError ?? ""),
      ),
      probeError,
    });
  } catch (err) {
    return jsonOk({
      status: "failed",
      matchedMissingColumn: isMissingBookingKeyColumn(
        new Error(probeError ?? ""),
      ),
      probeError,
      applyError: err instanceof Error ? err.message : String(err),
    });
  }
});
