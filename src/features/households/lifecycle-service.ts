import {
  rpcDeactivateOrLeaveMember,
  rpcUpdateHouseholdMemberRole,
  type KosMateSupabaseClient,
} from "@/lib/supabase/rpc";
import { buildHouseholdPath, ONBOARDING_ROUTE_PATH } from "./constants";
import {
  mapHouseholdLifecycleDbError,
  type HouseholdSettingsFieldErrors,
} from "./lifecycle-errors";
import {
  deactivateOrLeaveMemberSchema,
  extractHouseholdSettingsFieldErrors,
  updateHouseholdSettingsSchema,
  updateMemberRoleSchema,
} from "./lifecycle-schemas";
import {
  listUserActiveHouseholds,
  resolvePreferredHouseholdId,
} from "./queries";

export type ExecuteUpdateHouseholdSettingsResult =
  | {
      ok: true;
      householdId: string;
      updatedAt: string;
    }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: HouseholdSettingsFieldErrors;
    };

export type ExecuteUpdateMemberRoleResult =
  | {
      ok: true;
      householdId: string;
      userId: string;
      role: "admin" | "member";
    }
  | {
      ok: false;
      errorCode: string;
      message: string;
    };

export type ExecuteDeactivateOrLeaveMemberResult =
  | {
      ok: true;
      mode: "deactivated_other";
      householdId: string;
      userId: string;
      leftAt: string;
      redirectTo: null;
    }
  | {
      ok: true;
      mode: "left_self";
      householdId: string;
      userId: string;
      leftAt: string;
      redirectTo: string;
    }
  | {
      ok: false;
      errorCode: string;
      message: string;
    };

/**
 * Memperbarui metadata household (`name`, `description`, `address`, `timezone`).
 * Tidak pernah mengirim kolom sistem (`id`, `created_by`, `created_at`).
 * Validasi admin aktif diperiksa di service layer dan ditegakkan oleh RLS PostgreSQL
 * (`households_update_admin`) serta trigger `trg_households_guard`.
 */
export async function executeUpdateHouseholdSettingsForUser(
  supabase: KosMateSupabaseClient,
  callerUserId: string,
  rawInput: {
    householdId: string;
    name: string;
    timezone: string;
    address: string;
    description: string;
  }
): Promise<ExecuteUpdateHouseholdSettingsResult> {
  const parsed = updateHouseholdSettingsSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: "Mohon periksa kembali data pengaturan kelompok kos Anda.",
      fieldErrors: extractHouseholdSettingsFieldErrors(parsed.error.issues),
    };
  }

  const input = parsed.data;

  const { data: membership, error: memberError } = await supabase
    .from("household_members")
    .select("role, status")
    .eq("household_id", input.householdId)
    .eq("user_id", callerUserId)
    .eq("status", "active")
    .maybeSingle();

  if (memberError) {
    const mapped = mapHouseholdLifecycleDbError(memberError, "update_settings");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!membership) {
    const mapped = mapHouseholdLifecycleDbError(
      { message: "FORBIDDEN_NOT_MEMBER" },
      "update_settings"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  if (membership.role !== "admin") {
    const mapped = mapHouseholdLifecycleDbError(
      { message: "FORBIDDEN_NOT_ADMIN" },
      "update_settings"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  const { data: updatedRows, error: updateError } = await supabase
    .from("households")
    .update({
      name: input.name,
      timezone: input.timezone,
      address: input.address,
      description: input.description,
    })
    .eq("id", input.householdId)
    .select("id, updated_at");

  if (updateError) {
    const mapped = mapHouseholdLifecycleDbError(updateError, "update_settings");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  // Jangan pernah menganggap 0 baris hasil filter RLS sebagai sukses diam-diam.
  if (!updatedRows || updatedRows.length === 0 || !updatedRows[0]) {
    const mapped = mapHouseholdLifecycleDbError(
      { message: "FORBIDDEN_NOT_ADMIN" },
      "update_settings"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  return {
    ok: true,
    householdId: updatedRows[0].id,
    updatedAt: updatedRows[0].updated_at,
  };
}

/**
 * Mengubah role anggota aktif melalui RPC `public.update_household_member_role`.
 */
export async function executeUpdateHouseholdMemberRoleForUser(
  supabase: KosMateSupabaseClient,
  rawInput: {
    householdId: string;
    targetUserId: string;
    newRole: string;
  }
): Promise<ExecuteUpdateMemberRoleResult> {
  const parsed = updateMemberRoleSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Permintaan perubahan peran tidak valid.",
    };
  }

  const { data, error } = await rpcUpdateHouseholdMemberRole(supabase, {
    householdId: parsed.data.householdId,
    targetUserId: parsed.data.targetUserId,
    newRole: parsed.data.newRole,
  });

  if (error || !data) {
    const mapped = mapHouseholdLifecycleDbError(error, "update_role");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
    };
  }

  return {
    ok: true,
    householdId: parsed.data.householdId,
    userId: data.userId,
    role: data.role,
  };
}

/**
 * Menjalankan soft-deactivation atau keluar mandiri melalui RPC
 * `public.deactivate_or_leave_member`. Saat pengguna keluar sendiri, otomatis
 * menentukan tujuan redirect yang aman agar tidak terjebak di `/h/[householdId]`.
 */
export async function executeDeactivateOrLeaveMemberForUser(
  supabase: KosMateSupabaseClient,
  callerUserId: string,
  rawInput: {
    householdId: string;
    targetUserId: string;
  }
): Promise<ExecuteDeactivateOrLeaveMemberResult> {
  const parsed = deactivateOrLeaveMemberSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Permintaan keanggotaan tidak valid.",
    };
  }

  const { householdId, targetUserId } = parsed.data;
  const isSelf = targetUserId === callerUserId;

  const { data, error } = await rpcDeactivateOrLeaveMember(supabase, {
    householdId,
    targetUserId,
  });

  if (error || !data) {
    const mapped = mapHouseholdLifecycleDbError(
      error,
      isSelf ? "leave" : "deactivate"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
    };
  }

  if (!isSelf) {
    return {
      ok: true,
      mode: "deactivated_other",
      householdId,
      userId: data.userId,
      leftAt: data.leftAt,
      redirectTo: null,
    };
  }

  // Keluar mandiri sudah ter-commit di DB: resolusi redirect aman secara best-effort
  // agar gangguan baca preferensi tidak membuat pengguna gagal keluar atau terjebak.
  let nextHouseholdId: string | null = null;
  try {
    const [remainingActive, privacyRes] = await Promise.all([
      listUserActiveHouseholds(supabase, callerUserId),
      supabase
        .from("profile_sensitive_details")
        .select("active_household_id")
        .eq("user_id", callerUserId)
        .maybeSingle(),
    ]);

    const filteredRemaining = remainingActive.filter(
      (h) => h.householdId !== householdId
    );
    nextHouseholdId = resolvePreferredHouseholdId(
      filteredRemaining,
      privacyRes.data?.active_household_id ?? null
    );

    if (nextHouseholdId) {
      await supabase
        .from("profile_sensitive_details")
        .update({ active_household_id: nextHouseholdId })
        .eq("user_id", callerUserId);
    }
  } catch {
    nextHouseholdId = null;
  }

  const redirectTo = nextHouseholdId
    ? `${buildHouseholdPath(nextHouseholdId)}?left=1`
    : `${ONBOARDING_ROUTE_PATH}?left=1`;

  return {
    ok: true,
    mode: "left_self",
    householdId,
    userId: data.userId,
    leftAt: data.leftAt,
    redirectTo,
  };
}
