import type { PrismaClient } from "@/generated/prisma/client";
import { skipInteractiveRlsTx } from "@/server/clinic-rls";
import { getRlsTx, enterRlsTransaction, rlsAls, runWithClinicRls } from "@/server/rls-als";

type Tx = Omit<
  PrismaClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends" | "$use"
>;

/**
 * Serialize diary mutations for one practitioner (and optionally room)
 * so check-then-insert races cannot double-book.
 * When clinicId is set, also SET LOCAL app.clinic_id for FORCE RLS paths.
 * Reuses the request-scoped RLS tx when present (avoids nested interactive txs).
 *
 * On Cloudflare Workers / Neon adapter, interactive `$transaction` (needed for
 * `pg_advisory_xact_lock`) trips error 1101/1102 and surfaces as
 * "Server overloaded" on public booking. Skip the interactive tx there and
 * run conflict checks on the root client — same BYPASSRLS trade-off as
 * `withClinicTransaction`.
 */
export async function withScheduleLocks<T>(
  prisma: PrismaClient,
  keys: {
    practitionerId: string;
    roomId?: string | null;
    clinicId?: string;
  },
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const runLocked = async (tx: Tx) => {
    if (keys.clinicId) {
      await tx.$executeRaw`SELECT set_config('app.clinic_id', ${keys.clinicId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.rls_bypass', 'off', true)`;
    }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`practitioner:${keys.practitionerId}`}))`;
    if (keys.roomId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`room:${keys.roomId}`}))`;
    }
    return fn(tx);
  };

  const existing = getRlsTx();
  if (existing) {
    return enterRlsTransaction(() => runLocked(existing as Tx), existing);
  }

  if (skipInteractiveRlsTx()) {
    const run = () => fn(prisma as unknown as Tx);
    if (keys.clinicId) {
      return runWithClinicRls(keys.clinicId, run);
    }
    return run();
  }

  return prisma.$transaction(async (tx) => {
    const store = rlsAls.getStore();
    if (store) {
      return enterRlsTransaction(() => runLocked(tx as Tx), tx);
    }
    return runLocked(tx as Tx);
  });
}
