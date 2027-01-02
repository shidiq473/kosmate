import {
  DEFAULT_HOUSEHOLD_TIMEZONE,
  SUPPORTED_INDONESIAN_TIMEZONES,
} from "@/domain";

export const HOUSEHOLD_NAME_MIN = 2;
export const HOUSEHOLD_NAME_MAX = 100;
export const HOUSEHOLD_ADDRESS_MAX = 300;
export const HOUSEHOLD_DESCRIPTION_MAX = 500;
export const HOUSEHOLD_TIMEZONE_MIN = 3;
export const HOUSEHOLD_TIMEZONE_MAX = 64;

export const RECENT_HOUSEHOLD_DEDUP_WINDOW_MS = 60_000;
export const HOUSEHOLD_IDEMPOTENCY_TTL_MS = 10 * 60_000;
export const HOUSEHOLD_IDEMPOTENCY_MAX_ENTRIES = 500;

export const ONBOARDING_ROUTE_PATH = "/onboarding";
export const JOIN_ROUTE_PATH = "/join";
export const DASHBOARD_ENTRY_ROUTE_PATH = "/dashboard";

export const ALLOWED_HOUSEHOLD_SUBPATHS = [
  "",
  "/members",
  "/expenses",
  "/settlements",
  "/chores",
  "/settings",
] as const;
export type AllowedHouseholdSubpath = (typeof ALLOWED_HOUSEHOLD_SUBPATHS)[number];

export interface HouseholdTimezoneOption {
  value: (typeof SUPPORTED_INDONESIAN_TIMEZONES)[number];
  label: string;
}

export const HOUSEHOLD_TIMEZONE_OPTIONS: readonly HouseholdTimezoneOption[] = [
  {
    value: "Asia/Jakarta",
    label: "WIB — Asia/Jakarta (UTC+7)",
  },
  {
    value: "Asia/Makassar",
    label: "WITA — Asia/Makassar (UTC+8)",
  },
  {
    value: "Asia/Jayapura",
    label: "WIT — Asia/Jayapura (UTC+9)",
  },
];

export { DEFAULT_HOUSEHOLD_TIMEZONE, SUPPORTED_INDONESIAN_TIMEZONES };

export function buildHouseholdPath(householdId: string): string {
  return `/h/${encodeURIComponent(householdId)}`;
}

export function buildHouseholdMembersPath(householdId: string): string {
  return `${buildHouseholdPath(householdId)}/members`;
}

export function buildHouseholdExpensesPath(householdId: string): string {
  return `${buildHouseholdPath(householdId)}/expenses`;
}

export function buildHouseholdNewExpensePath(householdId: string): string {
  return `${buildHouseholdExpensesPath(householdId)}/new`;
}

export function buildHouseholdExpenseDetailPath(
  householdId: string,
  expenseId: string
): string {
  return `${buildHouseholdExpensesPath(householdId)}/${encodeURIComponent(expenseId)}`;
}

export function buildHouseholdExpenseEditPath(
  householdId: string,
  expenseId: string
): string {
  return `${buildHouseholdExpenseDetailPath(householdId, expenseId)}/edit`;
}

export function buildHouseholdSettlementsPath(householdId: string): string {
  return `${buildHouseholdPath(householdId)}/settlements`;
}

export function buildHouseholdSettingsPath(householdId: string): string {
  return `${buildHouseholdPath(householdId)}/settings`;
}

export function buildHouseholdChoresPath(householdId: string): string {
  return `${buildHouseholdPath(householdId)}/chores`;
}

/**
 * Mengizinkan hanya subpath household yang terdaftar saat perpindahan konteks.
 * Nilai selain `/members`, `/expenses`, `/settlements`, `/chores`, dan `/settings` selalu dikembalikan ke root `/h/[householdId]`.
 */
export function sanitizeHouseholdSubpath(
  raw: string | null | undefined
): AllowedHouseholdSubpath {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (trimmed.startsWith("//")) return "";
  if (
    trimmed === "/members" ||
    trimmed === "members" ||
    /^\/h\/[^/]+\/members(?:\/|\?|$)/.test(trimmed)
  ) {
    return "/members";
  }
  if (
    trimmed === "/expenses" ||
    trimmed === "expenses" ||
    trimmed.startsWith("/expenses/") ||
    trimmed.startsWith("/expenses?") ||
    /^\/h\/[^/]+\/expenses(?:\/|\?|$)/.test(trimmed)
  ) {
    return "/expenses";
  }
  if (
    trimmed === "/settlements" ||
    trimmed === "settlements" ||
    trimmed.startsWith("/settlements/") ||
    trimmed.startsWith("/settlements?") ||
    /^\/h\/[^/]+\/settlements(?:\/|\?|$)/.test(trimmed)
  ) {
    return "/settlements";
  }
  if (
    trimmed === "/chores" ||
    trimmed === "chores" ||
    trimmed.startsWith("/chores/") ||
    trimmed.startsWith("/chores?") ||
    /^\/h\/[^/]+\/chores(?:\/|\?|$)/.test(trimmed)
  ) {
    return "/chores";
  }
  if (
    trimmed === "/settings" ||
    trimmed === "settings" ||
    trimmed.startsWith("/settings/") ||
    trimmed.startsWith("/settings?") ||
    /^\/h\/[^/]+\/settings(?:\/|\?|$)/.test(trimmed)
  ) {
    return "/settings";
  }
  return "";
}

export function buildHouseholdSwitchTargetPath(
  householdId: string,
  subpath?: string | null
): string {
  return `${buildHouseholdPath(householdId)}${sanitizeHouseholdSubpath(subpath)}`;
}
