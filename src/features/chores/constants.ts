export const CHORE_TITLE_MIN = 2;
export const CHORE_TITLE_MAX = 120;
export const CHORE_DESCRIPTION_MAX = 500;
export const CHORE_ASSIGNMENT_NOTES_MAX = 500;

export const CHORE_UPCOMING_PAGE_SIZE = 15;
export const CHORE_HISTORY_PAGE_SIZE = 15;
export const CHORE_MAX_PAGE = 500;
export const CHORE_TEMPLATES_LIMIT = 100;

export const DEFAULT_CHORE_DUE_TIME = "21:00";
export const CHORE_DUE_SOON_HOURS = 24;

export const CHORE_TABS = ["upcoming", "history", "templates"] as const;
export type ChoreTab = (typeof CHORE_TABS)[number];

export const CHORE_TAB_LABELS: Record<ChoreTab, string> = {
  upcoming: "Mendatang & Terlambat",
  history: "Riwayat Selesai",
  templates: "Tugas Master",
};

export const CHORE_UPCOMING_QUICK_FILTERS = [
  "all",
  "mine",
  "overdue",
] as const;
export type ChoreUpcomingQuickFilter =
  (typeof CHORE_UPCOMING_QUICK_FILTERS)[number];

export const CHORE_UPCOMING_QUICK_FILTER_LABELS: Record<
  ChoreUpcomingQuickFilter,
  string
> = {
  all: "Semua",
  mine: "Tugas Saya",
  overdue: "Terlambat",
};
