export type AuthActionContext =
  | "login"
  | "register"
  | "reset"
  | "verify"
  | "update_password";

export interface AuthActionState {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: Record<string, string>;
  unconfirmedEmail?: string;
}

export const INITIAL_AUTH_ACTION_STATE: AuthActionState = {
  status: "idle",
};

interface SupabaseAuthErrorLike {
  code?: string;
  message?: string;
  status?: number;
}

export interface MappedAuthError {
  message: string;
  isEmailNotConfirmed?: boolean;
  isRateLimited?: boolean;
}

export function isRateLimitAuthError(
  error: SupabaseAuthErrorLike | null | undefined
): boolean {
  if (!error) return false;
  return (
    error.status === 429 ||
    error.code === "over_email_send_rate_limit" ||
    error.code === "over_request_rate_limit"
  );
}

/**
 * Memetakan error Supabase Auth ke pesan bahasa Indonesia yang aman
 * tanpa membocorkan detail internal maupun memfasilitasi enumerasi akun.
 */
export function mapSupabaseAuthError(
  error: SupabaseAuthErrorLike | null | undefined,
  context: AuthActionContext
): MappedAuthError {
  const code = error?.code ?? "";
  const normalizedMessage = (error?.message ?? "").toLowerCase();

  if (isRateLimitAuthError(error)) {
    return {
      message:
        "Terlalu banyak permintaan dalam waktu singkat. Silakan tunggu beberapa menit sebelum mencoba lagi.",
      isRateLimited: true,
    };
  }

  if (
    code === "invalid_credentials" ||
    normalizedMessage.includes("invalid login credentials")
  ) {
    return {
      message: "Email atau kata sandi tidak sesuai.",
    };
  }

  if (
    code === "email_not_confirmed" ||
    normalizedMessage.includes("email not confirmed")
  ) {
    return {
      message:
        "Email Anda belum diverifikasi. Silakan buka tautan di kotak masuk atau kirim ulang email verifikasi.",
      isEmailNotConfirmed: true,
    };
  }

  if (code === "same_password") {
    return {
      message: "Kata sandi baru harus berbeda dari kata sandi sebelumnya.",
    };
  }

  if (code === "weak_password") {
    return {
      message:
        "Kata sandi terlalu lemah. Gunakan kombinasi huruf dan angka minimal 8 karakter.",
    };
  }

  if (
    code === "otp_expired" ||
    code === "flow_state_expired" ||
    code === "flow_state_not_found" ||
    code === "bad_code_verifier"
  ) {
    return {
      message:
        "Tautan verifikasi atau pemulihan tidak valid atau sudah kedaluwarsa. Silakan minta tautan baru.",
    };
  }

  if (
    code === "session_not_found" ||
    code === "refresh_token_not_found" ||
    code === "refresh_token_already_used"
  ) {
    return {
      message: "Sesi Anda telah berakhir. Silakan masuk kembali.",
    };
  }

  if (code === "user_already_exists" || code === "email_exists") {
    return {
      message:
        "Tidak dapat menyelesaikan pendaftaran untuk email tersebut. Jika Anda sudah memiliki akun, silakan masuk atau atur ulang kata sandi.",
    };
  }

  if (code === "signup_disabled" || code === "email_provider_disabled") {
    return {
      message: "Layanan pendaftaran akun sedang tidak tersedia sementara.",
    };
  }

  if (code === "user_banned") {
    return {
      message:
        "Akun Anda saat ini tidak dapat diakses. Silakan hubungi pengelola.",
    };
  }

  switch (context) {
    case "login":
      return {
        message: "Gagal masuk ke akun Anda. Silakan periksa kembali data dan coba lagi.",
      };
    case "register":
      return {
        message:
          "Gagal menyelesaikan pendaftaran akun. Silakan coba kembali beberapa saat lagi.",
      };
    case "reset":
      return {
        message:
          "Tidak dapat memproses permintaan pemulihan kata sandi saat ini. Silakan coba lagi.",
      };
    case "verify":
      return {
        message:
          "Tidak dapat mengirim ulang email verifikasi saat ini. Silakan coba lagi.",
      };
    case "update_password":
      return {
        message:
          "Gagal memperbarui kata sandi. Silakan pastikan sesi pemulihan masih aktif.",
      };
  }
}

export function mapAuthQueryError(
  code: string | null | undefined
): string | null {
  switch (code) {
    case "verification_failed":
      return "Verifikasi tautan gagal dilakukan. Silakan coba kembali atau kirim ulang email verifikasi.";
    case "otp_expired":
      return "Tautan verifikasi atau pemulihan sudah kedaluwarsa. Silakan minta tautan baru.";
    case "invalid_verification_link":
      return "Tautan verifikasi tidak lengkap atau tidak valid. Pastikan Anda membuka tautan terbaru dari email.";
    case "recovery_failed":
      return "Tautan pemulihan kata sandi tidak valid atau sudah kedaluwarsa. Silakan minta tautan baru.";
    default:
      return null;
  }
}
