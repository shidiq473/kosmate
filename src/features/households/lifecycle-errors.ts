export type HouseholdLifecycleOperation =
  | "update_settings"
  | "update_role"
  | "deactivate"
  | "leave"
  | "load";

export type HouseholdSettingsFieldName =
  | "name"
  | "timezone"
  | "address"
  | "description";

export type HouseholdSettingsFieldErrors = Partial<
  Record<HouseholdSettingsFieldName, string>
>;

export interface UpdateHouseholdSettingsActionState {
  status: "idle" | "success" | "error";
  householdId: string | null;
  errorCode: string | null;
  message: string | null;
  fieldErrors: HouseholdSettingsFieldErrors;
  updatedAt: string | null;
}

export const INITIAL_UPDATE_HOUSEHOLD_SETTINGS_STATE: UpdateHouseholdSettingsActionState =
  {
    status: "idle",
    householdId: null,
    errorCode: null,
    message: null,
    fieldErrors: {},
    updatedAt: null,
  };

export interface MemberLifecycleActionState {
  status: "idle" | "success" | "error";
  householdId: string | null;
  targetUserId: string | null;
  operation: "update_role" | "deactivate" | "leave" | null;
  errorCode: string | null;
  message: string | null;
}

export const INITIAL_MEMBER_LIFECYCLE_STATE: MemberLifecycleActionState = {
  status: "idle",
  householdId: null,
  targetUserId: null,
  operation: null,
  errorCode: null,
  message: null,
};

export function resolveScopedUpdateHouseholdSettingsState(
  state: UpdateHouseholdSettingsActionState,
  householdId: string
): UpdateHouseholdSettingsActionState {
  if (state.status === "idle" || state.householdId !== householdId) {
    return INITIAL_UPDATE_HOUSEHOLD_SETTINGS_STATE;
  }
  return state;
}

export function resolveScopedMemberLifecycleState(
  state: MemberLifecycleActionState,
  householdId: string,
  targetUserId: string
): MemberLifecycleActionState {
  if (
    state.status === "idle" ||
    state.householdId !== householdId ||
    state.targetUserId !== targetUserId
  ) {
    return INITIAL_MEMBER_LIFECYCLE_STATE;
  }
  return state;
}

export interface MappedHouseholdLifecycleError {
  errorCode: string;
  message: string;
  fieldErrors?: HouseholdSettingsFieldErrors;
}

const KNOWN_LIFECYCLE_ERROR_TOKENS = [
  "LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE",
  "NON_ZERO_BALANCE_OR_PENDING",
  "FORBIDDEN_NOT_SELF_OR_ADMIN",
  "FORBIDDEN_NOT_ADMIN",
  "FORBIDDEN_ADMIN_ONLY",
  "FORBIDDEN_NOT_MEMBER",
  "MEMBER_NOT_ACTIVE",
  "IMMUTABLE_HOUSEHOLD_IDENTITY",
  "INVALID_HOUSEHOLD_NAME",
  "INVALID_TIMEZONE",
  "UNAUTHENTICATED",
] as const;

/**
 * Memetakan error database pengaturan kos & siklus hidup anggota ke pesan
 * Bahasa Indonesia yang jelas dan aman tanpa membocorkan SQL/nama tabel mentah.
 */
export function mapHouseholdLifecycleDbError(
  error: { code?: string | null; message?: string | null } | null | undefined,
  operation: HouseholdLifecycleOperation
): MappedHouseholdLifecycleError {
  const code = error?.code ?? "";
  const rawMessage = error?.message ?? "";

  for (const token of KNOWN_LIFECYCLE_ERROR_TOKENS) {
    if (rawMessage.includes(token) || code === token) {
      return mapLifecycleErrorToken(token, operation);
    }
  }

  if (code === "42501") {
    return {
      errorCode: "FORBIDDEN_NOT_ADMIN",
      message:
        operation === "update_settings"
          ? "Hanya Admin aktif kelompok kos yang dapat mengubah pengaturan kos."
          : "Anda tidak memiliki izin untuk menjalankan tindakan keanggotaan ini.",
    };
  }

  if (code === "23514") {
    return {
      errorCode: "VALIDATION_ERROR",
      message:
        "Nilai yang dimasukkan tidak memenuhi batas ketentuan kelompok kos. Periksa nama, alamat, deskripsi, atau zona waktu.",
    };
  }

  if (code === "57014") {
    return {
      errorCode: "TIMEOUT",
      message:
        "Permintaan melebihi batas waktu. Silakan muat ulang halaman dan coba kembali.",
    };
  }

  return {
    errorCode: "INTERNAL_ERROR",
    message:
      operation === "update_settings"
        ? "Pengaturan kelompok kos belum dapat disimpan saat ini. Silakan coba kembali."
        : operation === "update_role"
          ? "Peran anggota belum dapat diperbarui saat ini. Silakan coba kembali."
          : operation === "deactivate"
            ? "Anggota belum dapat dinonaktifkan saat ini. Silakan coba kembali."
            : operation === "leave"
              ? "Permintaan keluar dari kelompok kos belum dapat diproses saat ini. Silakan coba kembali."
              : "Data pengaturan dan keanggotaan belum dapat dimuat saat ini. Silakan coba kembali.",
  };
}

function mapLifecycleErrorToken(
  errorCode: string,
  operation: HouseholdLifecycleOperation
): MappedHouseholdLifecycleError {
  switch (errorCode) {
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
    case "FORBIDDEN_NOT_ADMIN":
    case "FORBIDDEN_ADMIN_ONLY":
      return {
        errorCode: "FORBIDDEN_NOT_ADMIN",
        message:
          operation === "update_settings"
            ? "Hanya Admin aktif kelompok kos yang dapat mengubah pengaturan kos."
            : "Hanya Admin aktif kelompok kos yang dapat mengelola peran anggota.",
      };
    case "FORBIDDEN_NOT_SELF_OR_ADMIN":
      return {
        errorCode,
        message:
          "Hanya anggota yang bersangkutan atau Admin aktif kelompok kos yang dapat menonaktifkan keanggotaan ini.",
      };
    case "MEMBER_NOT_ACTIVE":
      return {
        errorCode,
        message:
          "Anggota tersebut tidak ditemukan atau sudah berstatus nonaktif di kelompok kos ini.",
      };
    case "LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE":
      return {
        errorCode,
        message:
          operation === "update_role"
            ? "Admin terakhir tidak dapat diturunkan menjadi Anggota. Angkat anggota aktif lain menjadi Admin terlebih dahulu."
            : "Admin terakhir tidak dapat keluar atau dinonaktifkan. Angkat anggota aktif lain menjadi Admin terlebih dahulu.",
      };
    case "NON_ZERO_BALANCE_OR_PENDING":
      return {
        errorCode,
        message:
          "Keanggotaan belum dapat dinonaktifkan karena masih terdapat saldo belum impas (bukan Rp 0) atau pelunasan berstatus Menunggu Konfirmasi. Selesaikan melalui menu Tagihan & Saldo terlebih dahulu.",
      };
    case "INVALID_HOUSEHOLD_NAME":
      return {
        errorCode,
        message: "Nama kelompok kos harus berisi antara 2 hingga 100 karakter.",
        fieldErrors: {
          name: "Nama kelompok kos minimal 2 dan maksimal 100 karakter.",
        },
      };
    case "INVALID_TIMEZONE":
      return {
        errorCode,
        message: "Zona waktu IANA yang dipilih tidak valid atau tidak didukung.",
        fieldErrors: {
          timezone: "Pilih zona waktu IANA yang valid.",
        },
      };
    case "IMMUTABLE_HOUSEHOLD_IDENTITY":
      return {
        errorCode,
        message:
          "Identitas sistem kelompok kos tidak dapat diubah melalui pengaturan.",
      };
    default:
      return {
        errorCode: "INTERNAL_ERROR",
        message: "Permintaan belum dapat diproses saat ini.",
      };
  }
}
