import type { HouseholdRole, SettlementStatus } from "@/domain";
import {
  type KosMateSupabaseClient,
  rpcCancelPendingSettlement,
  rpcConfirmSettlement,
  rpcRecordSettlement,
  rpcRemindOrEscalatePendingSettlement,
  rpcReverseCompletedSettlement,
} from "@/lib/supabase/rpc";
import { type SettlementFieldErrors, mapSettlementDbError } from "./errors";
import {
  type RawRecordSettlementInput,
  confirmSettlementSchema,
  parseAndValidateRecordSettlementInput,
  reverseCompletedSettlementSchema,
  validateCancelPendingSettlementInput,
  validateRemindOrEscalateInput,
} from "./schemas";

interface CallerContext {
  role: HouseholdRole;
  timezone: string;
  activeMemberIds: Set<string>;
}

async function verifyCallerAndHousehold(
  supabase: KosMateSupabaseClient,
  householdId: string,
  userId: string
): Promise<
  | { ok: true; ctx: CallerContext }
  | { ok: false; errorCode: string; message: string }
> {
  const [membershipRes, householdRes, activeMembersRes] = await Promise.all([
    supabase
      .from("household_members")
      .select("role, status")
      .eq("household_id", householdId)
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle(),
    supabase
      .from("households")
      .select("timezone")
      .eq("id", householdId)
      .maybeSingle(),
    supabase
      .from("household_members")
      .select("user_id")
      .eq("household_id", householdId)
      .eq("status", "active"),
  ]);

  if (membershipRes.error || householdRes.error || activeMembersRes.error) {
    const mapped = mapSettlementDbError(
      membershipRes.error ?? householdRes.error ?? activeMembersRes.error,
      "load"
    );
    return { ok: false, errorCode: mapped.errorCode, message: mapped.message };
  }

  if (!membershipRes.data || !householdRes.data) {
    return {
      ok: false,
      errorCode: "FORBIDDEN_NOT_MEMBER",
      message: "Anda bukan anggota aktif kelompok kos ini.",
    };
  }

  return {
    ok: true,
    ctx: {
      role: membershipRes.data.role,
      timezone: householdRes.data.timezone,
      activeMemberIds: new Set(
        (activeMembersRes.data ?? []).map((m) => m.user_id)
      ),
    },
  };
}

export type RecordSettlementServiceResult =
  | {
      ok: true;
      settlementId: string;
      status: SettlementStatus;
      replayed: boolean;
    }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: SettlementFieldErrors;
    };

export async function executeRecordSettlementForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  raw: RawRecordSettlementInput
): Promise<RecordSettlementServiceResult> {
  const guard = await verifyCallerAndHousehold(
    supabase,
    raw.householdId,
    userId
  );
  if (!guard.ok) {
    return {
      ok: false,
      errorCode: guard.errorCode,
      message: guard.message,
      fieldErrors: {},
    };
  }

  const parsed = parseAndValidateRecordSettlementInput(raw, {
    callerUserId: userId,
    householdTimezone: guard.ctx.timezone,
    activeMemberIds: guard.ctx.activeMemberIds,
  });
  if (!parsed.ok) {
    return parsed;
  }

  const { data, error } = await rpcRecordSettlement(supabase, parsed.data);
  if (error || !data) {
    const mapped = mapSettlementDbError(error, "record");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return {
    ok: true,
    settlementId: data.settlementId,
    status: data.status,
    replayed: data.replayed,
  };
}

export type SettlementMutationServiceResult =
  | { ok: true; settlementId: string; message: string }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: SettlementFieldErrors;
    };

export async function executeConfirmSettlementForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  raw: { householdId: string; settlementId: string }
): Promise<SettlementMutationServiceResult> {
  const parsed = confirmSettlementSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_FOUND",
      message: parsed.error.issues[0]?.message ?? "ID pelunasan tidak valid.",
      fieldErrors: {},
    };
  }

  const guard = await verifyCallerAndHousehold(
    supabase,
    parsed.data.householdId,
    userId
  );
  if (!guard.ok) {
    return {
      ok: false,
      errorCode: guard.errorCode,
      message: guard.message,
      fieldErrors: {},
    };
  }

  const { data: existing, error: fetchErr } = await supabase
    .from("settlements")
    .select("id, household_id, entry_type, payer_id, payee_id, status")
    .eq("id", parsed.data.settlementId)
    .eq("household_id", parsed.data.householdId)
    .maybeSingle();

  if (fetchErr) {
    const mapped = mapSettlementDbError(fetchErr, "confirm");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!existing) {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_FOUND",
      message: "Data pelunasan tidak ditemukan di kelompok kos ini.",
      fieldErrors: {},
    };
  }

  if (existing.payee_id !== userId && guard.ctx.role !== "admin") {
    return {
      ok: false,
      errorCode: "FORBIDDEN_NOT_PAYEE_OR_ADMIN",
      message:
        "Hanya penerima dana (payee) atau Admin aktif kelompok yang dapat mengonfirmasi pelunasan ini.",
      fieldErrors: {},
    };
  }

  if (existing.status !== "pending" || existing.entry_type !== "payment") {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_PENDING",
      message:
        "Tindakan ini hanya berlaku untuk pelunasan berstatus Menunggu Konfirmasi.",
      fieldErrors: {},
    };
  }

  const { data, error } = await rpcConfirmSettlement(
    supabase,
    parsed.data.settlementId
  );
  if (error || !data) {
    const mapped = mapSettlementDbError(error, "confirm");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return {
    ok: true,
    settlementId: data.settlementId,
    message: "Pembayaran berhasil dikonfirmasi. Saldo terkonfirmasi telah diperbarui.",
  };
}

export async function executeCancelPendingSettlementForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  raw: { householdId: string; settlementId: string; reason?: string | null }
): Promise<SettlementMutationServiceResult> {
  const baseParsed = confirmSettlementSchema.safeParse(raw);
  if (!baseParsed.success) {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_FOUND",
      message: baseParsed.error.issues[0]?.message ?? "ID pelunasan tidak valid.",
      fieldErrors: {},
    };
  }

  const guard = await verifyCallerAndHousehold(
    supabase,
    baseParsed.data.householdId,
    userId
  );
  if (!guard.ok) {
    return {
      ok: false,
      errorCode: guard.errorCode,
      message: guard.message,
      fieldErrors: {},
    };
  }

  const { data: existing, error: fetchErr } = await supabase
    .from("settlements")
    .select("id, household_id, entry_type, payer_id, payee_id, status")
    .eq("id", baseParsed.data.settlementId)
    .eq("household_id", baseParsed.data.householdId)
    .maybeSingle();

  if (fetchErr) {
    const mapped = mapSettlementDbError(fetchErr, "cancel");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!existing) {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_FOUND",
      message: "Data pelunasan tidak ditemukan di kelompok kos ini.",
      fieldErrors: {},
    };
  }

  const isPayer = existing.payer_id === userId;
  const isPayee = existing.payee_id === userId;
  const isAdmin = guard.ctx.role === "admin";

  if (!isPayer && !isPayee && !isAdmin) {
    return {
      ok: false,
      errorCode: "FORBIDDEN_ACTOR",
      message:
        "Hanya pembayar, penerima, atau Admin aktif kelompok yang dapat membatalkan pelunasan tertunda ini.",
      fieldErrors: {},
    };
  }

  if (existing.status !== "pending" || existing.entry_type !== "payment") {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_PENDING",
      message:
        "Tindakan ini hanya berlaku untuk pelunasan berstatus Menunggu Konfirmasi.",
      fieldErrors: {},
    };
  }

  const validated = validateCancelPendingSettlementInput(raw, {
    isCallerPayer: isPayer,
  });
  if (!validated.ok) {
    return validated;
  }

  const { data, error } = await rpcCancelPendingSettlement(supabase, {
    settlementId: validated.data.settlementId,
    reason: validated.data.reason,
  });
  if (error || !data) {
    const mapped = mapSettlementDbError(error, "cancel");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return {
    ok: true,
    settlementId: data.settlementId,
    message: "Pelunasan tertunda telah dibatalkan dan reservasi saldo dilepas.",
  };
}

export async function executeReverseCompletedSettlementForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  raw: {
    householdId: string;
    settlementId: string;
    idempotencyKey: string;
    reason: string;
  }
): Promise<
  | {
      ok: true;
      originalSettlementId: string;
      reversalSettlementId: string;
      message: string;
    }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: SettlementFieldErrors;
    }
> {
  const parsed = reverseCompletedSettlementSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: SettlementFieldErrors = {};
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === "reason") fieldErrors.reason = issue.message;
    }
    return {
      ok: false,
      errorCode: fieldErrors.reason ? "REASON_REQUIRED" : "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Periksa kembali alasan reversal.",
      fieldErrors,
    };
  }

  const guard = await verifyCallerAndHousehold(
    supabase,
    parsed.data.householdId,
    userId
  );
  if (!guard.ok) {
    return {
      ok: false,
      errorCode: guard.errorCode,
      message: guard.message,
      fieldErrors: {},
    };
  }

  const { data: existing, error: fetchErr } = await supabase
    .from("settlements")
    .select("id, household_id, entry_type, payer_id, payee_id, status, reversed_at")
    .eq("id", parsed.data.settlementId)
    .eq("household_id", parsed.data.householdId)
    .maybeSingle();

  if (fetchErr) {
    const mapped = mapSettlementDbError(fetchErr, "reverse");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!existing) {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_FOUND",
      message: "Data pelunasan tidak ditemukan di kelompok kos ini.",
      fieldErrors: {},
    };
  }

  if (existing.payee_id !== userId && guard.ctx.role !== "admin") {
    return {
      ok: false,
      errorCode: "FORBIDDEN_NOT_PAYEE_OR_ADMIN",
      message:
        "Hanya penerima dana (payee) atau Admin aktif kelompok yang dapat melakukan reversal.",
      fieldErrors: {},
    };
  }

  // Jangan menolak `reversed_at !== null` secara lokal agar retry idempotent
  // dengan kunci sama tetap mencapai RPC dan mengembalikan hasil reversal awal.
  if (existing.status !== "completed" || existing.entry_type !== "payment") {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_REVERSIBLE",
      message:
        "Hanya pembayaran awal berstatus Terkonfirmasi yang dapat direversal.",
      fieldErrors: {},
    };
  }

  const { data, error } = await rpcReverseCompletedSettlement(supabase, {
    settlementId: parsed.data.settlementId,
    reason: parsed.data.reason,
    idempotencyKey: parsed.data.idempotencyKey,
  });

  if (error || !data) {
    const mapped = mapSettlementDbError(error, "reverse");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return {
    ok: true,
    originalSettlementId: data.originalSettlementId,
    reversalSettlementId: data.reversalSettlementId,
    message:
      "Reversal non-destruktif berhasil dicatat. Saldo kelompok telah dikembalikan sesuai jurnal kompensasi.",
  };
}

export async function executeRemindOrEscalateSettlementForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  raw: {
    householdId: string;
    settlementId: string;
    action: string;
    note?: string | null;
  }
): Promise<SettlementMutationServiceResult> {
  const validated = validateRemindOrEscalateInput(raw);
  if (!validated.ok) {
    return validated;
  }

  const guard = await verifyCallerAndHousehold(
    supabase,
    validated.data.householdId,
    userId
  );
  if (!guard.ok) {
    return {
      ok: false,
      errorCode: guard.errorCode,
      message: guard.message,
      fieldErrors: {},
    };
  }

  const { data: existing, error: fetchErr } = await supabase
    .from("settlements")
    .select("id, household_id, entry_type, payer_id, payee_id, status")
    .eq("id", validated.data.settlementId)
    .eq("household_id", validated.data.householdId)
    .maybeSingle();

  if (fetchErr) {
    const mapped = mapSettlementDbError(fetchErr, validated.data.action);
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!existing) {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_FOUND",
      message: "Data pelunasan tidak ditemukan di kelompok kos ini.",
      fieldErrors: {},
    };
  }

  if (existing.status !== "pending" || existing.entry_type !== "payment") {
    return {
      ok: false,
      errorCode: "SETTLEMENT_NOT_PENDING",
      message:
        "Tindakan ini hanya berlaku untuk pelunasan berstatus Menunggu Konfirmasi.",
      fieldErrors: {},
    };
  }

  if (validated.data.action === "remind" && existing.payer_id !== userId) {
    return {
      ok: false,
      errorCode: "FORBIDDEN_ACTOR",
      message: "Hanya pengirim (payer) yang dapat mengirim pengingat konfirmasi.",
      fieldErrors: {},
    };
  }

  if (
    validated.data.action === "escalate" &&
    existing.payer_id !== userId &&
    existing.payee_id !== userId
  ) {
    return {
      ok: false,
      errorCode: "FORBIDDEN_ACTOR",
      message:
        "Hanya pengirim atau penerima yang dapat mengeskalasi pembayaran tertunda ini.",
      fieldErrors: {},
    };
  }

  const { data, error } = await rpcRemindOrEscalatePendingSettlement(supabase, {
    settlementId: validated.data.settlementId,
    action: validated.data.action,
    note: validated.data.note,
  });

  if (error || !data) {
    const mapped = mapSettlementDbError(error, validated.data.action);
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return {
    ok: true,
    settlementId: data.settlementId,
    message:
      validated.data.action === "remind"
        ? "Pengingat konfirmasi berhasil dicatat (jeda berikutnya 24 jam)."
        : "Pembayaran tertunda berhasil dieskalasi ke Admin kelompok.",
  };
}
