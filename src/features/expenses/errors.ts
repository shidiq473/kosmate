import { DomainError } from "@/domain";

export type ExpenseOperation = "create" | "amend" | "void" | "load";

export type ExpenseFieldName =
  | "title"
  | "amount"
  | "category"
  | "paidBy"
  | "expenseDate"
  | "splitMethod"
  | "shares"
  | "notes"
  | "amendReason"
  | "reason";

export type ExpenseFieldErrors = Partial<Record<ExpenseFieldName, string>>;

export interface ExpenseFormActionState {
  status: "idle" | "error";
  householdId: string | null;
  expenseId: string | null;
  errorCode: string | null;
  message: string | null;
  fieldErrors: ExpenseFieldErrors;
}

export const INITIAL_EXPENSE_FORM_STATE: ExpenseFormActionState = {
  status: "idle",
  householdId: null,
  expenseId: null,
  errorCode: null,
  message: null,
  fieldErrors: {},
};

export interface VoidExpenseActionState {
  status: "idle" | "error";
  householdId: string | null;
  expenseId: string | null;
  errorCode: string | null;
  message: string | null;
  fieldErrors: ExpenseFieldErrors;
}

export const INITIAL_VOID_EXPENSE_STATE: VoidExpenseActionState = {
  status: "idle",
  householdId: null,
  expenseId: null,
  errorCode: null,
  message: null,
  fieldErrors: {},
};

export class ExpenseLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExpenseLoadError";
  }
}

export interface MappedExpenseError {
  errorCode: string;
  message: string;
  fieldErrors?: ExpenseFieldErrors;
}

export function resolveScopedExpenseFormState(
  state: ExpenseFormActionState,
  householdId: string,
  expenseId: string | null = null
): ExpenseFormActionState {
  if (state.status === "idle") {
    return INITIAL_EXPENSE_FORM_STATE;
  }
  if (state.householdId !== householdId) {
    return INITIAL_EXPENSE_FORM_STATE;
  }
  if (expenseId !== null && state.expenseId !== expenseId) {
    return INITIAL_EXPENSE_FORM_STATE;
  }
  if (expenseId === null && state.expenseId !== null) {
    return INITIAL_EXPENSE_FORM_STATE;
  }
  return state;
}

export function resolveScopedVoidExpenseState(
  state: VoidExpenseActionState,
  householdId: string,
  expenseId: string
): VoidExpenseActionState {
  if (state.status === "idle") {
    return INITIAL_VOID_EXPENSE_STATE;
  }
  if (state.householdId !== householdId || state.expenseId !== expenseId) {
    return INITIAL_VOID_EXPENSE_STATE;
  }
  return state;
}

export function mapExpenseDbError(
  error: { code?: string | null; message?: string | null } | DomainError | null | undefined,
  operation: ExpenseOperation
): MappedExpenseError {
  if (error instanceof DomainError) {
    return mapErrorCode(error.code, error.message, operation);
  }

  const code = error?.code ?? "";
  const rawMessage = error?.message ?? "";

  const knownTokens = [
    "PENDING_SETTLEMENT_CONFLICT",
    "IDEMPOTENCY_KEY_CONFLICT",
    "UNAUTHENTICATED",
    "FORBIDDEN_NOT_MEMBER",
    "FORBIDDEN_NOT_OWNER_OR_ADMIN",
    "EXPENSE_NOT_FOUND",
    "EXPENSE_NOT_ACTIVE",
    "REASON_REQUIRED",
    "INVALID_EXPENSE_TITLE",
    "INVALID_EXPENSE_CATEGORY",
    "INVALID_SPLIT_METHOD",
    "AMOUNT_OUT_OF_RANGE",
    "INVALID_MONEY_FORMAT",
    "EXPENSE_NOTES_TOO_LONG",
    "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE",
    "INVALID_DATE_FORMAT",
    "INVALID_PAID_BY_MEMBER",
    "INVALID_SHARE_PARTICIPANT",
    "DUPLICATE_SHARE_PARTICIPANT",
    "DUPLICATE_PARTICIPANT",
    "EMPTY_PARTICIPANTS",
    "INVALID_SHARES_PAYLOAD",
    "SHARE_SUM_MISMATCH",
    "SHARE_CALCULATION_MISMATCH",
    "PERCENTAGE_SUM_INVALID",
    "PERCENTAGE_OUT_OF_RANGE",
    "INVALID_PERCENTAGE_FORMAT",
  ];

  for (const token of knownTokens) {
    if (rawMessage.includes(token) || code === token) {
      return mapErrorCode(token, null, operation);
    }
  }

  if (code === "42501") {
    return {
      errorCode: "FORBIDDEN_NOT_MEMBER",
      message: "Anda tidak memiliki izin untuk mengakses atau mengubah pengeluaran kelompok ini.",
    };
  }

  if (code === "23505") {
    return {
      errorCode: "EXPENSE_CONFLICT",
      message: "Transaksi ini bentrok dengan perubahan lain yang baru saja disimpan. Muat ulang halaman dan coba lagi.",
    };
  }

  if (code === "57014") {
    return {
      errorCode: "TIMEOUT",
      message:
        operation === "create"
          ? "Permintaan melebihi batas waktu. Tekan simpan lagi tanpa mengubah isian agar tetap aman dari pencatatan ganda."
          : "Permintaan melebihi batas waktu. Silakan periksa status pengeluaran lalu coba kembali.",
    };
  }

  return {
    errorCode: "INTERNAL_ERROR",
    message:
      operation === "load"
        ? "Data pengeluaran belum dapat dimuat saat ini. Silakan coba beberapa saat lagi."
        : "Permintaan pengeluaran belum dapat diproses. Silakan periksa kembali isian Anda dan coba lagi.",
  };
}

function mapErrorCode(
  errorCode: string,
  domainMessage: string | null,
  operation: ExpenseOperation
): MappedExpenseError {
  switch (errorCode) {
    case "PENDING_SETTLEMENT_CONFLICT":
      return {
        errorCode,
        message:
          "Perubahan ditolak karena akan mengganggu reservasi pelunasan (settlement) yang sedang menunggu konfirmasi. Pelunasan tertunda tidak dibatalkan otomatis; selesaikan atau batalkan pelunasan tersebut terlebih dahulu bila perlu.",
      };
    case "IDEMPOTENCY_KEY_CONFLICT":
      return {
        errorCode,
        message:
          "Kunci pengiriman ini sudah pernah dipakai dengan rincian pengeluaran berbeda. Kunci baru telah disiapkan secara otomatis; periksa kembali data lalu kirim ulang.",
      };
    case "UNAUTHENTICATED":
      return {
        errorCode,
        message: "Sesi login Anda telah berakhir. Silakan masuk kembali.",
      };
    case "FORBIDDEN_NOT_MEMBER":
      return {
        errorCode,
        message: "Anda bukan anggota aktif kelompok kos ini.",
      };
    case "FORBIDDEN_NOT_OWNER_OR_ADMIN":
      return {
        errorCode,
        message: "Hanya pencatat awal atau Admin aktif kelompok yang dapat mengubah atau membatalkan pengeluaran ini.",
      };
    case "EXPENSE_NOT_FOUND":
      return {
        errorCode,
        message: "Pengeluaran tidak ditemukan di kelompok kos ini.",
      };
    case "EXPENSE_NOT_ACTIVE":
      return {
        errorCode,
        message: "Pengeluaran ini sudah direvisi atau dibatalkan sehingga tidak dapat diubah lagi.",
      };
    case "REASON_REQUIRED": {
      const fieldKey: ExpenseFieldName = operation === "void" ? "reason" : "amendReason";
      return {
        errorCode,
        message: "Alasan perubahan atau pembatalan wajib diisi (3–500 karakter).",
        fieldErrors: { [fieldKey]: "Isi alasan minimal 3 hingga 500 karakter." },
      };
    }
    case "INVALID_EXPENSE_TITLE":
      return {
        errorCode,
        message: "Judul pengeluaran harus terdiri dari 2 hingga 150 karakter.",
        fieldErrors: { title: "Judul harus 2–150 karakter." },
      };
    case "INVALID_EXPENSE_CATEGORY":
      return {
        errorCode,
        message: "Kategori pengeluaran tidak valid.",
        fieldErrors: { category: "Pilih kategori yang tersedia." },
      };
    case "INVALID_SPLIT_METHOD":
      return {
        errorCode,
        message: "Metode pembagian tagihan tidak valid.",
        fieldErrors: { splitMethod: "Pilih metode bagi rata, kustom, atau persentase." },
      };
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
    case "EXPENSE_NOTES_TOO_LONG":
      return {
        errorCode,
        message: "Catatan maksimal 1.000 karakter.",
        fieldErrors: { notes: "Catatan maksimal 1.000 karakter." },
      };
    case "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE":
    case "INVALID_DATE_FORMAT":
      return {
        errorCode,
        message:
          domainMessage ??
          "Tanggal transaksi tidak valid atau melampaui batas hari esok pada zona waktu kelompok.",
        fieldErrors: {
          expenseDate:
            domainMessage ??
            "Pilih tanggal yang valid (maksimal H+1 zona waktu kelompok).",
        },
      };
    case "INVALID_PAID_BY_MEMBER":
      return {
        errorCode,
        message: "Pembayar yang dipilih bukan anggota aktif kelompok kos ini.",
        fieldErrors: { paidBy: "Pilih anggota aktif sebagai pembayar." },
      };
    case "INVALID_SHARE_PARTICIPANT":
      return {
        errorCode,
        message: "Semua peserta pembagian harus merupakan anggota aktif kelompok kos ini.",
        fieldErrors: { shares: "Hapus peserta yang sudah tidak aktif atau di luar kelompok." },
      };
    case "DUPLICATE_SHARE_PARTICIPANT":
    case "DUPLICATE_PARTICIPANT":
      return {
        errorCode,
        message: "Setiap anggota hanya boleh muncul satu kali dalam pembagian.",
        fieldErrors: { shares: "Daftar peserta tidak boleh duplikat." },
      };
    case "EMPTY_PARTICIPANTS":
      return {
        errorCode,
        message: "Minimal satu anggota aktif harus dipilih dalam pembagian tagihan.",
        fieldErrors: { shares: "Pilih minimal satu peserta." },
      };
    case "INVALID_SHARES_PAYLOAD":
      return {
        errorCode,
        message: "Rincian pembagian tagihan tidak valid. Periksa kembali nominal setiap peserta.",
        fieldErrors: { shares: "Format rincian pembagian tidak valid." },
      };
    case "SHARE_SUM_MISMATCH":
      return {
        errorCode,
        message:
          domainMessage ??
          "Total pembagian harus tepat sama dengan nominal pengeluaran (selisih Rp 0).",
        fieldErrors: {
          shares:
            domainMessage ?? "Total pembagian belum sama dengan nominal pengeluaran.",
        },
      };
    case "SHARE_CALCULATION_MISMATCH":
      return {
        errorCode,
        message:
          "Hasil perhitungan pembagian tidak cocok dengan aturan server. Periksa kembali nominal dan muat ulang pratinjau.",
        fieldErrors: { shares: "Perhitungan porsi tidak cocok." },
      };
    case "PERCENTAGE_SUM_INVALID":
    case "PERCENTAGE_OUT_OF_RANGE":
    case "INVALID_PERCENTAGE_FORMAT":
      return {
        errorCode,
        message:
          domainMessage ??
          "Total persentase pembagian harus tepat 100,00% (masing-masing 0,00%–100,00%).",
        fieldErrors: {
          shares:
            domainMessage ?? "Total persentase harus tepat 100,00%.",
        },
      };
    default:
      return {
        errorCode: "INTERNAL_ERROR",
        message: "Permintaan pengeluaran belum dapat diproses.",
      };
  }
}
