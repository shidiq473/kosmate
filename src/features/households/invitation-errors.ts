import type { HouseholdRole, InvitationStatus } from "@/domain";

export interface RevealedInvitationPayload {
  householdId: string;
  invitationId: string;
  codeHint: string;
  rawCode: string;
  inviteLink: string;
  role: HouseholdRole;
  invitedEmail: string | null;
  expiresAt: string;
}

export interface CreateInvitationActionState {
  status: "idle" | "success" | "error";
  householdId?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  revealedInvitation?: RevealedInvitationPayload;
}

export const INITIAL_CREATE_INVITATION_STATE: CreateInvitationActionState = {
  status: "idle",
};

export interface RevokeInvitationActionState {
  status: "idle" | "success" | "error";
  householdId?: string;
  invitationId?: string;
  message?: string;
}

export const INITIAL_REVOKE_INVITATION_STATE: RevokeInvitationActionState = {
  status: "idle",
};

/**
 * Menjaga agar state hasil aksi pembuatan undangan (termasuk kredensial sekali-tampil)
 * tidak pernah dipakai ulang pada household yang berbeda.
 */
export function resolveScopedCreateInvitationState(
  state: CreateInvitationActionState,
  householdId: string
): CreateInvitationActionState {
  if (state.status === "idle") return state;
  if (state.householdId !== householdId) {
    return INITIAL_CREATE_INVITATION_STATE;
  }
  if (
    state.revealedInvitation &&
    state.revealedInvitation.householdId !== householdId
  ) {
    return INITIAL_CREATE_INVITATION_STATE;
  }
  return state;
}

/**
 * Menjaga agar state pencabutan undangan hanya berlaku untuk pasangan
 * `(householdId, invitationId)` yang sama.
 */
export function resolveScopedRevokeInvitationState(
  state: RevokeInvitationActionState,
  householdId: string,
  invitationId: string
): RevokeInvitationActionState {
  if (state.status === "idle") return state;
  if (
    state.householdId !== householdId ||
    state.invitationId !== invitationId
  ) {
    return INITIAL_REVOKE_INVITATION_STATE;
  }
  return state;
}

export interface AcceptInvitationActionState {
  status: "idle" | "error";
  message?: string;
}

export const INITIAL_ACCEPT_INVITATION_STATE: AcceptInvitationActionState = {
  status: "idle",
};

interface PostgrestErrorLike {
  code?: string;
  message?: string;
  details?: string | null;
}

export type InvitationErrorContext = "create" | "revoke" | "preview" | "accept";

/**
 * Menghitung status efektif tampilan undangan di server/UI tanpa mengubah row DB.
 */
export function deriveEffectiveInvitationStatus(
  dbStatus: InvitationStatus,
  expiresAtIso: string,
  nowMs: number = Date.now()
): InvitationStatus {
  if (dbStatus === "pending") {
    const expiresMs = Date.parse(expiresAtIso);
    if (!Number.isNaN(expiresMs) && expiresMs <= nowMs) {
      return "expired";
    }
  }
  return dbStatus;
}

/**
 * Memetakan error database undangan ke pesan Bahasa Indonesia yang aman.
 * Tidak pernah mengembalikan token mentah, kode mentah, hash, SQLSTATE, atau detail DB.
 */
export function mapInvitationDbError(
  error: PostgrestErrorLike | null | undefined,
  context: InvitationErrorContext
): string {
  const message = error?.message ?? "";
  const code = error?.code ?? "";

  if (message.includes("UNAUTHENTICATED")) {
    return "Sesi Anda telah berakhir. Silakan masuk kembali.";
  }

  if (message.includes("FORBIDDEN_ADMIN_ONLY")) {
    return "Hanya Admin aktif kelompok kos ini yang dapat mengelola undangan.";
  }

  if (message.includes("INVALID_INVITED_EMAIL")) {
    return "Alamat email tujuan undangan tidak valid.";
  }

  if (message.includes("INVITEE_ALREADY_ACTIVE_MEMBER")) {
    return "Pengguna dengan email tersebut sudah terdaftar sebagai anggota aktif di kelompok ini.";
  }

  if (message.includes("INVITATION_EXPIRY_OUT_OF_RANGE")) {
    return "Masa berlaku undangan harus berada di antara 1 jam hingga 30 hari.";
  }

  if (message.includes("SINGLE_USE_INVITATION_REQUIRED")) {
    return "Undangan hanya mendukung satu kali penggunaan.";
  }

  if (message.includes("INVALID_INVITATION_HASH")) {
    return "Tautan atau kode undangan tidak valid.";
  }

  if (message.includes("INVITATION_NOT_FOUND")) {
    return "Undangan tidak ditemukan. Pastikan kode atau tautan yang Anda gunakan benar.";
  }

  if (message.includes("INVITATION_REVOKED")) {
    return "Undangan ini telah dicabut oleh Admin dan tidak dapat digunakan lagi.";
  }

  if (message.includes("INVITATION_ALREADY_USED")) {
    return "Undangan ini sudah digunakan sebelumnya dan tidak dapat dipakai ulang.";
  }

  if (message.includes("INVITATION_EXPIRED")) {
    return "Undangan ini telah kedaluwarsa. Minta undangan baru kepada Admin kelompok.";
  }

  if (message.includes("INVITATION_ALREADY_FINALIZED")) {
    return "Undangan ini sudah tidak aktif sehingga tidak dapat diubah atau dicabut lagi.";
  }

  if (message.includes("INVITATION_NOT_ACTIVE")) {
    return "Undangan ini sudah tidak aktif.";
  }

  if (message.includes("FORBIDDEN_EMAIL_MISMATCH")) {
    return "Undangan ini khusus untuk alamat email lain. Masuk dengan email yang sesuai untuk bergabung.";
  }

  if (message.includes("ALREADY_HOUSEHOLD_MEMBER")) {
    return "Anda sudah terdaftar sebagai anggota aktif di kelompok kos ini.";
  }

  if (code === "42501") {
    return "Anda tidak memiliki izin untuk melakukan operasi undangan ini.";
  }

  if (code === "23505") {
    return "Terjadi tabrakan kunci undangan. Silakan coba buat undangan kembali.";
  }

  switch (context) {
    case "create":
      return "Undangan belum dapat dibuat saat ini. Silakan coba kembali beberapa saat lagi.";
    case "revoke":
      return "Undangan belum dapat dicabut saat ini. Silakan coba kembali beberapa saat lagi.";
    case "preview":
      return "Informasi undangan belum dapat dimuat saat ini. Silakan coba kembali beberapa saat lagi.";
    case "accept":
      return "Undangan belum dapat diterima saat ini. Silakan coba kembali beberapa saat lagi.";
  }
}
