import { DomainError } from "@/domain";

export type SettlementOperation =
  | "record"
  | "confirm"
  | "cancel"
  | "reverse"
  | "remind"
  | "escalate"
  | "load";

export type SettlementFieldName =
  | "pair"
  | "payerId"
  | "payeeId"
  | "amount"
  | "paymentDate"
  | "paymentMethod"
  | "notes"
  | "reason"
  | "note";

export type SettlementFieldErrors = Partial<Record<SettlementFieldName, string>>;

export interface RecordSettlementActionState {
  status: "idle" | "success" | "error";
  householdId: string | null;
  settlementId: string | null;
  settlementStatus: "pending" | "completed" | "cancelled" | null;
  replayed: boolean;
  errorCode: string | null;
  message: string | null;
  fieldErrors: SettlementFieldErrors;
}

export const INITIAL_RECORD_SETTLEMENT_STATE: RecordSettlementActionState = {
  status: "idle",
  householdId: null,
  settlementId: null,
  settlementStatus: null,
  replayed: false,
  errorCode: null,
  message: null,
  fieldErrors: {},
};

export interface SettlementMutationActionState {
  status: "idle" | "success" | "error";
  householdId: string | null;
  settlementId: string | null;
  action: "confirm" | "cancel" | "reverse" | "remind" | "escalate" | null;
  errorCode: string | null;
  message: string | null;
  fieldErrors: SettlementFieldErrors;
}

export const INITIAL_SETTLEMENT_MUTATION_STATE: SettlementMutationActionState = {
  status: "idle",
  householdId: null,
  settlementId: null,
  action: null,
  errorCode: null,
  message: null,
  fieldErrors: {},
};

export class SettlementLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettlementLoadError";
  }
}

export interface MappedSettlementError {
  errorCode: string;
  message: string;
  fieldErrors?: SettlementFieldErrors;
}

export function resolveScopedRecordSettlementState(
  state: RecordSettlementActionState,
  householdId: string
): RecordSettlementActionState {
  if (state.status === "idle" || state.householdId !== householdId) {
    return INITIAL_RECORD_SETTLEMENT_STATE;
  }
  return state;
}

export function resolveScopedSettlementMutationState(
  state: SettlementMutationActionState,
  householdId: string,
  settlementId: string
): SettlementMutationActionState {
  if (
    state.status === "idle" ||
    state.householdId !== householdId ||
    state.settlementId !== settlementId
  ) {
    return INITIAL_SETTLEMENT_MUTATION_STATE;
  }
  return state;
}

const KNOWN_ERROR_TOKENS = [
  "PENDING_SETTLEMENT_CONFLICT",
  "IDEMPOTENCY_KEY_CONFLICT",
  "IDEMPOTENCY_KEY_REQUIRED",
  "INSUFFICIENT_SETTLEABLE_BALANCE",
  "INVALID_SETTLEMENT_PARTIES",
  "FORBIDDEN_NOT_PAYEE_OR_ADMIN",
  "FORBIDDEN_NOT_MEMBER",
  "FORBIDDEN_ACTOR",
  "UNAUTHENTICATED",
  "SETTLEMENT_NOT_FOUND",
  "SETTLEMENT_NOT_PENDING",
  "SETTLEMENT_NOT_REVERSIBLE",
  "SETTLEMENT_ALREADY_REVERSED",
  "REMIND_RATE_LIMITED",
  "REASON_REQUIRED",
  "AMOUNT_OUT_OF_RANGE",
  "INVALID_MONEY_FORMAT",
  "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE",
  "INVALID_DATE_FORMAT",
  "INVALID_ACTION",
] as const;

export function mapSettlementDbError(
  error:
    | { code?: string | null; message?: string | null }
    | DomainError
    | null
    | undefined,
  operation: SettlementOperation
): MappedSettlementError {
  if (error instanceof DomainError) {
    return mapErrorCode(error.code, error.message, operation);
  }

  const code = error?.code ?? "";
  const rawMessage = error?.message ?? "";

  for (const token of KNOWN_ERROR_TOKENS) {
    if (rawMessage.includes(token) || code === token) {
      return mapErrorCode(token, null, operation);
    }
  }

  if (code === "42501") {
    return {
      errorCode: "FORBIDDEN_NOT_MEMBER",
      message:
        "Anda tidak memiliki izin untuk mengakses atau mengubah pelunasan di kelompok ini.",
    };
  }

  if (code === "23505") {
    return {
      errorCode: "SETTLEMENT_CONFLICT",
      message:
        "Permintaan pelunasan bentrok dengan perubahan lain yang baru saja tersimpan. Muat ulang halaman lalu periksa status terbaru.",
    };
  }

  if (code === "23514") {
    return {
      errorCode: "VALIDATION_ERROR",
      message:
        "Nilai yang dimasukkan tidak memenuhi batas aturan buku besar. Periksa nominal, metode pembayaran, atau catatan Anda.",
    };
  }

  if (code === "57014") {
    return {
      errorCode: "TIMEOUT",
      message:
        operation === "record" || operation === "reverse"
          ? "Permintaan melebihi batas waktu. Tekan kirim lagi tanpa mengubah isian agar tetap aman dari pencatatan ganda."
          : "Permintaan melebihi batas waktu. Muat ulang status pelunasan lalu coba kembali.",
    };
  }

  return {
    errorCode: "INTERNAL_ERROR",
    message:
      operation === "load"
        ? "Data saldo dan pelunasan belum dapat dimuat saat ini. Silakan coba beberapa saat lagi."
        : "Permintaan pelunasan belum dapat diproses. Silakan periksa kembali data Anda dan coba lagi.",
  };
}

function mapErrorCode(
  errorCode: string,
  domainMessage: string | null,
  operation: SettlementOperation
): MappedSettlementError {
  switch (errorCode) {
    case "PENDING_SETTLEMENT_CONFLICT":
      return {
        errorCode,
        message:
          operation === "reverse"
            ? "Reversal ditolak karena akan membuat reservasi pelunasan pending lain melebihi saldo terkonfirmasi. Pending settlement lain tidak dibatalkan otomatis; selesaikan atau batalkan terlebih dahulu."
            : "Terdapat pelunasan pending yang bertentangan atau arah sebaliknya antara pasangan anggota ini. Konfirmasi atau batalkan pelunasan pending tersebut terlebih dahulu.",
      };
    case "IDEMPOTENCY_KEY_CONFLICT":
      return {
        errorCode,
        message:
          "Kunci pengiriman ini sudah dipakai dengan rincian berbeda. Kunci baru telah disiapkan secara otomatis; periksa data lalu kirim ulang.",
      };
    case "IDEMPOTENCY_KEY_REQUIRED":
      return {
        errorCode,
        message: "Kunci idempotency wajib disertakan. Muat ulang halaman dan coba lagi.",
      };
    case "INSUFFICIENT_SETTLEABLE_BALANCE":
      return {
        errorCode,
        message:
          domainMessage ??
          "Nominal melebihi batas utang/piutang yang tersedia untuk diselesaikan saat ini (sudah memperhitungkan reservasi pending).",
        fieldErrors: {
          amount:
            "Nominal melebihi kapasitas pelunasan yang tersedia saat ini.",
        },
      };
    case "INVALID_SETTLEMENT_PARTIES":
      return {
        errorCode,
        message:
          "Pembayar dan penerima harus merupakan dua anggota aktif yang berbeda dalam kelompok kos ini.",
        fieldErrors: {
          pair: "Pilih pasangan pembayar dan penerima aktif yang berbeda.",
        },
      };
    case "FORBIDDEN_ACTOR":
      return {
        errorCode,
        message:
          operation === "record"
            ? "Hanya pembayar (payer) atau penerima (payee) yang bersangkutan yang dapat mencatat pembayaran ini."
            : operation === "remind"
              ? "Hanya pengirim (payer) yang dapat mengirim pengingat konfirmasi."
              : operation === "escalate"
                ? "Hanya pengirim atau penerima yang dapat mengeskalasi pembayaran tertunda ini."
                : "Anda tidak memiliki izin untuk menjalankan tindakan ini pada pelunasan tersebut.",
      };
    case "FORBIDDEN_NOT_PAYEE_OR_ADMIN":
      return {
        errorCode,
        message:
          operation === "reverse"
            ? "Hanya penerima dana (payee) atau Admin aktif kelompok yang dapat melakukan reversal."
            : "Hanya penerima dana (payee) atau Admin aktif kelompok yang dapat mengonfirmasi pelunasan ini.",
      };
    case "FORBIDDEN_NOT_MEMBER":
      return {
        errorCode,
        message: "Anda bukan anggota aktif kelompok kos ini.",
      };
    case "UNAUTHENTICATED":
      return {
        errorCode,
        message: "Sesi login Anda telah berakhir. Silakan masuk kembali.",
      };
    case "SETTLEMENT_NOT_FOUND":
      return {
        errorCode,
        message: "Data pelunasan tidak ditemukan di kelompok kos ini.",
      };
    case "SETTLEMENT_NOT_PENDING":
      return {
        errorCode,
        message:
          "Tindakan ini hanya berlaku untuk pelunasan berstatus Menunggu Konfirmasi.",
      };
    case "SETTLEMENT_NOT_REVERSIBLE":
      return {
        errorCode,
        message:
          "Hanya pembayaran awal berstatus Terkonfirmasi yang dapat direversal.",
      };
    case "SETTLEMENT_ALREADY_REVERSED":
      return {
        errorCode,
        message: "Pelunasan ini sudah pernah direversal sebelumnya.",
      };
    case "REMIND_RATE_LIMITED":
      return {
        errorCode,
        message:
          "Pengingat hanya dapat dikirim maksimal 1 kali setiap 24 jam. Silakan tunggu hingga masa jeda berakhir.",
      };
    case "REASON_REQUIRED": {
      const fieldKey: SettlementFieldName =
        operation === "escalate" ? "note" : "reason";
      return {
        errorCode,
        message:
          operation === "escalate"
            ? "Catatan eskalasi wajib diisi (3–500 karakter)."
            : "Alasan wajib diisi antara 3 hingga 500 karakter.",
        fieldErrors: { [fieldKey]: "Isi antara 3 hingga 500 karakter." },
      };
    }
    case "AMOUNT_OUT_OF_RANGE":
    case "INVALID_MONEY_FORMAT":
      return {
        errorCode,
        message:
          domainMessage ??
          "Nominal harus berupa bilangan bulat Rupiah antara Rp 1 dan Rp 50.000.000 tanpa desimal.",
        fieldErrors: {
          amount:
            domainMessage ??
            "Masukkan angka Rupiah bulat Rp 1 hingga Rp 50.000.000.",
        },
      };
    case "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE":
    case "INVALID_DATE_FORMAT":
      return {
        errorCode,
        message:
          domainMessage ??
          "Tanggal pembayaran tidak valid atau melampaui batas hari esok pada zona waktu kelompok.",
        fieldErrors: {
          paymentDate:
            domainMessage ??
            "Pilih tanggal yang valid (maksimal H+1 zona waktu kelompok).",
        },
      };
    case "INVALID_ACTION":
      return {
        errorCode,
        message: "Jenis tindakan tindak lanjut tidak valid.",
      };
    default:
      return {
        errorCode: "INTERNAL_ERROR",
        message: "Permintaan pelunasan belum dapat diproses.",
      };
  }
}
