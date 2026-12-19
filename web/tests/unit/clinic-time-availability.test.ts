import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addClinicCalendarDays,
  clinicDateKey,
  clinicDayOfWeek,
  clinicLocalDateTime,
  clinicMinutesFromMidnight,
  startOfClinicDay,
  startOfClinicWeek,
} from "../../src/modules/scheduling/clinic-time";
import { isWindowAvailable } from "../../src/modules/scheduling/availability";

const TZ = "Europe/London";

/** Austin-style hours: Mon/Tue/Thu/Fri 09:00–18:00, Sat 09:00–17:30 */
const RULES = [
  { dayOfWeek: 1, startMinute: 9 * 60, endMinute: 18 * 60 },
  { dayOfWeek: 2, startMinute: 9 * 60, endMinute: 18 * 60 },
  { dayOfWeek: 4, startMinute: 9 * 60, endMinute: 18 * 60 },
  { dayOfWeek: 5, startMinute: 9 * 60, endMinute: 18 * 60 },
  { dayOfWeek: 6, startMinute: 9 * 60, endMinute: 17 * 60 + 30 },
];

describe("clinic-time helpers (Europe/London BST)", () => {
  it("maps 09:00 London in October to 08:00 UTC", () => {
    const utc = clinicLocalDateTime("2026-10-20", 9 * 60, TZ);
    assert.equal(utc.toISOString(), "2026-10-20T08:00:00.000Z");
  });

  it("reads clinic-local minutes from a UTC instant", () => {
    const londonNine = new Date("2026-10-20T08:00:00.000Z");
    assert.equal(clinicMinutesFromMidnight(londonNine, TZ), 9 * 60);
    assert.equal(clinicDateKey(londonNine, TZ), "2026-10-20");
    assert.equal(clinicDayOfWeek(londonNine, TZ), 2); // Tuesday
  });

  it("keeps wall-clock 10:00 across UK spring DST when adding 7 days", () => {
    // 2026-03-22 10:00 GMT → +7 days lands after clocks spring forward (29 Mar)
    const first = clinicLocalDateTime("2026-03-22", 10 * 60, TZ);
    const next = addClinicCalendarDays(first, 7, TZ);
    assert.equal(clinicDateKey(next, TZ), "2026-03-29");
    assert.equal(clinicMinutesFromMidnight(next, TZ), 10 * 60);
    // Raw ms +7d would still be 10:00 GMT = 11:00 BST
    const naive = new Date(first.getTime() + 7 * 24 * 60 * 60_000);
    assert.equal(clinicMinutesFromMidnight(naive, TZ), 11 * 60);
  });

  it("startOfClinicDay is midnight even when the instant is afternoon", () => {
    const afternoon = clinicLocalDateTime("2026-11-17", 15 * 60, TZ);
    const start = startOfClinicDay(afternoon, TZ);
    assert.equal(clinicDateKey(start, TZ), "2026-11-17");
    assert.equal(clinicMinutesFromMidnight(start, TZ), 0);
    assert.equal(start.toISOString(), "2026-11-17T00:00:00.000Z");
  });

  it("startOfClinicWeek is Monday 00:00 for a Wednesday afternoon", () => {
    const wed = clinicLocalDateTime("2026-11-18", 14 * 60, TZ);
    const monday = startOfClinicWeek(wed, TZ);
    assert.equal(clinicDateKey(monday, TZ), "2026-11-16");
    assert.equal(clinicDayOfWeek(monday, TZ), 1);
    assert.equal(clinicMinutesFromMidnight(monday, TZ), 0);
  });

  it("startOfClinicWeek treats Sunday as end of the Mon–Sun week", () => {
    const sun = clinicLocalDateTime("2026-11-22", 10 * 60, TZ);
    const monday = startOfClinicWeek(sun, TZ);
    assert.equal(clinicDateKey(monday, TZ), "2026-11-16");
  });
});

describe("isWindowAvailable clinic timezone", () => {
  it("allows Tuesday 09:00 London (08:00Z) inside 09:00–18:00 rules", () => {
    const startsAt = new Date("2026-10-20T08:00:00.000Z");
    const startMinute = clinicMinutesFromMidnight(startsAt, TZ);
    const endMinute = startMinute + 30;
    assert.equal(
      isWindowAvailable({
        day: startsAt,
        startMinute,
        endMinute,
        rules: RULES,
        exceptions: [],
        timeZone: TZ,
      }),
      true,
    );
  });

  it("rejects Tuesday 08:00 London (07:00Z) before hours start", () => {
    const startsAt = new Date("2026-10-20T07:00:00.000Z");
    const startMinute = clinicMinutesFromMidnight(startsAt, TZ);
    assert.equal(
      isWindowAvailable({
        day: startsAt,
        startMinute,
        endMinute: startMinute + 30,
        rules: RULES,
        exceptions: [],
        timeZone: TZ,
      }),
      false,
    );
  });

  it("rejects Wednesday when no Wednesday rule exists", () => {
    const startsAt = new Date("2026-10-21T08:00:00.000Z"); // Wed 09:00 London
    const startMinute = clinicMinutesFromMidnight(startsAt, TZ);
    assert.equal(clinicDayOfWeek(startsAt, TZ), 3);
    assert.equal(
      isWindowAvailable({
        day: startsAt,
        startMinute,
        endMinute: startMinute + 30,
        rules: RULES,
        exceptions: [],
        timeZone: TZ,
      }),
      false,
    );
  });

  it("after UK clocks change, London 09:00 is 09:00Z", () => {
    // First Sunday after 25 Oct 2026 — GMT
    const startsAt = new Date("2026-10-27T09:00:00.000Z"); // Tue
    assert.equal(clinicDateKey(startsAt, TZ), "2026-10-27");
    assert.equal(clinicMinutesFromMidnight(startsAt, TZ), 9 * 60);
    assert.equal(clinicDayOfWeek(startsAt, TZ), 2);
    assert.equal(
      isWindowAvailable({
        day: startsAt,
        startMinute: 9 * 60,
        endMinute: 9 * 60 + 30,
        rules: RULES,
        exceptions: [],
        timeZone: TZ,
      }),
      true,
    );
  });

  it("full-day block (null minutes) rejects every hour inside open hours", () => {
    const startsAt = new Date("2026-10-20T08:00:00.000Z"); // Tue 09:00 London
    const startMinute = clinicMinutesFromMidnight(startsAt, TZ);
    assert.equal(
      isWindowAvailable({
        day: startsAt,
        startMinute,
        endMinute: startMinute + 40,
        rules: RULES,
        exceptions: [
          {
            date: new Date("2026-10-20T00:00:00.000Z"),
            isAvailable: false,
            startMinute: null,
            endMinute: null,
          },
        ],
        timeZone: TZ,
      }),
      false,
    );
  });

  it("full-day block still applies to evening open hours (19:00 London)", () => {
    const eveningRules = [
      { dayOfWeek: 2, startMinute: 9 * 60, endMinute: 20 * 60 },
    ];
    const startsAt = new Date("2026-10-20T18:00:00.000Z"); // Tue 19:00 BST
    assert.equal(clinicMinutesFromMidnight(startsAt, TZ), 19 * 60);
    assert.equal(
      isWindowAvailable({
        day: startsAt,
        startMinute: 19 * 60,
        endMinute: 19 * 60 + 30,
        rules: eveningRules,
        exceptions: [
          {
            date: new Date("2026-10-20T00:00:00.000Z"),
            isAvailable: false,
            startMinute: null,
            endMinute: null,
          },
        ],
        timeZone: TZ,
      }),
      false,
    );
  });

  it("midnight-ending window still overlaps a full-day block", () => {
    assert.equal(
      isWindowAvailable({
        day: new Date("2026-10-20T22:30:00.000Z"),
        startMinute: 23 * 60 + 30,
        endMinute: 0,
        rules: [{ dayOfWeek: 2, startMinute: 0, endMinute: 24 * 60 }],
        exceptions: [
          {
            date: new Date("2026-10-20T00:00:00.000Z"),
            isAvailable: false,
            startMinute: null,
            endMinute: null,
          },
        ],
        timeZone: TZ,
      }),
      false,
    );
  });

  it("calendar cell hour matches clinic-local wall time (not browser TZ)", () => {
    const londonNine = new Date("2026-10-20T08:00:00.000Z");
    const day = clinicLocalDateTime("2026-10-20", 0, TZ);
    const hour = Math.floor(clinicMinutesFromMidnight(londonNine, TZ) / 60);
    assert.equal(clinicDateKey(londonNine, TZ), clinicDateKey(day, TZ));
    assert.equal(hour, 9);
  });
});
