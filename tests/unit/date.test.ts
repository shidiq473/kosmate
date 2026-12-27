import { describe, expect, it } from "vitest";
import {
  DomainError,
  assertValidAccountingDate,
  canSendSettlementReminder,
  formatDateId,
  getMonthPeriodBounds,
  getTodayDateInTimezone,
  isIsoDateInMonth,
  isPendingSettlementStale,
  isValidIanaTimezone,
  isValidIsoDateString,
} from "@/domain";

describe("date & timezone utilities", () => {
  it("handles Asia/Jakarta midnight boundary separately from UTC", () => {
    // 2026-12-31T16:45:00Z === 2026-12-31 23:45 WIB
    const lateNightWib = new Date("2026-12-31T16:45:00.000Z");
    expect(getTodayDateInTimezone("Asia/Jakarta", lateNightWib)).toBe(
      "2026-12-31"
    );

    // 2026-12-31T17:15:00Z === 2027-01-01 00:15 WIB
    const earlyMorningWib = new Date("2026-12-31T17:15:00.000Z");
    expect(getTodayDateInTimezone("Asia/Jakarta", earlyMorningWib)).toBe(
      "2027-01-01"
    );
    expect(isIsoDateInMonth("2026-12-31", "2026-12")).toBe(true);
    expect(isIsoDateInMonth("2027-01-01", "2026-12")).toBe(false);
  });

  it("validates IANA timezones and calendar dates including leap years", () => {
    expect(isValidIanaTimezone("Asia/Jakarta")).toBe(true);
    expect(isValidIanaTimezone("Asia/Makassar")).toBe(true);
    expect(isValidIanaTimezone("Invalid/Zone")).toBe(false);

    expect(isValidIsoDateString("2024-02-29")).toBe(true); // leap year
    expect(isValidIsoDateString("2026-02-29")).toBe(false);
    expect(isValidIsoDateString("2026-13-01")).toBe(false);

    expect(getMonthPeriodBounds("2024-02")).toEqual({
      yearMonth: "2024-02",
      startDate: "2024-02-01",
      endDate: "2024-02-29",
    });
  });

  it("enforces accounting date <= today + 1 day in household timezone", () => {
    const now = new Date("2026-12-26T08:00:00.000Z"); // 15:00 WIB
    expect(() =>
      assertValidAccountingDate("2026-12-27", "Asia/Jakarta", now)
    ).not.toThrow();
    expect(() =>
      assertValidAccountingDate("2026-12-28", "Asia/Jakarta", now)
    ).toThrowError(
      expect.objectContaining({ code: "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE" })
    );
    expect(() =>
      assertValidAccountingDate("2026-02-30", "Asia/Jakarta", now)
    ).toThrow(DomainError);
  });

  it("FIN-13: evaluates > 72h pending stale threshold and 24h reminder cooldown", () => {
    const now = new Date("2026-12-26T12:00:00.000Z");
    const exactly72hAgo = new Date("2026-12-23T12:00:00.000Z");
    const justOver72hAgo = new Date("2026-12-23T11:59:59.000Z");

    expect(isPendingSettlementStale(exactly72hAgo, now)).toBe(false);
    expect(isPendingSettlementStale(justOver72hAgo, now)).toBe(true);

    expect(canSendSettlementReminder(null, now)).toBe(true);
    expect(
      canSendSettlementReminder("2026-12-25T12:00:01.000Z", now)
    ).toBe(false);
    expect(
      canSendSettlementReminder("2026-12-25T12:00:00.000Z", now)
    ).toBe(true);
  });

  it("formats ISO dates cleanly in Bahasa Indonesia", () => {
    expect(formatDateId("2026-12-26", "long")).toContain("2026");
    expect(formatDateId("2026-12-26", "short")).toContain("26");
  });
});
