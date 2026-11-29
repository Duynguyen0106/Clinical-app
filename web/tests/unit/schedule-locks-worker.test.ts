import assert from "node:assert/strict";
import { describe, it, afterEach } from "node:test";
import { skipInteractiveRlsTx } from "@/server/clinic-rls";
import { withScheduleLocks } from "@/modules/scheduling/locks";

describe("skipInteractiveRlsTx", () => {
  const keys = [
    "CLOUDFLARE_WORKERS",
    "USE_NEON_ADAPTER",
    "SKIP_INTERACTIVE_RLS_TX",
  ] as const;
  const prev: Record<string, string | undefined> = {};

  afterEach(() => {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });

  function snap() {
    for (const k of keys) prev[k] = process.env[k];
  }

  it("is true when CLOUDFLARE_WORKERS=1", () => {
    snap();
    process.env.CLOUDFLARE_WORKERS = "1";
    delete process.env.USE_NEON_ADAPTER;
    delete process.env.SKIP_INTERACTIVE_RLS_TX;
    assert.equal(skipInteractiveRlsTx(), true);
  });

  it("is true when USE_NEON_ADAPTER=1", () => {
    snap();
    delete process.env.CLOUDFLARE_WORKERS;
    process.env.USE_NEON_ADAPTER = "1";
    delete process.env.SKIP_INTERACTIVE_RLS_TX;
    assert.equal(skipInteractiveRlsTx(), true);
  });
});

describe("withScheduleLocks on Workers", () => {
  const prevSkip = process.env.SKIP_INTERACTIVE_RLS_TX;

  afterEach(() => {
    if (prevSkip === undefined) delete process.env.SKIP_INTERACTIVE_RLS_TX;
    else process.env.SKIP_INTERACTIVE_RLS_TX = prevSkip;
  });

  it("runs without opening $transaction when interactive txs are skipped", async () => {
    process.env.SKIP_INTERACTIVE_RLS_TX = "1";
    let transactionCalls = 0;
    const prisma = {
      $transaction: async () => {
        transactionCalls += 1;
        throw new Error("interactive $transaction must not run on Workers");
      },
      $executeRaw: async () => {
        throw new Error("advisory locks must not run without a transaction");
      },
    };

    const result = await withScheduleLocks(
      prisma as never,
      { practitionerId: "prac_1", clinicId: "clinic_1" },
      async (tx) => {
        assert.equal(tx, prisma);
        return "ok";
      },
    );

    assert.equal(result, "ok");
    assert.equal(transactionCalls, 0);
  });
});
