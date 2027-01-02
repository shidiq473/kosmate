export const EXPENSE_TITLE_MIN = 2;
export const EXPENSE_TITLE_MAX = 150;
export const EXPENSE_NOTES_MAX = 1000;
export const EXPENSE_REASON_MIN = 3;
export const EXPENSE_REASON_MAX = 500;

export const EXPENSE_LIST_PAGE_SIZE = 15;
export const EXPENSE_LIST_MAX_PAGE = 500;
export const EXPENSE_SEARCH_MAX = 100;
export const EXPENSE_VERSION_HISTORY_LIMIT = 50;

export const EXPENSE_STATUS_FILTER_OPTIONS = [
  "active_voided",
  "active",
  "voided",
  "all",
] as const;

export type ExpenseStatusFilter = (typeof EXPENSE_STATUS_FILTER_OPTIONS)[number];

export const EXPENSE_STATUS_FILTER_LABELS: Record<ExpenseStatusFilter, string> = {
  active_voided: "Aktif & Dibatalkan",
  active: "Hanya Aktif",
  voided: "Hanya Dibatalkan",
  all: "Semua (Termasuk Riwayat Revisi)",
};
