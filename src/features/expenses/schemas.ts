import { z } from "zod";
import {
  DomainError,
  EXPENSE_CATEGORIES,
  SPLIT_METHODS,
  type CalculatedExpenseShare,
  type ExpenseCategory,
  type SplitMethod,
  assertValidAccountingDate,
  calculateExpenseShares,
  getMonthPeriodBounds,
  isValidIsoDateString,
  parseNonNegativeShareAmount,
  parsePercentToBps,
  parsePositiveTransactionAmount,
  parseUserRupiahInput,
} from "@/domain";
import {
  EXPENSE_LIST_MAX_PAGE,
  EXPENSE_NOTES_MAX,
  EXPENSE_REASON_MAX,
  EXPENSE_REASON_MIN,
  EXPENSE_SEARCH_MAX,
  EXPENSE_STATUS_FILTER_OPTIONS,
  EXPENSE_TITLE_MAX,
  EXPENSE_TITLE_MIN,
  type ExpenseStatusFilter,
} from "./constants";
import type { ExpenseFieldErrors } from "./errors";

const ASCII_TRIM_REGEX = /^[\x20\t\n\r\f\v]+|[\x20\t\n\r\f\v]+$/g;

function asciiTrim(value: string): string {
  return value.replace(ASCII_TRIM_REGEX, "");
}

export function normalizeExpenseTitle(raw: string): string {
  return asciiTrim(raw);
}

export function normalizeExpenseNotes(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalized = asciiTrim(raw.replace(/\r\n?/g, "\n"));
  return normalized.length === 0 ? null : normalized;
}

export function normalizeExpenseReason(raw: string): string {
  return asciiTrim(raw.replace(/\r\n?/g, "\n"));
}

export const expenseIdParamSchema = z.uuid("ID pengeluaran tidak valid.");

export const expenseParticipantDraftSchema = z.object({
  userId: z.uuid("ID peserta tidak valid."),
  included: z.boolean(),
  customAmount: z.string().optional(),
  percentage: z.string().optional(),
});

export type ExpenseParticipantDraft = z.infer<typeof expenseParticipantDraftSchema>;

const baseExpenseFormSchema = z.object({
  householdId: z.uuid("ID kelompok kos tidak valid."),
  title: z.string(),
  amount: z.string(),
  category: z.enum(EXPENSE_CATEGORIES, {
    message: "Pilih kategori pengeluaran yang valid.",
  }),
  paidBy: z.uuid("Pilih anggota aktif sebagai pembayar."),
  expenseDate: z.string(),
  splitMethod: z.enum(SPLIT_METHODS, {
    message: "Pilih metode pembagian yang valid.",
  }),
  notes: z.string().optional().default(""),
  participants: z.array(expenseParticipantDraftSchema),
});

export interface RawExpenseMutationInput {
  householdId: string;
  expenseId?: string | null;
  idempotencyKey?: string | null;
  title: string;
  amount: string;
  category: string;
  paidBy: string;
  expenseDate: string;
  splitMethod: string;
  notes?: string | null;
  amendReason?: string | null;
  sharesPayload: string;
}

export interface ValidatedExpenseMutation {
  householdId: string;
  expenseId: string | null;
  idempotencyKey: string | null;
  title: string;
  amount: bigint;
  category: ExpenseCategory;
  paidBy: string;
  expenseDate: string;
  splitMethod: SplitMethod;
  notes: string | null;
  amendReason: string | null;
  shares: CalculatedExpenseShare[];
}

export type ParseExpenseMutationResult =
  | { ok: true; data: ValidatedExpenseMutation }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: ExpenseFieldErrors;
    };

export function parseSharesPayloadJson(raw: string): ExpenseParticipantDraft[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = z.array(expenseParticipantDraftSchema).safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function parseAndValidateExpenseMutationInput(
  raw: RawExpenseMutationInput,
  options: {
    mode: "create" | "amend";
    householdTimezone: string;
    activeMemberIds: ReadonlySet<string>;
    now?: Date;
  }
): ParseExpenseMutationResult {
  const fieldErrors: ExpenseFieldErrors = {};

  const participants = parseSharesPayloadJson(raw.sharesPayload);
  if (!participants) {
    return {
      ok: false,
      errorCode: "INVALID_SHARES_PAYLOAD",
      message: "Format daftar peserta pembagian tidak valid.",
      fieldErrors: { shares: "Periksa kembali daftar peserta pembagian." },
    };
  }

  const baseResult = baseExpenseFormSchema.safeParse({
    householdId: raw.householdId,
    title: raw.title,
    amount: raw.amount,
    category: raw.category,
    paidBy: raw.paidBy,
    expenseDate: raw.expenseDate,
    splitMethod: raw.splitMethod,
    notes: raw.notes ?? "",
    participants,
  });

  if (!baseResult.success) {
    for (const issue of baseResult.error.issues) {
      const pathKey = String(issue.path[0] ?? "");
      if (pathKey === "category") fieldErrors.category = issue.message;
      else if (pathKey === "paidBy") fieldErrors.paidBy = issue.message;
      else if (pathKey === "splitMethod") fieldErrors.splitMethod = issue.message;
      else if (pathKey === "participants") fieldErrors.shares = issue.message;
    }
    const firstMsg = baseResult.error.issues[0]?.message ?? "Isian formulir tidak valid.";
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: firstMsg,
      fieldErrors,
    };
  }

  const base = baseResult.data;

  // Validate mode-specific identifiers
  let expenseId: string | null = null;
  let idempotencyKey: string | null = null;
  let amendReason: string | null = null;

  if (options.mode === "create") {
    const keyParsed = z.uuid("Kunci idempotency tidak valid.").safeParse(raw.idempotencyKey);
    if (!keyParsed.success) {
      return {
        ok: false,
        errorCode: "INVALID_IDEMPOTENCY_KEY",
        message: "Kunci pengiriman tidak valid. Muat ulang halaman lalu coba kembali.",
        fieldErrors: {},
      };
    }
    idempotencyKey = keyParsed.data;
  } else {
    const idParsed = expenseIdParamSchema.safeParse(raw.expenseId);
    if (!idParsed.success) {
      return {
        ok: false,
        errorCode: "EXPENSE_NOT_FOUND",
        message: "ID pengeluaran tidak valid.",
        fieldErrors: {},
      };
    }
    expenseId = idParsed.data;

    const normalizedReason = normalizeExpenseReason(raw.amendReason ?? "");
    if (
      normalizedReason.length < EXPENSE_REASON_MIN ||
      normalizedReason.length > EXPENSE_REASON_MAX
    ) {
      fieldErrors.amendReason = `Alasan perubahan wajib ${EXPENSE_REASON_MIN}–${EXPENSE_REASON_MAX} karakter.`;
    } else {
      amendReason = normalizedReason;
    }
  }

  // Title
  const title = normalizeExpenseTitle(base.title);
  if (title.length < EXPENSE_TITLE_MIN || title.length > EXPENSE_TITLE_MAX) {
    fieldErrors.title = `Judul wajib ${EXPENSE_TITLE_MIN}–${EXPENSE_TITLE_MAX} karakter.`;
  }

  // Notes
  const notes = normalizeExpenseNotes(base.notes);
  if (notes !== null && notes.length > EXPENSE_NOTES_MAX) {
    fieldErrors.notes = `Catatan maksimal ${EXPENSE_NOTES_MAX} karakter.`;
  }

  // Accounting date
  const trimmedDate = asciiTrim(base.expenseDate);
  try {
    assertValidAccountingDate(trimmedDate, options.householdTimezone, options.now);
  } catch (err) {
    fieldErrors.expenseDate =
      err instanceof DomainError
        ? err.message
        : "Tanggal transaksi tidak valid.";
  }

  // Payer must be active household member
  if (!options.activeMemberIds.has(base.paidBy)) {
    fieldErrors.paidBy = "Pembayar harus merupakan anggota aktif kelompok kos ini.";
  }

  // Amount (pure bigint)
  let amount: bigint | null = null;
  try {
    const moneyStr = parseUserRupiahInput(base.amount);
    amount = parsePositiveTransactionAmount(moneyStr);
  } catch (err) {
    fieldErrors.amount =
      err instanceof DomainError
        ? err.message
        : "Nominal harus bilangan bulat Rupiah antara Rp 1 dan Rp 50.000.000.";
  }

  // Participants & server-side recalculation via src/domain
  const included = base.participants.filter((p) => p.included);
  if (included.length === 0) {
    fieldErrors.shares = "Pilih minimal satu anggota aktif sebagai peserta pembagian.";
  } else {
    const seen = new Set<string>();
    for (const p of included) {
      if (seen.has(p.userId)) {
        fieldErrors.shares = "Daftar peserta tidak boleh mengandung anggota duplikat.";
        break;
      }
      seen.add(p.userId);
      if (!options.activeMemberIds.has(p.userId)) {
        fieldErrors.shares =
          "Semua peserta pembagian harus merupakan anggota aktif kelompok kos ini.";
        break;
      }
    }
  }

  let shares: CalculatedExpenseShare[] = [];
  if (amount !== null && !fieldErrors.shares) {
    try {
      if (base.splitMethod === "equal") {
        shares = calculateExpenseShares({
          method: "equal",
          totalAmount: amount,
          participantIds: included.map((p) => p.userId),
        });
      } else if (base.splitMethod === "custom") {
        shares = calculateExpenseShares({
          method: "custom",
          totalAmount: amount,
          shares: included.map((p) => {
            const rawShare = (p.customAmount ?? "").trim();
            const canonical =
              rawShare.length === 0
                ? "0"
                : parseUserRupiahInput(rawShare, { allowZero: true });
            return {
              userId: p.userId,
              shareAmount: parseNonNegativeShareAmount(canonical),
            };
          }),
        });
      } else {
        shares = calculateExpenseShares({
          method: "percentage",
          totalAmount: amount,
          shares: included.map((p) => ({
            userId: p.userId,
            percentageBps: parsePercentToBps(
              (p.percentage ?? "").trim().length === 0 ? "0" : p.percentage!
            ),
          })),
        });
      }
    } catch (err) {
      fieldErrors.shares =
        err instanceof DomainError
          ? err.message
          : "Pembagian tagihan tidak valid. Periksa kembali nilai setiap peserta.";
    }
  }

  const firstError = Object.values(fieldErrors)[0];
  if (firstError || amount === null) {
    return {
      ok: false,
      errorCode: fieldErrors.shares
        ? "INVALID_SHARES"
        : fieldErrors.amount
          ? "AMOUNT_OUT_OF_RANGE"
          : "VALIDATION_ERROR",
      message: firstError ?? "Periksa kembali isian formulir pengeluaran.",
      fieldErrors,
    };
  }

  return {
    ok: true,
    data: {
      householdId: base.householdId,
      expenseId,
      idempotencyKey,
      title,
      amount,
      category: base.category,
      paidBy: base.paidBy,
      expenseDate: trimmedDate,
      splitMethod: base.splitMethod,
      notes,
      amendReason,
      shares,
    },
  };
}

export const voidExpenseSchema = z.object({
  householdId: z.uuid("ID kelompok kos tidak valid."),
  expenseId: z.uuid("ID pengeluaran tidak valid."),
  reason: z
    .string()
    .transform((v) => normalizeExpenseReason(v))
    .refine(
      (v) => v.length >= EXPENSE_REASON_MIN && v.length <= EXPENSE_REASON_MAX,
      `Alasan pembatalan wajib ${EXPENSE_REASON_MIN}–${EXPENSE_REASON_MAX} karakter.`
    ),
});

export interface ParsedExpenseListFilters {
  q: string;
  category: ExpenseCategory | "";
  payer: string;
  status: ExpenseStatusFilter;
  from: string;
  to: string;
  page: number;
  hasActiveFilters: boolean;
}

function readFirstParam(
  value: string | string[] | undefined
): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export function sanitizeExpenseSearchQuery(raw: string): string {
  return raw
    .trim()
    .slice(0, EXPENSE_SEARCH_MAX)
    .replace(/[%_\\]/g, "");
}

export function parseExpenseListFilters(
  rawSearchParams: Record<string, string | string[] | undefined>
): ParsedExpenseListFilters {
  const q = sanitizeExpenseSearchQuery(readFirstParam(rawSearchParams.q));

  const rawCategory = readFirstParam(rawSearchParams.category).trim();
  const category = (EXPENSE_CATEGORIES as readonly string[]).includes(rawCategory)
    ? (rawCategory as ExpenseCategory)
    : "";

  const rawPayer = readFirstParam(rawSearchParams.payer).trim();
  const payer = z.uuid().safeParse(rawPayer).success ? rawPayer : "";

  const rawStatus = readFirstParam(rawSearchParams.status).trim();
  const status: ExpenseStatusFilter = (
    EXPENSE_STATUS_FILTER_OPTIONS as readonly string[]
  ).includes(rawStatus)
    ? (rawStatus as ExpenseStatusFilter)
    : "active_voided";

  const rawFrom = readFirstParam(rawSearchParams.from).trim();
  const rawTo = readFirstParam(rawSearchParams.to).trim();
  let from = isValidIsoDateString(rawFrom) ? rawFrom : "";
  let to = isValidIsoDateString(rawTo) ? rawTo : "";

  const rawMonth = readFirstParam(rawSearchParams.month).trim();
  if (!from && !to && /^\d{4}-\d{2}$/.test(rawMonth)) {
    try {
      const bounds = getMonthPeriodBounds(rawMonth);
      from = bounds.startDate;
      to = bounds.endDate;
    } catch {
      // Ignore invalid month parameter
    }
  }

  if (from && to && from > to) {
    const swap = from;
    from = to;
    to = swap;
  }

  const rawPage = readFirstParam(rawSearchParams.page).trim();
  const parsedPage = /^[1-9][0-9]*$/.test(rawPage) ? Number(rawPage) : 1;
  const page = Math.min(Math.max(parsedPage, 1), EXPENSE_LIST_MAX_PAGE);

  const hasActiveFilters = Boolean(
    q || category || payer || status !== "active_voided" || from || to
  );

  return {
    q,
    category,
    payer,
    status,
    from,
    to,
    page,
    hasActiveFilters,
  };
}
