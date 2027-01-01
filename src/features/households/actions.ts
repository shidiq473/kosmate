"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  buildHouseholdPath,
  DASHBOARD_ENTRY_ROUTE_PATH,
  ONBOARDING_ROUTE_PATH,
} from "./constants";
import type { HouseholdActionState } from "./errors";
import {
  createHouseholdActionSchema,
  extractHouseholdFieldErrors,
  switchHouseholdSchema,
} from "./schemas";
import {
  executeCreateHouseholdForUser,
  executeSwitchHouseholdForUser,
  type ExecuteSwitchHouseholdResult,
} from "./service";

const CREATE_SESSION_EXPIRED_REDIRECT = `/login?next=${encodeURIComponent(`${ONBOARDING_ROUTE_PATH}?mode=create`)}&reason=session_expired`;
const SWITCH_SESSION_EXPIRED_REDIRECT = `/login?next=${encodeURIComponent(ONBOARDING_ROUTE_PATH)}&reason=session_expired`;
const HOUSEHOLD_ACCESS_DENIED_REDIRECT = `${ONBOARDING_ROUTE_PATH}?error=household_access_denied`;
const HOUSEHOLD_SWITCH_INVALID_INPUT_REDIRECT = `${ONBOARDING_ROUTE_PATH}?error=household_switch_invalid_input`;
const HOUSEHOLD_SWITCH_FAILED_REDIRECT = `${ONBOARDING_ROUTE_PATH}?error=household_switch_failed`;
const HOUSEHOLD_SWITCH_UNEXPECTED_REDIRECT = `${ONBOARDING_ROUTE_PATH}?error=household_switch_unexpected`;

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/**
 * Server Action pembuatan household baru via RPC `create_household_with_admin`.
 * Mengabaikan seluruh parameter identitas/role dari browser.
 */
export async function createHouseholdAction(
  _prevState: HouseholdActionState,
  formData: FormData
): Promise<HouseholdActionState> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(CREATE_SESSION_EXPIRED_REDIRECT);
  }

  const rawIdempotencyKey = readString(formData, "idempotencyKey").trim();
  const parsed = createHouseholdActionSchema.safeParse({
    name: readString(formData, "name"),
    timezone: readString(formData, "timezone"),
    address: readString(formData, "address"),
    description: readString(formData, "description"),
    idempotencyKey: rawIdempotencyKey,
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Mohon periksa kembali informasi kelompok kos Anda.",
      fieldErrors: extractHouseholdFieldErrors(parsed.error.issues),
    };
  }

  const result = await executeCreateHouseholdForUser(
    supabase,
    user.id,
    parsed.data
  );

  if (!result.ok) {
    return result.state;
  }

  const destination = buildHouseholdPath(result.householdId);
  revalidatePath(ONBOARDING_ROUTE_PATH);
  revalidatePath(DASHBOARD_ENTRY_ROUTE_PATH);
  revalidatePath("/h", "layout");
  revalidatePath(destination, "layout");
  redirect(`${destination}?created=1`);
}

/**
 * Server Action perpindahan konteks household URL-first.
 * Memverifikasi keanggotaan aktif pada household tujuan sebelum menyinkronkan
 * preferensi `active_household_id` dan mengalihkan URL.
 */
export async function switchHouseholdAction(formData: FormData): Promise<void> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(SWITCH_SESSION_EXPIRED_REDIRECT);
  }

  const parsed = switchHouseholdSchema.safeParse({
    targetHouseholdId: readString(formData, "targetHouseholdId"),
    subpath: readString(formData, "subpath") || undefined,
  });

  if (!parsed.success) {
    redirect(HOUSEHOLD_SWITCH_INVALID_INPUT_REDIRECT);
  }

  let result: ExecuteSwitchHouseholdResult;
  try {
    result = await executeSwitchHouseholdForUser(
      supabase,
      user.id,
      parsed.data
    );
  } catch {
    redirect(HOUSEHOLD_SWITCH_UNEXPECTED_REDIRECT);
  }

  if (!result.ok) {
    if (result.reason === "access_denied") {
      redirect(HOUSEHOLD_ACCESS_DENIED_REDIRECT);
    }
    redirect(HOUSEHOLD_SWITCH_FAILED_REDIRECT);
  }

  revalidatePath(buildHouseholdPath(result.householdId), "layout");
  revalidatePath(ONBOARDING_ROUTE_PATH);
  revalidatePath(DASHBOARD_ENTRY_ROUTE_PATH);
  redirect(result.destinationPath);
}
