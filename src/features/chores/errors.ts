export type ChoreOperation =
  | "create_template"
  | "update_template"
  | "delete_template"
  | "schedule_assignment"
  | "complete_assignment"
  | "delete_assignment"
  | "load";

export type ChoreFieldName =
  | "title"
  | "description"
  | "frequency"
  | "isActive"
  | "choreId"
  | "assignedTo"
  | "scheduledDate"
  | "dueTime"
  | "notes";

export type ChoreFieldErrors = Partial<Record<ChoreFieldName, string>>;

export interface ChoreTemplateActionState {
  status: "idle" | "success" | "error";
  householdId: string | null;
  choreId: string | null;
  operation: "create_template" | "update_template" | "delete_template" | null;
  errorCode: string | null;
  message: string | null;
  fieldErrors: ChoreFieldErrors;
}

export const INITIAL_CHORE_TEMPLATE_STATE: ChoreTemplateActionState = {
  status: "idle",
  householdId: null,
  choreId: null,
  operation: null,
  errorCode: null,
  message: null,
  fieldErrors: {},
};

export interface ChoreAssignmentActionState {
  status: "idle" | "success" | "error";
  householdId: string | null;
  assignmentId: string | null;
  nextAssignmentId: string | null;
  operation:
    | "schedule_assignment"
    | "complete_assignment"
    | "delete_assignment"
    | null;
  errorCode: string | null;
  message: string | null;
  fieldErrors: ChoreFieldErrors;
}

export const INITIAL_CHORE_ASSIGNMENT_STATE: ChoreAssignmentActionState = {
  status: "idle",
  householdId: null,
  assignmentId: null,
  nextAssignmentId: null,
  operation: null,
  errorCode: null,
  message: null,
  fieldErrors: {},
};

export class ChoreLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChoreLoadError";
  }
}

export function resolveScopedChoreTemplateState(
  state: ChoreTemplateActionState,
  householdId: string,
  choreId?: string | null
): ChoreTemplateActionState {
  if (state.status === "idle" || state.householdId !== householdId) {
    return INITIAL_CHORE_TEMPLATE_STATE;
  }
  if (choreId !== undefined && state.choreId !== choreId) {
    return INITIAL_CHORE_TEMPLATE_STATE;
  }
  return state;
}

export function resolveScopedChoreAssignmentState(
  state: ChoreAssignmentActionState,
  householdId: string,
  assignmentId?: string | null
): ChoreAssignmentActionState {
  if (state.status === "idle" || state.householdId !== householdId) {
    return INITIAL_CHORE_ASSIGNMENT_STATE;
  }
  if (assignmentId !== undefined && state.assignmentId !== assignmentId) {
    return INITIAL_CHORE_ASSIGNMENT_STATE;
  }
  return state;
}

export interface MappedChoreError {
  errorCode: string;
  message: string;
  fieldErrors?: ChoreFieldErrors;
}

const KNOWN_CHORE_ERROR_TOKENS = [
  "UNAUTHENTICATED",
  "FORBIDDEN_NOT_MEMBER",
  "FORBIDDEN_NOT_ADMIN",
  "FORBIDDEN_ADMIN_ONLY",
  "FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN",
  "CHORE_ASSIGNMENT_NOT_FOUND",
  "CHORE_NOT_FOUND",
  "CHORE_INACTIVE",
  "CHORE_ALREADY_COMPLETED",
  "CHORE_ASSIGNMENT_NOT_PENDING",
  "ASSIGNEE_NOT_ACTIVE_MEMBER",
  "DUPLICATE_CHORE_CYCLE",
  "chore_assignments_unique_cycle",
  "INVALID_INITIAL_CHORE_STATE",
  "IMMUTABLE_CHORE_IDENTITY",
  "IMMUTABLE_CHORE_ASSIGNMENT_FIELDS",
  "INVALID_DATE_FORMAT",
  "INVALID_TIME_FORMAT",
  "INVALID_MONTH_FORMAT",
  "INVALID_TIMEZONE",
] as const;

/**
 * Memetakan error database jadwal piket ke pesan Bahasa Indonesia yang jelas
 * dan aman tanpa membocorkan nama tabel, query, atau detail SQL mentah.
 */
export function mapChoreDbError(
  error: { code?: string | null; message?: string | null } | null | undefined,
  operation: ChoreOperation
): MappedChoreError {
  const code = error?.code ?? "";
  const rawMessage = error?.message ?? "";

  for (const token of KNOWN_CHORE_ERROR_TOKENS) {
    if (rawMessage.includes(token) || code === token) {
      return mapChoreErrorToken(token, operation);
    }
  }

  if (code === "23505") {
    return mapChoreErrorToken("DUPLICATE_CHORE_CYCLE", operation);
  }

  if (code === "42501") {
    return {
      errorCode: "FORBIDDEN_NOT_ADMIN",
      message:
        operation === "complete_assignment"
          ? "Penyelesaian tugas harus dilakukan melalui alur resmi oleh penanggung jawab atau Admin."
          : "Anda tidak memiliki izin untuk mengelola jadwal piket ini.",
    };
  }

  if (code === "23503") {
    return {
      errorCode: "CHORE_NOT_FOUND",
      message:
        "Tugas master atau anggota yang dipilih sudah tidak tersedia pada kelompok kos ini.",
    };
  }

  if (code === "23514") {
    return {
      errorCode: "VALIDATION_ERROR",
      message:
        "Data tugas piket tidak memenuhi batas ketentuan. Periksa judul, deskripsi, atau catatan Anda.",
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
      operation === "load"
        ? "Data jadwal piket belum dapat dimuat saat ini. Silakan coba kembali."
        : operation === "complete_assignment"
          ? "Tugas piket belum dapat ditandai selesai saat ini. Silakan coba kembali."
          : operation === "schedule_assignment"
            ? "Jadwal piket belum dapat dibuat saat ini. Silakan coba kembali."
            : "Perubahan tugas piket belum dapat disimpan saat ini. Silakan coba kembali.",
  };
}

function mapChoreErrorToken(
  token: (typeof KNOWN_CHORE_ERROR_TOKENS)[number],
  operation: ChoreOperation
): MappedChoreError {
  switch (token) {
    case "UNAUTHENTICATED":
      return {
        errorCode: "UNAUTHENTICATED",
        message: "Sesi login Anda telah berakhir. Silakan masuk kembali.",
      };
    case "FORBIDDEN_NOT_MEMBER":
      return {
        errorCode: "FORBIDDEN_NOT_MEMBER",
        message: "Anda bukan anggota aktif kelompok kos ini.",
      };
    case "FORBIDDEN_NOT_ADMIN":
    case "FORBIDDEN_ADMIN_ONLY":
      return {
        errorCode: "FORBIDDEN_NOT_ADMIN",
        message:
          "Hanya Admin aktif kelompok kos yang dapat mengelola tugas master dan penjadwalan piket.",
      };
    case "FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN":
      return {
        errorCode: "FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN",
        message:
          "Hanya anggota yang ditugaskan atau Admin aktif kelompok kos yang dapat menandai tugas ini selesai.",
      };
    case "CHORE_ASSIGNMENT_NOT_FOUND":
      return {
        errorCode: "CHORE_ASSIGNMENT_NOT_FOUND",
        message: "Jadwal piket tidak ditemukan pada kelompok kos ini.",
      };
    case "CHORE_NOT_FOUND":
      return {
        errorCode: "CHORE_NOT_FOUND",
        message: "Tugas master tidak ditemukan pada kelompok kos ini.",
        fieldErrors:
          operation === "schedule_assignment"
            ? { choreId: "Pilih tugas master aktif yang valid." }
            : undefined,
      };
    case "CHORE_INACTIVE":
      return {
        errorCode: "CHORE_INACTIVE",
        message:
          "Tugas master sedang nonaktif sehingga tidak dapat dijadwalkan ulang. Aktifkan kembali terlebih dahulu.",
        fieldErrors: { choreId: "Tugas master harus berstatus Aktif." },
      };
    case "CHORE_ALREADY_COMPLETED":
      return {
        errorCode: "CHORE_ALREADY_COMPLETED",
        message: "Jadwal piket ini sudah ditandai selesai sebelumnya.",
      };
    case "CHORE_ASSIGNMENT_NOT_PENDING":
      return {
        errorCode: "CHORE_ASSIGNMENT_NOT_PENDING",
        message:
          "Hanya jadwal piket yang belum selesai yang dapat dihapus oleh Admin.",
      };
    case "ASSIGNEE_NOT_ACTIVE_MEMBER":
      return {
        errorCode: "ASSIGNEE_NOT_ACTIVE_MEMBER",
        message:
          "Penanggung jawab yang dipilih bukan anggota aktif kelompok kos ini.",
        fieldErrors: { assignedTo: "Pilih anggota aktif kelompok kos." },
      };
    case "DUPLICATE_CHORE_CYCLE":
    case "chore_assignments_unique_cycle":
      return {
        errorCode: "DUPLICATE_CHORE_CYCLE",
        message:
          "Tugas ini sudah memiliki jadwal pada tanggal siklus yang sama. Pilih tanggal lain atau periksa tab Mendatang & Terlambat.",
        fieldErrors: {
          scheduledDate: "Tanggal siklus ini sudah terpakai untuk tugas tersebut.",
        },
      };
    case "INVALID_INITIAL_CHORE_STATE":
      return {
        errorCode: "INVALID_INITIAL_CHORE_STATE",
        message: "Status awal jadwal piket tidak valid.",
      };
    case "IMMUTABLE_CHORE_IDENTITY":
    case "IMMUTABLE_CHORE_ASSIGNMENT_FIELDS":
      return {
        errorCode: "IMMUTABLE_CHORE_IDENTITY",
        message: "Identitas sistem tugas piket tidak dapat diubah.",
      };
    case "INVALID_DATE_FORMAT":
      return {
        errorCode: "INVALID_DATE_FORMAT",
        message: "Format tanggal jadwal tidak valid. Gunakan format YYYY-MM-DD.",
        fieldErrors: { scheduledDate: "Pilih tanggal yang valid." },
      };
    case "INVALID_TIME_FORMAT":
      return {
        errorCode: "INVALID_TIME_FORMAT",
        message: "Format batas jam tidak valid. Gunakan format JJ:MM (00:00–23:59).",
        fieldErrors: { dueTime: "Gunakan format jam valid (mis. 21:00)." },
      };
    case "INVALID_MONTH_FORMAT":
      return {
        errorCode: "INVALID_MONTH_FORMAT",
        message: "Format filter bulan tidak valid. Gunakan format YYYY-MM.",
      };
    case "INVALID_TIMEZONE":
      return {
        errorCode: "INVALID_TIMEZONE",
        message: "Zona waktu kelompok kos tidak valid.",
      };
  }
}
