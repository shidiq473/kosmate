/**
 * KosMate Pure Date & Timezone Utilities.
 * Tanggal akuntansi disimpan sebagai DATE (YYYY-MM-DD) menurut households.timezone,
 * terpisah dari timestamp audit UTC (TIMESTAMPTZ).
 */

import {
  DEFAULT_HOUSEHOLD_TIMEZONE,
  DomainError,
  MAX_FUTURE_ACCOUNTING_DAYS,
  PENDING_SETTLEMENT_STALE_HOURS,
  SETTLEMENT_REMIND_COOLDOWN_HOURS,
} from "./constants";

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const YEAR_MONTH_REGEX = /^(\d{4})-(\d{2})$/;
const MS_PER_HOUR = 60 * 60 * 1000;

export function isValidIanaTimezone(timezone: string): boolean {
  const trimmed = timezone.trim();
  if (trimmed.length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function assertValidIanaTimezone(timezone: string): string {
  const trimmed = timezone.trim();
  if (!isValidIanaTimezone(trimmed)) {
    throw new DomainError(
      "INVALID_TIMEZONE",
      `Zona waktu IANA tidak valid: "${timezone}".`
    );
  }
  return trimmed;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getDaysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

export function isValidIsoDateString(value: string): boolean {
  const match = ISO_DATE_REGEX.exec(value);
  if (!match || !match[1] || !match[2] || !match[3]) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  const maxDay = getDaysInMonth(year, month);
  return day >= 1 && day <= maxDay;
}

export function getTodayDateInTimezone(
  timezone: string = DEFAULT_HOUSEHOLD_TIMEZONE,
  now: Date = new Date()
): string {
  const validTz = assertValidIanaTimezone(timezone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: validTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    throw new DomainError(
      "INVALID_DATE_FORMAT",
      "Gagal mengonversi tanggal saat ini ke zona waktu tujuan."
    );
  }
  return `${year}-${month}-${day}`;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  if (!isValidIsoDateString(isoDate)) {
    throw new DomainError(
      "INVALID_DATE_FORMAT",
      `Format tanggal tidak valid: "${isoDate}". Gunakan YYYY-MM-DD.`
    );
  }
  const [yearStr, monthStr, dayStr] = isoDate.split("-");
  const utcDate = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr))
  );
  utcDate.setUTCDate(utcDate.getUTCDate() + days);

  const y = String(utcDate.getUTCFullYear()).padStart(4, "0");
  const m = String(utcDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utcDate.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function assertValidAccountingDate(
  isoDate: string,
  timezone: string = DEFAULT_HOUSEHOLD_TIMEZONE,
  now: Date = new Date()
): void {
  if (!isValidIsoDateString(isoDate)) {
    throw new DomainError(
      "INVALID_DATE_FORMAT",
      `Format tanggal transaksi tidak valid: "${isoDate}". Gunakan YYYY-MM-DD.`
    );
  }
  const todayInTz = getTodayDateInTimezone(timezone, now);
  const maxAllowed = addDaysToIsoDate(todayInTz, MAX_FUTURE_ACCOUNTING_DAYS);
  if (isoDate > maxAllowed) {
    throw new DomainError(
      "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE",
      `Tanggal transaksi tidak boleh melampaui ${maxAllowed}.`
    );
  }
}

export function getMonthPeriodBounds(yearMonth: string): {
  yearMonth: string;
  startDate: string;
  endDate: string;
} {
  const match = YEAR_MONTH_REGEX.exec(yearMonth);
  if (!match || !match[1] || !match[2]) {
    throw new DomainError(
      "INVALID_MONTH_FORMAT",
      `Format periode bulan tidak valid: "${yearMonth}". Gunakan YYYY-MM.`
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new DomainError(
      "INVALID_MONTH_FORMAT",
      `Bulan tidak valid pada periode "${yearMonth}".`
    );
  }
  const lastDay = String(getDaysInMonth(year, month)).padStart(2, "0");
  return {
    yearMonth,
    startDate: `${match[1]}-${match[2]}-01`,
    endDate: `${match[1]}-${match[2]}-${lastDay}`,
  };
}

export function isIsoDateInMonth(isoDate: string, yearMonth: string): boolean {
  if (!isValidIsoDateString(isoDate)) return false;
  const { startDate, endDate } = getMonthPeriodBounds(yearMonth);
  return isoDate >= startDate && isoDate <= endDate;
}

export function isPendingSettlementStale(
  createdAt: string | Date,
  now: Date = new Date()
): boolean {
  const createdMs =
    createdAt instanceof Date ? createdAt.getTime() : Date.parse(createdAt);
  if (Number.isNaN(createdMs)) return false;
  return now.getTime() - createdMs > PENDING_SETTLEMENT_STALE_HOURS * MS_PER_HOUR;
}

export function canSendSettlementReminder(
  lastRemindedAt: string | Date | null,
  now: Date = new Date()
): boolean {
  if (lastRemindedAt === null) return true;
  const lastMs =
    lastRemindedAt instanceof Date
      ? lastRemindedAt.getTime()
      : Date.parse(lastRemindedAt);
  if (Number.isNaN(lastMs)) return false;
  return now.getTime() - lastMs >= SETTLEMENT_REMIND_COOLDOWN_HOURS * MS_PER_HOUR;
}

export function formatDateId(
  isoDate: string,
  style: "short" | "medium" | "long" = "medium"
): string {
  if (!isValidIsoDateString(isoDate)) {
    throw new DomainError(
      "INVALID_DATE_FORMAT",
      `Format tanggal tidak valid: "${isoDate}".`
    );
  }
  const [yearStr, monthStr, dayStr] = isoDate.split("-");
  const utcDate = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr))
  );
  const monthFormat: "2-digit" | "short" | "long" =
    style === "short" ? "2-digit" : style === "long" ? "long" : "short";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "UTC",
    day: "numeric",
    month: monthFormat,
    year: "numeric",
  }).format(utcDate);
}
