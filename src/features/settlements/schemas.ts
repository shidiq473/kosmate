import { z } from "zod";
import {
  DomainError,
  assertValidAccountingDate,
  computeSingleTransactionSettleableCap,
  formatRupiah,
  getMonthPeriodBounds,
  isValidIsoDateString,
  parsePositiveTransactionAmount,
  parseUserRupiahInput,
  validateSettlementRequest,
  type MemberBalanceSummary,
} from "@/domain";
import {
  SETTLEMENT_HISTORY_MAX_PAGE,
  SETTLEMENT_HISTORY_STATUS_FILTERS,
  SETTLEMENT_NOTES_MAX,
  SETTLEMENT_PAYMENT_METHOD_MAX,
  SETTLEMENT_REASON_MAX,
  SETTLEMENT_REASON_MIN,
  type SettlementHistoryStatusFilter,
} from "./constants";
import type { SettlementFieldErrors } from "./errors";

const ASCII_TRIM_REGEX = /^[\x20\t\n\r\f\v]+|[\x20\t\n\r\f\v]+$/g;

function asciiTrim(value: string): string {
  return value.replace(ASCII_TRIM_REGEX, "");
}

export function normalizeSettlementText(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const cleaned = asciiTrim(raw.replace(/\r\n?/g, "\n"));
  return cleaned.length === 0 ? null : cleaned;
}

export const settlementIdParamSchema = z.uuid("ID pelunasan tidak valid.");

export interface RawRecordSettlementInput {
  householdId: string;
  idempotencyKey: string;
  payerId: string;
  payeeId: string;
  amount: string;
  paymentDate: string;
  paymentMethod?: string | null;
  notes?: string | null;
}

export interface ValidatedRecordSettlement {
  householdId: string;
  idempotencyKey: string;
  payerId: string;
  payeeId: string;
  amount: bigint;
  paymentDate: string;
  paymentMethod: string | null;
  notes: string | null;
}

export type ParseRecordSettlementResult =
  | { ok: true; data: ValidatedRecordSettlement }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: SettlementFieldErrors;
    };

/**
 * Validasi struktur, batas nominal bigint, tanggal akuntansi, dan otorisasi aktor.
 * SENGAJA tidak menolak `amount > available_debt_to_settle` sebelum RPC agar
 * retry idempotent pasca-commit tetap mencapai `record_settlement` dan mengembalikan `replayed: true`.
 */
export function parseAndValidateRecordSettlementInput(
  raw: RawRecordSettlementInput,
  options: {
    callerUserId: string;
    householdTimezone: string;
    activeMemberIds: ReadonlySet<string>;
    now?: Date;
  }
): ParseRecordSettlementResult {
  const fieldErrors: SettlementFieldErrors = {};

  const hhParsed = z.uuid("ID kelompok kos tidak valid.").safeParse(raw.householdId);
  if (!hhParsed.success) {
    return {
      ok: false,
      errorCode: "FORBIDDEN_NOT_MEMBER",
      message: hhParsed.error.issues[0]?.message ?? "ID kelompok kos tidak valid.",
      fieldErrors: {},
    };
  }

  const keyParsed = z
    .uuid("Kunci pengiriman tidak valid. Muat ulang halaman lalu coba kembali.")
    .safeParse(raw.idempotencyKey);
  if (!keyParsed.success) {
    return {
      ok: false,
      errorCode: "IDEMPOTENCY_KEY_REQUIRED",
      message: keyParsed.error.issues[0]?.message ?? "Kunci idempotency tidak valid.",
      fieldErrors: {},
    };
  }

  const payerParsed = z.uuid("Pilih pembayar yang valid.").safeParse(raw.payerId);
  const payeeParsed = z.uuid("Pilih penerima yang valid.").safeParse(raw.payeeId);
  if (!payerParsed.success || !payeeParsed.success) {
    return {
      ok: false,
      errorCode: "INVALID_SETTLEMENT_PARTIES",
      message: "Pilih pasangan pembayar dan penerima aktif yang valid.",
      fieldErrors: { pair: "Pilih pasangan pembayar dan penerima yang valid." },
    };
  }

  const payerId = payerParsed.data;
  const payeeId = payeeParsed.data;

  if (payerId === payeeId) {
    return {
      ok: false,
      errorCode: "INVALID_SETTLEMENT_PARTIES",
      message: "Pembayar dan penerima tidak boleh orang yang sama.",
      fieldErrors: { pair: "Pembayar dan penerima harus berbeda." },
    };
  }

  if (
    !options.activeMemberIds.has(payerId) ||
    !options.activeMemberIds.has(payeeId)
  ) {
    return {
      ok: false,
      errorCode: "INVALID_SETTLEMENT_PARTIES",
      message:
        "Pembayar dan penerima harus merupakan anggota aktif kelompok kos ini.",
      fieldErrors: { pair: "Kedua pihak harus anggota aktif kelompok." },
    };
  }

  if (options.callerUserId !== payerId && options.callerUserId !== payeeId) {
    return {
      ok: false,
      errorCode: "FORBIDDEN_ACTOR",
      message:
        "Hanya pembayar (payer) atau penerima (payee) yang bersangkutan yang dapat mencatat pembayaran ini.",
      fieldErrors: { pair: "Anda harus terlibat sebagai pembayar atau penerima." },
    };
  }

  let amount: bigint | null = null;
  try {
    const moneyStr = parseUserRupiahInput(raw.amount);
    amount = parsePositiveTransactionAmount(moneyStr);
  } catch (err) {
    fieldErrors.amount =
      err instanceof DomainError
        ? err.message
        : "Nominal harus bilangan bulat Rupiah antara Rp 1 dan Rp 50.000.000.";
  }

  const paymentDate = asciiTrim(raw.paymentDate);
  try {
    assertValidAccountingDate(paymentDate, options.householdTimezone, options.now);
  } catch (err) {
    fieldErrors.paymentDate =
      err instanceof DomainError
        ? err.message
        : "Tanggal pembayaran tidak valid.";
  }

  const paymentMethod = normalizeSettlementText(raw.paymentMethod);
  if (
    paymentMethod !== null &&
    paymentMethod.length > SETTLEMENT_PAYMENT_METHOD_MAX
  ) {
    fieldErrors.paymentMethod = `Metode pembayaran maksimal ${SETTLEMENT_PAYMENT_METHOD_MAX} karakter.`;
  }

  const notes = normalizeSettlementText(raw.notes);
  if (notes !== null && notes.length > SETTLEMENT_NOTES_MAX) {
    fieldErrors.notes = `Catatan maksimal ${SETTLEMENT_NOTES_MAX} karakter.`;
  }

  const firstError = Object.values(fieldErrors)[0];
  if (firstError || amount === null) {
    return {
      ok: false,
      errorCode: fieldErrors.amount
        ? "AMOUNT_OUT_OF_RANGE"
        : fieldErrors.paymentDate
          ? "INVALID_DATE_FORMAT"
          : "VALIDATION_ERROR",
      message: firstError ?? "Periksa kembali isian pencatatan pembayaran.",
      fieldErrors,
    };
  }

  return {
    ok: true,
    data: {
      householdId: hhParsed.data,
      idempotencyKey: keyParsed.data,
      payerId,
      payeeId,
      amount,
      paymentDate,
      paymentMethod,
      notes,
    },
  };
}

/**
 * Validasi live sisi-klien memakai pure domain engine `src/domain/debt-simplifier.ts`.
 */
export function previewSettlementPairValidation(input: {
  payer: MemberBalanceSummary | undefined;
  payee: MemberBalanceSummary | undefined;
  rawAmount: string;
}): {
  isValid: boolean;
  maxCap: bigint;
  maxCapFormatted: string;
  parsedAmount: bigint | null;
  errorMessage: string | null;
} {
  if (!input.payer || !input.payee) {
    return {
      isValid: false,
      maxCap: 0n,
      maxCapFormatted: "Rp 0",
      parsedAmount: null,
      errorMessage: "Pilih pasangan pembayar dan penerima terlebih dahulu.",
    };
  }
  const maxCap = computeSingleTransactionSettleableCap(input.payer, input.payee);
  const maxCapFormatted = formatRupiah(maxCap);

  let parsedAmount: bigint;
  try {
    parsedAmount = parsePositiveTransactionAmount(
      parseUserRupiahInput(input.rawAmount)
    );
  } catch (err) {
    return {
      isValid: false,
      maxCap,
      maxCapFormatted,
      parsedAmount: null,
      errorMessage:
        err instanceof DomainError
          ? err.message
          : "Masukkan nominal Rupiah bulat yang valid.",
    };
  }

  try {
    validateSettlementRequest({
      payer: input.payer,
      payee: input.payee,
      amount: parsedAmount,
    });
    return {
      isValid: true,
      maxCap,
      maxCapFormatted,
      parsedAmount,
      errorMessage: null,
    };
  } catch (err) {
    return {
      isValid: false,
      maxCap,
      maxCapFormatted,
      parsedAmount,
      errorMessage:
        err instanceof DomainError
          ? err.code === "INSUFFICIENT_SETTLEABLE_BALANCE"
            ? `Nominal melebihi batas tersedia (${maxCapFormatted}).`
            : err.message
          : "Nominal belum memenuhi syarat pelunasan.",
    };
  }
}

export const confirmSettlementSchema = z.object({
  householdId: z.uuid("ID kelompok kos tidak valid."),
  settlementId: z.uuid("ID pelunasan tidak valid."),
});

export function validateCancelPendingSettlementInput(
  raw: { householdId: string; settlementId: string; reason?: string | null },
  options: { isCallerPayer: boolean }
):
  | {
      ok: true;
      data: { householdId: string; settlementId: string; reason: string | null };
    }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: SettlementFieldErrors;
    } {
  const base = confirmSettlementSchema.safeParse(raw);
  if (!base.success) {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_FOUND",
      message: base.error.issues[0]?.message ?? "ID pelunasan tidak valid.",
      fieldErrors: {},
    };
  }

  const normalizedReason = normalizeSettlementText(raw.reason);
  if (!options.isCallerPayer) {
    if (
      normalizedReason === null ||
      normalizedReason.length < SETTLEMENT_REASON_MIN ||
      normalizedReason.length > SETTLEMENT_REASON_MAX
    ) {
      return {
        ok: false,
        errorCode: "REASON_REQUIRED",
        message: `Alasan pembatalan wajib diisi (${SETTLEMENT_REASON_MIN}–${SETTLEMENT_REASON_MAX} karakter) untuk penerima atau Admin.`,
        fieldErrors: {
          reason: `Wajib ${SETTLEMENT_REASON_MIN}–${SETTLEMENT_REASON_MAX} karakter.`,
        },
      };
    }
  } else if (
    normalizedReason !== null &&
    (normalizedReason.length < SETTLEMENT_REASON_MIN ||
      normalizedReason.length > SETTLEMENT_REASON_MAX)
  ) {
    return {
      ok: false,
      errorCode: "REASON_REQUIRED",
      message: `Jika diisi, alasan pembatalan harus ${SETTLEMENT_REASON_MIN}–${SETTLEMENT_REASON_MAX} karakter.`,
      fieldErrors: {
        reason: `Isi ${SETTLEMENT_REASON_MIN}–${SETTLEMENT_REASON_MAX} karakter atau kosongkan.`,
      },
    };
  }

  return {
    ok: true,
    data: {
      householdId: base.data.householdId,
      settlementId: base.data.settlementId,
      reason: normalizedReason,
    },
  };
}

export const reverseCompletedSettlementSchema = z.object({
  householdId: z.uuid("ID kelompok kos tidak valid."),
  settlementId: z.uuid("ID pelunasan tidak valid."),
  idempotencyKey: z.uuid("Kunci idempotency reversal tidak valid."),
  reason: z
    .string()
    .transform((v) => asciiTrim(v.replace(/\r\n?/g, "\n")))
    .refine(
      (v) =>
        v.length >= SETTLEMENT_REASON_MIN && v.length <= SETTLEMENT_REASON_MAX,
      `Alasan reversal wajib ${SETTLEMENT_REASON_MIN}–${SETTLEMENT_REASON_MAX} karakter.`
    ),
});

export function validateRemindOrEscalateInput(raw: {
  householdId: string;
  settlementId: string;
  action: string;
  note?: string | null;
}):
  | {
      ok: true;
      data: {
        householdId: string;
        settlementId: string;
        action: "remind" | "escalate";
        note: string | null;
      };
    }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: SettlementFieldErrors;
    } {
  const base = confirmSettlementSchema.safeParse(raw);
  if (!base.success) {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_FOUND",
      message: base.error.issues[0]?.message ?? "ID pelunasan tidak valid.",
      fieldErrors: {},
    };
  }

  const normalizedAction = asciiTrim(raw.action).toLowerCase();
  if (normalizedAction !== "remind" && normalizedAction !== "escalate") {
    return {
      ok: false,
      errorCode: "INVALID_ACTION",
      message: "Jenis tindakan tidak valid.",
      fieldErrors: {},
    };
  }

  const note = normalizeSettlementText(raw.note);
  if (normalizedAction === "escalate") {
    if (
      note === null ||
      note.length < SETTLEMENT_REASON_MIN ||
      note.length > SETTLEMENT_REASON_MAX
    ) {
      return {
        ok: false,
        errorCode: "REASON_REQUIRED",
        message: `Catatan eskalasi wajib diisi (${SETTLEMENT_REASON_MIN}–${SETTLEMENT_REASON_MAX} karakter).`,
        fieldErrors: {
          note: `Isi catatan ${SETTLEMENT_REASON_MIN}–${SETTLEMENT_REASON_MAX} karakter.`,
        },
      };
    }
  }

  return {
    ok: true,
    data: {
      householdId: base.data.householdId,
      settlementId: base.data.settlementId,
      action: normalizedAction,
      note,
    },
  };
}

export interface ParsedSettlementHistoryFilters {
  status: SettlementHistoryStatusFilter;
  member: string;
  from: string;
  to: string;
  page: number;
  hasActiveFilters: boolean;
}

function readFirstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export function parseSettlementHistoryFilters(
  rawSearchParams: Record<string, string | string[] | undefined>
): ParsedSettlementHistoryFilters {
  const rawStatus = readFirstParam(rawSearchParams.status).trim();
  const status: SettlementHistoryStatusFilter = (
    SETTLEMENT_HISTORY_STATUS_FILTERS as readonly string[]
  ).includes(rawStatus)
    ? (rawStatus as SettlementHistoryStatusFilter)
    : "all";

  const rawMember = readFirstParam(rawSearchParams.member).trim();
  const member = z.uuid().safeParse(rawMember).success ? rawMember : "";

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
  const page = Math.min(Math.max(parsedPage, 1), SETTLEMENT_HISTORY_MAX_PAGE);

  const hasActiveFilters = Boolean(status !== "all" || member || from || to);

  return { status, member, from, to, page, hasActiveFilters };
}
