// @vitest-environment node
import { expect, it } from "vitest";
import {
  addCalendarDays,
  businessDate,
  dateFilterEnd,
  dateFilterStart,
  dayStartISO,
  monthBounds,
  nextDayStartISO,
} from "./business-date";
it("uses the shop date rather than the server date near UTC midnight", () => {
  expect(businessDate(new Date("2026-12-02T01:00:00Z"))).toBe("2026-12-01");
  expect(dayStartISO("2026-12-01")).toBe("2026-12-01T03:00:00.000Z");
  expect(dateFilterEnd("2026-12-01")).toBe("2026-12-02T03:00:00.000Z");
});
it("uses exclusive next-month boundaries including December and leap years", () => {
  expect(monthBounds(new Date("2026-12-15T12:00:00Z"))).toEqual({
    start: "2026-12-01T03:00:00.000Z",
    end: "2027-01-01T03:00:00.000Z",
  });
  expect(addCalendarDays("2024-02-28", 1)).toBe("2024-02-29");
});
it("supports daylight-saving days without assuming 24 hours or a valid midnight", () => {
  expect(
    Date.parse(nextDayStartISO("2026-03-08", "America/New_York")) -
      Date.parse(dayStartISO("2026-03-08", "America/New_York")),
  ).toBe(23 * 3600000);
  expect(dayStartISO("2018-11-04", "America/Sao_Paulo")).toBe("2018-11-04T03:00:00.000Z");
});
it("rejects malformed dates and timestamp inputs without an explicit offset", () => {
  for (const value of ["2026-02-30", "not-a-date", "2026-12-01T15:00:00"])
    expect(() => dateFilterStart(value)).toThrow();
  expect(dateFilterStart("2026-12-01T12:00:00-03:00")).toBe("2026-12-01T15:00:00.000Z");
});
