/**
 * KosMate Pure Domain Constants & Error Types (Single Source of Truth).
 * Bebas dari ketergantungan React, Next.js, maupun Supabase.
 */

export const MIN_TRANSACTION_AMOUNT_IDR = 1n;
export const MAX_TRANSACTION_AMOUNT_IDR = 50_000_000n;
export const MAX_TRANSACTION_AMOUNT_STR = "50000000";

export const MIN_PG_BIGINT = -9_223_372_036_854_775_808n;
export const MAX_PG_BIGINT = 9_223_372_036_854_775_807n;

export const TOTAL_PERCENTAGE_BPS = 10_000n;

export const DEFAULT_HOUSEHOLD_TIMEZONE = "Asia/Jakarta";
export const SUPPORTED_INDONESIAN_TIMEZONES = [
  "Asia/Jakarta",
  "Asia/Makassar",
  "Asia/Jayapura",
] as const;

export const PENDING_SETTLEMENT_STALE_HOURS = 72;
export const SETTLEMENT_REMIND_COOLDOWN_HOURS = 24;
export const MAX_FUTURE_ACCOUNTING_DAYS = 1;

export const HOUSEHOLD_ROLES = ["admin", "member"] as const;
export type HouseholdRole = (typeof HOUSEHOLD_ROLES)[number];

export const MEMBER_STATUSES = ["active", "inactive"] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export const INVITATION_STATUSES = [
  "pending",
  "accepted",
  "revoked",
  "expired",
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const CONTACT_VISIBILITY_TYPES = [
  "private",
  "household_active",
] as const;
export type ContactVisibilityType = (typeof CONTACT_VISIBILITY_TYPES)[number];

export const PAYMENT_VISIBILITY_TYPES = [
  "private",
  "counterparties_only",
  "household_active",
] as const;
export type PaymentVisibilityType = (typeof PAYMENT_VISIBILITY_TYPES)[number];

export const EXPENSE_CATEGORIES = [
  "utilities",
  "internet",
  "groceries",
  "cleaning",
  "gas_water",
  "maintenance",
  "rent",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_STATUSES = ["active", "superseded", "voided"] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const SPLIT_METHODS = ["equal", "custom", "percentage"] as const;
export type SplitMethod = (typeof SPLIT_METHODS)[number];

export const SETTLEMENT_ENTRY_TYPES = ["payment", "reversal"] as const;
export type SettlementEntryType = (typeof SETTLEMENT_ENTRY_TYPES)[number];

export const SETTLEMENT_STATUSES = [
  "pending",
  "completed",
  "cancelled",
] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const CHORE_FREQUENCIES = [
  "once",
  "daily",
  "weekly",
  "monthly",
] as const;
export type ChoreFrequency = (typeof CHORE_FREQUENCIES)[number];

export const CHORE_STATUSES = ["pending", "completed"] as const;
export type ChoreStatus = (typeof CHORE_STATUSES)[number];

export const HOUSEHOLD_ROLE_LABELS: Record<HouseholdRole, string> = {
  admin: "Admin",
  member: "Anggota",
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  utilities: "Listrik & Air",
  internet: "Internet",
  groceries: "Bahan Makanan",
  cleaning: "Kebersihan",
  gas_water: "Galon & Gas",
  maintenance: "Perbaikan",
  rent: "Sewa",
  other: "Lainnya",
};

export const EXPENSE_STATUS_LABELS: Record<ExpenseStatus, string> = {
  active: "Aktif",
  superseded: "Direvisi",
  voided: "Dibatalkan",
};

export const SPLIT_METHOD_LABELS: Record<SplitMethod, string> = {
  equal: "Bagi Rata",
  custom: "Nominal Kustom",
  percentage: "Persentase",
};

export const SETTLEMENT_STATUS_LABELS: Record<SettlementStatus, string> = {
  pending: "Menunggu Konfirmasi",
  completed: "Terkonfirmasi",
  cancelled: "Dibatalkan",
};

export const CHORE_FREQUENCY_LABELS: Record<ChoreFrequency, string> = {
  once: "Sekali",
  daily: "Harian",
  weekly: "Mingguan",
  monthly: "Bulanan",
};

export const CHORE_STATUS_LABELS: Record<ChoreStatus, string> = {
  pending: "Belum Selesai",
  completed: "Selesai",
};

export const CONTACT_VISIBILITY_LABELS: Record<ContactVisibilityType, string> = {
  private: "Hanya Saya",
  household_active: "Anggota Aktif Satu Kos",
};

export const PAYMENT_VISIBILITY_LABELS: Record<PaymentVisibilityType, string> = {
  private: "Hanya Saya",
  counterparties_only: "Hanya Pihak yang Bertransaksi",
  household_active: "Anggota Aktif Satu Kos",
};

export type DomainErrorCode =
  | "INVALID_MONEY_FORMAT"
  | "AMOUNT_OUT_OF_RANGE"
  | "INVALID_PERCENTAGE_FORMAT"
  | "PERCENTAGE_OUT_OF_RANGE"
  | "PERCENTAGE_SUM_INVALID"
  | "EMPTY_PARTICIPANTS"
  | "DUPLICATE_PARTICIPANT"
  | "SHARE_SUM_MISMATCH"
  | "LEDGER_IMBALANCE"
  | "INVALID_SETTLEMENT_PARTIES"
  | "INSUFFICIENT_SETTLEABLE_BALANCE"
  | "PENDING_SETTLEMENT_CONFLICT"
  | "INVALID_TIMEZONE"
  | "INVALID_DATE_FORMAT"
  | "INVALID_MONTH_FORMAT"
  | "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE";

export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}
