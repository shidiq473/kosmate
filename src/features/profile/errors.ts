export interface ProfileActionState {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: Record<string, string>;
  updatedAt?: string;
}

export const INITIAL_PROFILE_ACTION_STATE: ProfileActionState = {
  status: "idle",
};

export class ProfileLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileLoadError";
  }
}

interface PostgrestErrorLike {
  code?: string;
  message?: string;
  details?: string | null;
}

export type ProfileErrorContext = "load" | "identity" | "privacy";

/**
 * Memetakan error database profil & privasi ke pesan Bahasa Indonesia yang aman
 * tanpa pernah membocorkan nama tabel, SQLSTATE, detail query, atau stack trace.
 */
export function mapProfileDbError(
  error: PostgrestErrorLike | null | undefined,
  context: ProfileErrorContext
): string {
  const message = error?.message ?? "";
  const code = error?.code ?? "";

  if (message.includes("INVALID_PROFILE_NAME")) {
    return "Nama tampilan harus berisi 2 hingga 100 karakter.";
  }

  if (message.includes("INVALID_PHONE_FORMAT")) {
    return "Format nomor telepon tidak valid. Gunakan 8 hingga 24 karakter angka.";
  }

  if (message.includes("INVALID_PAYMENT_INFO_LENGTH")) {
    return "Informasi pembayaran maksimal 200 karakter.";
  }

  if (message.includes("IMMUTABLE_PROFILE_SYSTEM_FIELDS")) {
    return "Kolom sistem akun tidak dapat diubah.";
  }

  if (message.includes("FORBIDDEN_ACTIVE_HOUSEHOLD")) {
    return "Perubahan preferensi kelompok tidak diizinkan.";
  }

  if (code === "42501") {
    return "Anda tidak memiliki izin untuk melakukan perubahan tersebut.";
  }

  switch (context) {
    case "load":
      return "Data profil belum dapat dimuat saat ini. Silakan coba beberapa saat lagi.";
    case "identity":
      return "Nama tampilan gagal disimpan. Silakan coba kembali beberapa saat lagi.";
    case "privacy":
      return "Pengaturan kontak dan privasi gagal disimpan. Silakan coba kembali beberapa saat lagi.";
  }
}
