export const SETTLEMENT_NOTES_MAX = 500;
export const SETTLEMENT_PAYMENT_METHOD_MAX = 50;
export const SETTLEMENT_REASON_MIN = 3;
export const SETTLEMENT_REASON_MAX = 500;

export const SETTLEMENT_PENDING_QUEUE_LIMIT = 100;
export const SETTLEMENT_HISTORY_PAGE_SIZE = 15;
export const SETTLEMENT_HISTORY_MAX_PAGE = 500;

export const SETTLEMENT_PAYMENT_METHOD_OPTIONS = [
  "Transfer Bank",
  "E-Wallet / QRIS",
  "Tunai",
  "Lainnya",
] as const;

export const SETTLEMENT_HISTORY_STATUS_FILTERS = [
  "all",
  "pending",
  "completed",
  "cancelled",
  "reversed",
] as const;

export type SettlementHistoryStatusFilter =
  (typeof SETTLEMENT_HISTORY_STATUS_FILTERS)[number];

export const SETTLEMENT_HISTORY_STATUS_FILTER_LABELS: Record<
  SettlementHistoryStatusFilter,
  string
> = {
  all: "Semua Status",
  pending: "Menunggu Konfirmasi",
  completed: "Terkonfirmasi",
  cancelled: "Dibatalkan",
  reversed: "Direversal / Koreksi",
};
