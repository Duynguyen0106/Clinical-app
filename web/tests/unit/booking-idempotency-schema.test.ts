import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isMissingBookingKeyColumn } from "@/server/booking-idempotency-schema";

describe("isMissingBookingKeyColumn", () => {
  it("matches Prisma/Postgres missing-column errors", () => {
    assert.equal(
      isMissingBookingKeyColumn(
        new Error(
          'The column `Appointment.clientBookingKey` does not exist in the current database.',
        ),
      ),
      true,
    );
    assert.equal(
      isMissingBookingKeyColumn(
        new Error('column "clientBookingKey" of relation "Appointment" does not exist'),
      ),
      true,
    );
  });

  it("ignores unrelated errors", () => {
    assert.equal(isMissingBookingKeyColumn(new Error("P2002 unique")), false);
    assert.equal(isMissingBookingKeyColumn(new Error("connection reset")), false);
    assert.equal(isMissingBookingKeyColumn(null), false);
  });
});
