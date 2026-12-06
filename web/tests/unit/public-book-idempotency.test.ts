import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { publicBookSchema } from "@/modules/scheduling/service";

describe("publicBookSchema clientBookingKey", () => {
  const base = {
    appointmentTypeId: "type_1",
    practitionerId: "prac_1",
    startsAt: "2026-12-10T10:00:00.000Z",
    patient: {
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.com",
    },
    intake: { privacyConsent: true as const },
  };

  it("accepts a UUID clientBookingKey", () => {
    const q = publicBookSchema.parse({
      ...base,
      clientBookingKey: "550e8400-e29b-41d4-a716-446655440000",
    });
    assert.equal(q.clientBookingKey, "550e8400-e29b-41d4-a716-446655440000");
  });

  it("rejects a non-UUID clientBookingKey", () => {
    assert.throws(() =>
      publicBookSchema.parse({
        ...base,
        clientBookingKey: "not-a-uuid",
      }),
    );
  });

  it("allows omitting clientBookingKey", () => {
    const q = publicBookSchema.parse(base);
    assert.equal(q.clientBookingKey, undefined);
  });
});
