import { z } from "zod";
import {
  CHORE_FREQUENCIES,
  DEFAULT_HOUSEHOLD_TIMEZONE,
  DomainError,
  addDaysToIsoDate,
  assertValidIanaTimezone,
  getMonthPeriodBounds,
  isValidIsoDateString,
  type ChoreStatus,
} from "@/domain";
import {
  CHORE_ASSIGNMENT_NOTES_MAX,
  CHORE_DESCRIPTION_MAX,
  CHORE_DUE_SOON_HOURS,
  CHORE_MAX_PAGE,
  CHORE_TABS,
  CHORE_TITLE_MAX,
  CHORE_TITLE_MIN,
  CHORE_UPCOMING_QUICK_FILTERS,
  DEFAULT_CHORE_DUE_TIME,
  type ChoreTab,
  type ChoreUpcomingQuickFilter,
} from "./constants";
import type { ChoreFieldErrors, ChoreFieldName } from "./errors";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME_HM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const YEAR_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const MS_PER_HOUR = 60 * 60 * 1000;

const uuidSchema = z.uuid({ error: "Identitas data tidak valid." });

export const createChoreTemplateSchema = z.object({
  householdId: uuidSchema,
  title: z
    .string()
    .trim()
    .min(
      CHORE_TITLE_MIN,
      `Judul tugas minimal ${CHORE_TITLE_MIN} karakter.`
    )
    .max(
      CHORE_TITLE_MAX,
      `Judul tugas maksimal ${CHORE_TITLE_MAX} karakter.`
    ),
  description: z
    .string()
    .trim()
    .max(
      CHORE_DESCRIPTION_MAX,
      `Deskripsi maksimal ${CHORE_DESCRIPTION_MAX} karakter.`
    )
    .transform((v) => (v === "" ? null : v)),
  frequency: z.enum(CHORE_FREQUENCIES, {
    error: "Pilih frekuensi tugas yang valid.",
  }),
});

export const updateChoreTemplateSchema = createChoreTemplateSchema.extend({
  choreId: uuidSchema,
  isActive: z.boolean(),
});

export const deleteChoreTemplateSchema = z.object({
  householdId: uuidSchema,
  choreId: uuidSchema,
});

export const scheduleChoreAssignmentSchema = z.object({
  householdId: uuidSchema,
  choreId: z.uuid({ error: "Pilih tugas master aktif yang valid." }),
  assignedTo: z.uuid({ error: "Pilih anggota aktif kelompok kos." }),
  scheduledDate: z
    .string()
    .trim()
    .refine((v) => isValidIsoDateString(v), "Pilih tanggal jadwal yang valid."),
  dueTime: z
    .string()
    .trim()
    .default(DEFAULT_CHORE_DUE_TIME)
    .refine(
      (v) => TIME_HM_REGEX.test(v),
      "Gunakan format batas waktu JJ:MM yang valid (00:00–23:59)."
    ),
  notes: z
    .string()
    .trim()
    .max(
      CHORE_ASSIGNMENT_NOTES_MAX,
      `Catatan maksimal ${CHORE_ASSIGNMENT_NOTES_MAX} karakter.`
    )
    .transform((v) => (v === "" ? null : v)),
});

export const completeChoreAssignmentSchema = z.object({
  householdId: uuidSchema,
  assignmentId: uuidSchema,
  notes: z
    .string()
    .trim()
    .max(
      CHORE_ASSIGNMENT_NOTES_MAX,
      `Catatan penyelesaian maksimal ${CHORE_ASSIGNMENT_NOTES_MAX} karakter.`
    )
    .transform((v) => (v === "" ? null : v)),
});

export const deleteChoreAssignmentSchema = z.object({
  householdId: uuidSchema,
  assignmentId: uuidSchema,
});

const CHORE_FIELD_NAMES = new Set<ChoreFieldName>([
  "title",
  "description",
  "frequency",
  "isActive",
  "choreId",
  "assignedTo",
  "scheduledDate",
  "dueTime",
  "notes",
]);

export function extractChoreFieldErrors(
  issues: readonly z.core.$ZodIssue[]
): ChoreFieldErrors {
  const fieldErrors: ChoreFieldErrors = {};
  for (const issue of issues) {
    const key = issue.path[0];
    if (
      typeof key === "string" &&
      CHORE_FIELD_NAMES.has(key as ChoreFieldName) &&
      !(key in fieldErrors)
    ) {
      fieldErrors[key as ChoreFieldName] = issue.message;
    }
  }
  return fieldErrors;
}

function getTimezoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));

  const getNum = (type: Intl.DateTimeFormatPartTypes): number => {
    const raw = parts.find((p) => p.type === type)?.value ?? "0";
    return Number(raw);
  };

  const hourRaw = getNum("hour");
  const normalizedHour = hourRaw === 24 ? 0 : hourRaw;
  const localAsUtc = Date.UTC(
    getNum("year"),
    getNum("month") - 1,
    getNum("day"),
    normalizedHour,
    getNum("minute"),
    getNum("second")
  );
  return localAsUtc - utcMs;
}

/**
 * Mengonversi tanggal lokal (`YYYY-MM-DD`) + jam (`HH:mm`) pada zona waktu
 * household menjadi timestamp UTC ISO (`TIMESTAMPTZ`) secara deterministik
 * tanpa bergantung pada zona waktu server/OS host.
 */
export function buildChoreDueAtIsoInTimezone(
  scheduledDate: string,
  dueTimeHm: string = DEFAULT_CHORE_DUE_TIME,
  timeZone: string = DEFAULT_HOUSEHOLD_TIMEZONE
): string {
  if (!isValidIsoDateString(scheduledDate)) {
    throw new DomainError(
      "INVALID_DATE_FORMAT",
      `Format tanggal jadwal tidak valid: "${scheduledDate}".`
    );
  }
  const timeMatch = TIME_HM_REGEX.exec(dueTimeHm.trim());
  if (!timeMatch || !timeMatch[1] || !timeMatch[2]) {
    throw new DomainError(
      "INVALID_DATE_FORMAT",
      `INVALID_TIME_FORMAT: "${dueTimeHm}".`
    );
  }
  const validTz = assertValidIanaTimezone(timeZone);
  const [yStr, mStr, dStr] = scheduledDate.split("-");
  const localEpochAsUtc = Date.UTC(
    Number(yStr),
    Number(mStr) - 1,
    Number(dStr),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
    0,
    0
  );

  // Two-pass offset correction handles DST boundaries cleanly.
  const firstOffset = getTimezoneOffsetMs(localEpochAsUtc, validTz);
  const firstGuess = localEpochAsUtc - firstOffset;
  const secondOffset = getTimezoneOffsetMs(firstGuess, validTz);
  return new Date(localEpochAsUtc - secondOffset).toISOString();
}

/**
 * Menghitung rentang `[startIso, endExclusiveIso)` untuk filter riwayat bulan
 * `YYYY-MM` menurut zona waktu kelompok kos.
 */
export function getMonthUtcRangeInTimezone(
  yearMonth: string,
  timeZone: string = DEFAULT_HOUSEHOLD_TIMEZONE
): { startIso: string; endExclusiveIso: string } {
  const { startDate, endDate } = getMonthPeriodBounds(yearMonth);
  const nextMonthStartDate = addDaysToIsoDate(endDate, 1);
  return {
    startIso: buildChoreDueAtIsoInTimezone(startDate, "00:00", timeZone),
    endExclusiveIso: buildChoreDueAtIsoInTimezone(
      nextMonthStartDate,
      "00:00",
      timeZone
    ),
  };
}

export type ChoreUrgencyKind = "completed" | "overdue" | "due_soon" | "upcoming";

export function classifyChoreAssignmentUrgency(input: {
  status: ChoreStatus;
  dueAtIso: string;
  now?: Date;
}): {
  kind: ChoreUrgencyKind;
  isOverdue: boolean;
  isDueSoon: boolean;
} {
  if (input.status === "completed") {
    return { kind: "completed", isOverdue: false, isDueSoon: false };
  }
  const dueMs = Date.parse(input.dueAtIso);
  const nowMs = (input.now ?? new Date()).getTime();
  if (Number.isNaN(dueMs)) {
    return { kind: "upcoming", isOverdue: false, isDueSoon: false };
  }
  if (dueMs < nowMs) {
    return { kind: "overdue", isOverdue: true, isDueSoon: false };
  }
  if (dueMs - nowMs <= CHORE_DUE_SOON_HOURS * MS_PER_HOUR) {
    return { kind: "due_soon", isOverdue: false, isDueSoon: true };
  }
  return { kind: "upcoming", isOverdue: false, isDueSoon: false };
}

export interface ParsedChoresQueryParams {
  tab: ChoreTab;
  filter: ChoreUpcomingQuickFilter;
  member: string;
  month: string;
  page: number;
  hasActiveUpcomingFilters: boolean;
  hasActiveHistoryFilters: boolean;
}

function readFirstParam(
  value: string | string[] | undefined
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function parseChoresPageQueryParams(
  raw: Record<string, string | string[] | undefined>
): ParsedChoresQueryParams {
  const rawTab = readFirstParam(raw.tab)?.trim() ?? "";
  const tab: ChoreTab = (CHORE_TABS as readonly string[]).includes(rawTab)
    ? (rawTab as ChoreTab)
    : "upcoming";

  const rawFilter = readFirstParam(raw.filter)?.trim() ?? "";
  const filter: ChoreUpcomingQuickFilter = (
    CHORE_UPCOMING_QUICK_FILTERS as readonly string[]
  ).includes(rawFilter)
    ? (rawFilter as ChoreUpcomingQuickFilter)
    : "all";

  const rawMember = readFirstParam(raw.member)?.trim() ?? "";
  const member = UUID_REGEX.test(rawMember) ? rawMember : "";

  const rawMonth = readFirstParam(raw.month)?.trim() ?? "";
  const month = YEAR_MONTH_REGEX.test(rawMonth) ? rawMonth : "";

  const rawPage = Number(readFirstParam(raw.page) ?? "1");
  const page =
    Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= CHORE_MAX_PAGE
      ? rawPage
      : 1;

  return {
    tab,
    filter,
    member,
    month,
    page,
    hasActiveUpcomingFilters: filter !== "all" || member !== "",
    hasActiveHistoryFilters: member !== "" || month !== "",
  };
}
