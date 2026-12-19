import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  appointmentOccupiesSlot,
  blockCoversHour,
  calendarEventStatusClass,
  diaryHoursFromRules,
  humanStatusLabel,
  isHourWithinRules,
  quarterMinuteFromCellRatio,
  rulesForPractitioner,
  snapQuarterMinute,
} from "../../src/modules/scheduling/calendar-ui";

describe("appointmentOccupiesSlot", () => {
  it("treats booked and completed as occupying", () => {
    assert.equal(appointmentOccupiesSlot("BOOKED"), true);
    assert.equal(appointmentOccupiesSlot("COMPLETED"), true);
    assert.equal(appointmentOccupiesSlot("CONFIRMED"), true);
  });

  it("frees cancelled and no-show slots", () => {
    assert.equal(appointmentOccupiesSlot("CANCELLED"), false);
    assert.equal(appointmentOccupiesSlot("NO_SHOW"), false);
  });
});

describe("15-minute drag snap", () => {
  it("snaps minute-of-hour to :00/:15/:30/:45", () => {
    assert.equal(snapQuarterMinute(0), 0);
    assert.equal(snapQuarterMinute(7), 0);
    assert.equal(snapQuarterMinute(8), 15);
    assert.equal(snapQuarterMinute(22), 15);
    assert.equal(snapQuarterMinute(23), 30);
    assert.equal(snapQuarterMinute(37), 30);
    assert.equal(snapQuarterMinute(38), 45);
    assert.equal(snapQuarterMinute(52), 45);
    assert.equal(snapQuarterMinute(59), 45);
  });

  it("maps hour-cell vertical ratio to quarter bands", () => {
    assert.equal(quarterMinuteFromCellRatio(0), 0);
    assert.equal(quarterMinuteFromCellRatio(0.24), 0);
    assert.equal(quarterMinuteFromCellRatio(0.25), 15);
    assert.equal(quarterMinuteFromCellRatio(0.49), 15);
    assert.equal(quarterMinuteFromCellRatio(0.5), 30);
    assert.equal(quarterMinuteFromCellRatio(0.74), 30);
    assert.equal(quarterMinuteFromCellRatio(0.75), 45);
    assert.equal(quarterMinuteFromCellRatio(0.99), 45);
  });
});

describe("calendarEventStatusClass", () => {
  it("maps booked, no-show, and completed to distinct classes", () => {
    assert.equal(calendarEventStatusClass("BOOKED"), "status-booked");
    assert.equal(calendarEventStatusClass("NO_SHOW"), "status-no_show");
    assert.equal(calendarEventStatusClass("COMPLETED"), "status-completed");
  });
});

describe("humanStatusLabel", () => {
  it("formats status for display", () => {
    assert.equal(humanStatusLabel("NO_SHOW"), "No-show");
    assert.equal(humanStatusLabel("COMPLETED"), "Completed");
    assert.equal(humanStatusLabel("BOOKED"), "Booked");
  });
});

/** Austin-style: Mon/Tue/Thu/Fri 09–18, Sat 09–17:30 — no Wednesday */
const AUSTIN_RULES = [
  { dayOfWeek: 1, startMinute: 9 * 60, endMinute: 18 * 60 },
  { dayOfWeek: 2, startMinute: 9 * 60, endMinute: 18 * 60 },
  { dayOfWeek: 4, startMinute: 9 * 60, endMinute: 18 * 60 },
  { dayOfWeek: 5, startMinute: 9 * 60, endMinute: 18 * 60 },
  { dayOfWeek: 6, startMinute: 9 * 60, endMinute: 17 * 60 + 30 },
];

describe("open hours → calendar closed cells", () => {
  it("marks Tuesday 09:00 open and 08:00 closed", () => {
    assert.equal(isHourWithinRules(2, 9, AUSTIN_RULES), true);
    assert.equal(isHourWithinRules(2, 8, AUSTIN_RULES), false);
  });

  it("marks Wednesday fully closed when no rule exists", () => {
    for (const hour of [8, 9, 12, 17]) {
      assert.equal(isHourWithinRules(3, hour, AUSTIN_RULES), false);
    }
  });

  it("falls back to Mon–Fri 08–18 when no rules saved", () => {
    const rules = rulesForPractitioner([]);
    assert.equal(isHourWithinRules(1, 8, rules), true);
    assert.equal(isHourWithinRules(0, 10, rules), false); // Sunday
  });

  it("builds diary hour labels from open hours", () => {
    const hours = diaryHoursFromRules([AUSTIN_RULES]);
    assert.equal(hours[0], 8); // padded to include common early hour
    assert.ok(hours.includes(9));
    assert.ok(hours.includes(17));
    assert.equal(hours.includes(18), false);
  });
});

describe("blockCoversHour", () => {
  const allDay = {
    date: "2026-12-22T00:00:00.000Z",
    startMinute: null,
    endMinute: null,
  };

  it("covers every hour for a full-day block, including evenings", () => {
    assert.equal(blockCoversHour(allDay, "2026-12-22", 7), true);
    assert.equal(blockCoversHour(allDay, "2026-12-22", 9), true);
    assert.equal(blockCoversHour(allDay, "2026-12-22", 18), true);
    assert.equal(blockCoversHour(allDay, "2026-12-22", 19), true);
    assert.equal(blockCoversHour(allDay, "2026-12-23", 10), false);
  });

  it("covers only the timed window for a partial block", () => {
    const lunch = {
      date: "2026-12-22",
      startMinute: 12 * 60,
      endMinute: 13 * 60,
    };
    assert.equal(blockCoversHour(lunch, "2026-12-22", 11), false);
    assert.equal(blockCoversHour(lunch, "2026-12-22", 12), true);
    assert.equal(blockCoversHour(lunch, "2026-12-22", 13), false);
  });
});
