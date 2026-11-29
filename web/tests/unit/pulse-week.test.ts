import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addClinicCalendarDays,
  clinicDateKey,
  clinicDayOfWeek,
  startOfClinicWeek,
} from "@/modules/scheduling/clinic-time";
import { pulseHrefForRole, pulseLinksPayload } from "@/modules/ops/pulse-links";

describe("practice pulse clinic week", () => {
  it("starts Monday in Europe/London across a BST weekend", () => {
    // Sunday 14 June 2026 23:30 UTC = Monday 15 June 00:30 BST
    const justIntoMondayBst = new Date("2026-06-14T23:30:00.000Z");
    assert.equal(clinicDateKey(justIntoMondayBst, "Europe/London"), "2026-06-15");
    const weekStart = startOfClinicWeek(justIntoMondayBst, "Europe/London");
    assert.equal(clinicDateKey(weekStart, "Europe/London"), "2026-06-15");
    assert.equal(clinicDayOfWeek(weekStart, "Europe/London"), 1);

    const weekEnd = addClinicCalendarDays(weekStart, 7, "Europe/London");
    assert.equal(clinicDateKey(weekEnd, "Europe/London"), "2026-06-22");
  });

  it("exposes a finance deep-link for owners only", () => {
    const links = pulseLinksPayload();
    assert.equal(links.finance, "/app/finance");
    assert.equal(
      pulseHrefForRole("finance", "OWNER", links.finance),
      "/app/finance",
    );
    assert.equal(
      pulseHrefForRole("finance", "RECEPTION", links.finance),
      "/app/money?status=unpaid",
    );
  });
});
