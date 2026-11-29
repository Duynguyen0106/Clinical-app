import assert from "node:assert/strict";
import { describe, it, afterEach } from "node:test";
import {
  canCollectOnlineDeposit,
  hasCompleteBankDepositDetails,
} from "@/modules/billing/deposits";

const completeBanks = {
  depositBankAccountName: "Nguyen Osteopathy Ltd",
  depositBankSortCode: "12-34-56",
  depositBankAccountNumber: "12345678",
};

describe("hasCompleteBankDepositDetails", () => {
  it("requires name, 6-digit sort code, and account number", () => {
    assert.equal(hasCompleteBankDepositDetails(completeBanks), true);
    assert.equal(
      hasCompleteBankDepositDetails({
        ...completeBanks,
        depositBankAccountName: "  ",
      }),
      false,
    );
    assert.equal(
      hasCompleteBankDepositDetails({
        ...completeBanks,
        depositBankSortCode: "12345",
      }),
      false,
    );
    assert.equal(
      hasCompleteBankDepositDetails({
        ...completeBanks,
        depositBankAccountNumber: "12345",
      }),
      false,
    );
  });
});

describe("canCollectOnlineDeposit", () => {
  const prevProvider = process.env.PAYMENT_PROVIDER;
  const prevStripe = process.env.STRIPE_SECRET_KEY;

  afterEach(() => {
    if (prevProvider === undefined) delete process.env.PAYMENT_PROVIDER;
    else process.env.PAYMENT_PROVIDER = prevProvider;
    if (prevStripe === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prevStripe;
  });

  it("requires complete bank details for bank_transfer", () => {
    process.env.PAYMENT_PROVIDER = "bank_transfer";
    assert.equal(canCollectOnlineDeposit(completeBanks), true);
    assert.equal(canCollectOnlineDeposit({}), false);
    assert.equal(canCollectOnlineDeposit(null), false);
  });

  it("requires Stripe secret for stripe provider", () => {
    process.env.PAYMENT_PROVIDER = "stripe";
    delete process.env.STRIPE_SECRET_KEY;
    assert.equal(canCollectOnlineDeposit(completeBanks), false);
    process.env.STRIPE_SECRET_KEY = "sk_test_x";
    assert.equal(canCollectOnlineDeposit(completeBanks), true);
  });

  it("blocks console deposits in production", () => {
    process.env.PAYMENT_PROVIDER = "console";
    const env = process.env as Record<string, string | undefined>;
    const prevEnv = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      assert.equal(canCollectOnlineDeposit(completeBanks), false);
    } finally {
      if (prevEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = prevEnv;
    }
  });
});
