export type HouseholdErrorCode =
  | "IDEMPOTENCY_KEY_CONFLICT"
  | "DUPLICATE_HOUSEHOLD_REQUEST";

export interface HouseholdActionState {
  status: "idle" | "error";
  errorCode?: HouseholdErrorCode;
  message?: string;
  fieldErrors?: Record<string, string>;
}

export const INITIAL_HOUSEHOLD_ACTION_STATE: HouseholdActionState = {
  status: "idle",
};

export class HouseholdLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HouseholdLoadError";
  }
}

interface PostgrestErrorLike {
  code?: string;
  message?: string;
  details?: string | null;
}

export type HouseholdErrorContext = "create" | "load";

export function extractHouseholdErrorCode(
  error: PostgrestErrorLike | null | undefined
): HouseholdErrorCode | undefined {
  const message = error?.message ?? "";
  if (message.includes("IDEMPOTENCY_KEY_CONFLICT")) {
    return "IDEMPOTENCY_KEY_CONFLICT";
  }
  if (message.includes("DUPLICATE_HOUSEHOLD_REQUEST")) {
    return "DUPLICATE_HOUSEHOLD_REQUEST";
  }
  return undefined;
}

/**
 * Memetakan error database household ke pesan Bahasa Indonesia yang aman
 * tanpa membocorkan SQLSTATE, nama tabel/fungsi, hostname, atau stack trace.
 */
export function mapHouseholdDbError(
  error: PostgrestErrorLike | null | undefined,
  context: HouseholdErrorContext
): string {
  const message = error?.message ?? "";
  const code = error?.code ?? "";

  if (message.includes("UNAUTHENTICATED")) {
    return "Sesi Anda telah berakhir. Silakan masuk kembali.";
  }

  if (message.includes("INVALID_HOUSEHOLD_NAME")) {
    return "Nama kelompok kos harus berisi 2 hingga 100 karakter.";
  }

  if (message.includes("INVALID_TIMEZONE")) {
    return "Zona waktu yang dipilih tidak valid.";
  }

  if (message.includes("IDEMPOTENCY_KEY_CONFLICT")) {
    return "Kunci permintaan ini sudah digunakan untuk data kelompok kos yang berbeda. Silakan kirim ulang dengan data yang telah diperbarui.";
  }

  if (message.includes("DUPLICATE_HOUSEHOLD_REQUEST")) {
    return "Kelompok kos dengan detail yang sama baru saja dibuat dalam 60 detik terakhir. Silakan periksa kelompok Anda atau ubah detail kelompok jika ingin membuat yang baru.";
  }

  if (code === "42501") {
    return "Anda tidak memiliki izin untuk melakukan operasi ini.";
  }

  if (code === "23505") {
    return "Permintaan yang sama sedang diproses atau sudah tercatat. Silakan muat ulang halaman.";
  }

  switch (context) {
    case "create":
      return "Kelompok kos belum dapat dibuat saat ini. Silakan coba kembali beberapa saat lagi.";
    case "load":
      return "Informasi kelompok kos belum dapat dimuat saat ini. Silakan coba beberapa saat lagi.";
  }
}

export type OnboardingQueryErrorVariant = "warning" | "danger";

export interface OnboardingQueryErrorAlert {
  code:
    | "household_access_denied"
    | "household_switch_invalid_input"
    | "household_switch_failed"
    | "household_switch_unexpected";
  title: string;
  variant: OnboardingQueryErrorVariant;
  message: string;
}

export function mapOnboardingQueryErrorAlert(
  code: string | null | undefined
): OnboardingQueryErrorAlert | null {
  switch (code) {
    case "household_access_denied":
      return {
        code: "household_access_denied",
        variant: "warning",
        title: "Akses kelompok tidak valid",
        message:
          "Kelompok kos tidak ditemukan atau Anda tidak terdaftar sebagai anggota aktif pada kelompok tersebut.",
      };
    case "household_switch_invalid_input":
      return {
        code: "household_switch_invalid_input",
        variant: "warning",
        title: "Permintaan perpindahan tidak valid",
        message:
          "Permintaan perpindahan kelompok kos tidak valid. Silakan pilih kelompok kos dari daftar yang tersedia.",
      };
    case "household_switch_failed":
      return {
        code: "household_switch_failed",
        variant: "danger",
        title: "Gangguan layanan sementara",
        message:
          "Perpindahan kelompok kos belum dapat diproses karena gangguan layanan sementara. Silakan coba kembali beberapa saat lagi.",
      };
    case "household_switch_unexpected":
      return {
        code: "household_switch_unexpected",
        variant: "danger",
        title: "Kendala sistem tak terduga",
        message:
          "Terjadi kendala tak terduga saat memindahkan konteks kelompok kos. Silakan coba kembali.",
      };
    default:
      return null;
  }
}

export function mapOnboardingQueryError(
  code: string | null | undefined
): string | null {
  return mapOnboardingQueryErrorAlert(code)?.message ?? null;
}
