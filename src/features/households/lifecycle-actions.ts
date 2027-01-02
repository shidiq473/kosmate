"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { HOUSEHOLD_ROLE_LABELS } from "@/domain";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  buildHouseholdMembersPath,
  buildHouseholdPath,
  buildHouseholdSettingsPath,
  DASHBOARD_ENTRY_ROUTE_PATH,
  ONBOARDING_ROUTE_PATH,
} from "./constants";
import type {
  MemberLifecycleActionState,
  UpdateHouseholdSettingsActionState,
} from "./lifecycle-errors";
import {
  executeDeactivateOrLeaveMemberForUser,
  executeUpdateHouseholdMemberRoleForUser,
  executeUpdateHouseholdSettingsForUser,
} from "./lifecycle-service";

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function buildSessionExpiredLoginUrl(nextPath: string): string {
  return `/login?next=${encodeURIComponent(nextPath)}&reason=session_expired`;
}

function revalidateHouseholdLifecyclePaths(householdId: string): void {
  const rootPath = buildHouseholdPath(householdId);
  revalidatePath("/h", "layout");
  revalidatePath(rootPath, "layout");
  revalidatePath(rootPath);
  revalidatePath(buildHouseholdSettingsPath(householdId));
  revalidatePath(buildHouseholdMembersPath(householdId));
  revalidatePath(ONBOARDING_ROUTE_PATH);
  revalidatePath(DASHBOARD_ENTRY_ROUTE_PATH);
}

/**
 * Server Action pembaruan informasi kelompok kos (`/h/[householdId]/settings`).
 * Mengabaikan kolom sistem (`id`, `created_by`, `created_at`) dari browser.
 */
export async function updateHouseholdSettingsAction(
  _prevState: UpdateHouseholdSettingsActionState,
  formData: FormData
): Promise<UpdateHouseholdSettingsActionState> {
  const householdId = readString(formData, "householdId").trim();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(
      buildSessionExpiredLoginUrl(
        householdId ? buildHouseholdSettingsPath(householdId) : ONBOARDING_ROUTE_PATH
      )
    );
  }

  const result = await executeUpdateHouseholdSettingsForUser(
    supabase,
    user.id,
    {
      householdId,
      name: readString(formData, "name"),
      timezone: readString(formData, "timezone"),
      address: readString(formData, "address"),
      description: readString(formData, "description"),
    }
  );

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
      updatedAt: null,
    };
  }

  revalidateHouseholdLifecyclePaths(result.householdId);
  return {
    status: "success",
    householdId: result.householdId,
    errorCode: null,
    message: "Pengaturan kelompok kos berhasil disimpan.",
    fieldErrors: {},
    updatedAt: result.updatedAt,
  };
}

/**
 * Server Action pengubahan peran anggota via RPC `update_household_member_role`.
 */
export async function updateHouseholdMemberRoleAction(
  _prevState: MemberLifecycleActionState,
  formData: FormData
): Promise<MemberLifecycleActionState> {
  const householdId = readString(formData, "householdId").trim();
  const targetUserId = readString(formData, "targetUserId").trim();
  const newRole = readString(formData, "newRole").trim();

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(
      buildSessionExpiredLoginUrl(
        householdId ? buildHouseholdMembersPath(householdId) : ONBOARDING_ROUTE_PATH
      )
    );
  }

  const result = await executeUpdateHouseholdMemberRoleForUser(supabase, {
    householdId,
    targetUserId,
    newRole,
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      targetUserId,
      operation: "update_role",
      errorCode: result.errorCode,
      message: result.message,
    };
  }

  revalidateHouseholdLifecyclePaths(result.householdId);
  return {
    status: "success",
    householdId: result.householdId,
    targetUserId: result.userId,
    operation: "update_role",
    errorCode: null,
    message: `Peran anggota berhasil diubah menjadi ${HOUSEHOLD_ROLE_LABELS[result.role]}.`,
  };
}

/**
 * Server Action soft-deactivation anggota lain atau keluar mandiri via RPC
 * `deactivate_or_leave_member`. Saat keluar mandiri, langsung redirect ke
 * household aktif lain yang tersisa atau `/onboarding?left=1`.
 */
export async function deactivateOrLeaveMemberAction(
  _prevState: MemberLifecycleActionState,
  formData: FormData
): Promise<MemberLifecycleActionState> {
  const householdId = readString(formData, "householdId").trim();
  const targetUserId = readString(formData, "targetUserId").trim();

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(
      buildSessionExpiredLoginUrl(
        householdId ? buildHouseholdMembersPath(householdId) : ONBOARDING_ROUTE_PATH
      )
    );
  }

  const isSelf = targetUserId === user.id;
  const result = await executeDeactivateOrLeaveMemberForUser(
    supabase,
    user.id,
    {
      householdId,
      targetUserId,
    }
  );

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      targetUserId,
      operation: isSelf ? "leave" : "deactivate",
      errorCode: result.errorCode,
      message: result.message,
    };
  }

  revalidateHouseholdLifecyclePaths(result.householdId);
  if (result.mode === "left_self") {
    redirect(result.redirectTo);
  }

  return {
    status: "success",
    householdId: result.householdId,
    targetUserId: result.userId,
    operation: "deactivate",
    errorCode: null,
    message:
      "Anggota berhasil dinonaktifkan. Seluruh riwayat transaksi tetap tersimpan.",
  };
}
