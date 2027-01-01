import {
  rpcCreateHouseholdWithAdmin,
  type KosMateSupabaseClient,
} from "@/lib/supabase/rpc";
import { buildHouseholdSwitchTargetPath } from "./constants";
import {
  extractHouseholdErrorCode,
  mapHouseholdDbError,
  type HouseholdActionState,
} from "./errors";
import {
  computeHouseholdPayloadFingerprint,
  lookupCachedHouseholdCreation,
  rememberHouseholdCreation,
  withUserHouseholdCreateLock,
} from "./idempotency";
import type { CreateHouseholdInput, SwitchHouseholdInput } from "./schemas";

export type ExecuteCreateHouseholdResult =
  | { ok: true; householdId: string; replayed: boolean }
  | { ok: false; state: HouseholdActionState };

export type ExecuteSwitchHouseholdResult =
  | { ok: true; householdId: string; destinationPath: string }
  | {
      ok: false;
      reason: "access_denied" | "database_error";
      message?: string;
    };

/**
 * Mencocokkan SQLSTATE 23505 secara ketat HANYA untuk konflik primary key
 * `(user_id)` pada `public.profile_sensitive_details`, bukan constraint lain.
 */
export function isProfileSensitiveDetailsUserPkConflict(
  error:
    | { code?: string; message?: string; details?: string | null }
    | null
    | undefined
): boolean {
  if (!error || error.code !== "23505") {
    return false;
  }
  const combined = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return (
    combined.includes("profile_sensitive_details_pkey") ||
    combined.includes("(user_id)")
  );
}

/**
 * Helper write-side terpisah untuk membersihkan preferensi `active_household_id`
 * yang basi (stale) hanya saat terjadi operasi mutasi/pengecekan eksplisit,
 * sehingga handler `GET /dashboard` tetap murni read-only tanpa menyentuh `updated_at`.
 */
export async function healStaleActiveHouseholdPreference(
  supabase: KosMateSupabaseClient,
  userId: string,
  staleHouseholdId: string,
  replacementHouseholdId: string | null = null
): Promise<void> {
  await supabase
    .from("profile_sensitive_details")
    .update({ active_household_id: replacementHouseholdId })
    .eq("user_id", userId)
    .eq("active_household_id", staleHouseholdId);
}

/**
 * Core service helper pembuatan household (BUKAN Server Action endpoint).
 *
 * Sumber kebenaran idempotency, payload fingerprint, advisory lock transaksi,
 * duplicate suppression 60 detik, dan sinkronisasi `active_household_id`
 * seluruhnya berada di RPC PostgreSQL `public.create_household_with_admin`.
 * Cache in-memory di bawah hanya berfungsi sebagai optimasi lokal satu proses
 * dan selalu memverifikasi kesamaan fingerprint payload.
 */
export async function executeCreateHouseholdForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  input: CreateHouseholdInput
): Promise<ExecuteCreateHouseholdResult> {
  const payloadFingerprint = computeHouseholdPayloadFingerprint(input);

  return withUserHouseholdCreateLock(userId, async () => {
    const cached = lookupCachedHouseholdCreation(
      userId,
      input.idempotencyKey,
      payloadFingerprint
    );

    if (cached.kind === "conflict") {
      return {
        ok: false,
        state: {
          status: "error",
          errorCode: "IDEMPOTENCY_KEY_CONFLICT",
          message: mapHouseholdDbError(
            { message: "IDEMPOTENCY_KEY_CONFLICT" },
            "create"
          ),
        },
      };
    }

    if (cached.kind === "hit") {
      return { ok: true, householdId: cached.householdId, replayed: true };
    }

    const { data: created, error: rpcError } = await rpcCreateHouseholdWithAdmin(
      supabase,
      {
        name: input.name,
        description: input.description,
        address: input.address,
        timezone: input.timezone,
        idempotencyKey: input.idempotencyKey ?? null,
      }
    );

    if (rpcError || !created) {
      return {
        ok: false,
        state: {
          status: "error",
          errorCode: extractHouseholdErrorCode(rpcError),
          message: mapHouseholdDbError(rpcError, "create"),
        },
      };
    }

    rememberHouseholdCreation(
      userId,
      input.idempotencyKey,
      payloadFingerprint,
      created.householdId
    );

    return {
      ok: true,
      householdId: created.householdId,
      replayed: created.replayed,
    };
  });
}

/**
 * Memverifikasi keanggotaan aktif pada household tujuan sebelum menyinkronkan
 * preferensi `active_household_id` dan mengembalikan URL tujuan switching.
 *
 * `active_household_id` HANYA diperbarui sebagai preferensi navigasi; otorisasi
 * tetap diverifikasi langsung oleh RLS & guard DB (`FORBIDDEN_ACTIVE_HOUSEHOLD`).
 */
export async function executeSwitchHouseholdForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  input: SwitchHouseholdInput
): Promise<ExecuteSwitchHouseholdResult> {
  const [membershipResult, householdResult] = await Promise.all([
    supabase
      .from("household_members")
      .select("household_id, role, status")
      .eq("household_id", input.targetHouseholdId)
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle(),
    supabase
      .from("households")
      .select("id")
      .eq("id", input.targetHouseholdId)
      .maybeSingle(),
  ]);

  if (membershipResult.error || householdResult.error) {
    const firstError = membershipResult.error ?? householdResult.error;
    if (firstError?.code === "42501") {
      return { ok: false, reason: "access_denied" };
    }
    return {
      ok: false,
      reason: "database_error",
      message: mapHouseholdDbError(firstError, "load"),
    };
  }

  if (
    !membershipResult.data ||
    !householdResult.data ||
    membershipResult.data.status !== "active"
  ) {
    // Best-effort hapus preferensi lama bila ternyata menunjuk household yang tak lagi aktif
    await healStaleActiveHouseholdPreference(
      supabase,
      userId,
      input.targetHouseholdId,
      null
    );

    return { ok: false, reason: "access_denied" };
  }

  // Gunakan UPDATE (bukan UPSERT) agar tidak menyentuh kolom `user_id` yang hak
  // UPDATE-nya dicabut secara eksplisit pada migrasi 00008 (column-level GRANT).
  const { data: updatedRows, error: updateError } = await supabase
    .from("profile_sensitive_details")
    .update({ active_household_id: input.targetHouseholdId })
    .eq("user_id", userId)
    .select("user_id");

  let prefError = updateError;
  if (!prefError && (!updatedRows || updatedRows.length === 0)) {
    const { error: insertError } = await supabase
      .from("profile_sensitive_details")
      .insert({
        user_id: userId,
        active_household_id: input.targetHouseholdId,
      });

    if (insertError && isProfileSensitiveDetailsUserPkConflict(insertError)) {
      // Recovery atomik: baris baru saja dibuat oleh request paralel -> UPDATE hanya active_household_id.
      const { data: recoveredRows, error: recoveryError } = await supabase
        .from("profile_sensitive_details")
        .update({ active_household_id: input.targetHouseholdId })
        .eq("user_id", userId)
        .select("user_id");

      if (recoveryError) {
        prefError = recoveryError;
      } else if (!recoveredRows || recoveredRows.length === 0) {
        prefError = insertError;
      } else {
        prefError = null;
      }
    } else {
      prefError = insertError;
    }
  }

  if (prefError) {
    const message = prefError.message ?? "";
    if (
      message.includes("FORBIDDEN_ACTIVE_HOUSEHOLD") ||
      prefError.code === "42501"
    ) {
      return { ok: false, reason: "access_denied" };
    }
    return {
      ok: false,
      reason: "database_error",
      message: mapHouseholdDbError(prefError, "load"),
    };
  }

  return {
    ok: true,
    householdId: input.targetHouseholdId,
    destinationPath: buildHouseholdSwitchTargetPath(
      input.targetHouseholdId,
      input.subpath
    ),
  };
}
