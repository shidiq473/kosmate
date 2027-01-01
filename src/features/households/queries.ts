import { redirect } from "next/navigation";
import type { HouseholdRole } from "@/domain";
import type { KosMateSupabaseClient } from "@/lib/supabase/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  buildHouseholdPath,
  DASHBOARD_ENTRY_ROUTE_PATH,
  ONBOARDING_ROUTE_PATH,
} from "./constants";
import { HouseholdLoadError, mapHouseholdDbError } from "./errors";
import { householdIdParamSchema } from "./schemas";

export interface ActiveHouseholdSummary {
  householdId: string;
  name: string;
  timezone: string;
  role: HouseholdRole;
  joinedAt: string;
}

export interface OnboardingPageData {
  userId: string;
  email: string;
  emailConfirmedAt: string | null;
  fullName: string;
  activeHouseholds: ActiveHouseholdSummary[];
  preferredHouseholdId: string | null;
}

export interface VerifiedHouseholdContext {
  userId: string;
  userFullName: string;
  userEmail: string;
  household: {
    id: string;
    name: string;
    description: string | null;
    address: string | null;
    timezone: string;
    createdAt: string;
  };
  membership: {
    role: HouseholdRole;
    status: "active";
    joinedAt: string;
  };
}

export interface HouseholdShellData {
  context: VerifiedHouseholdContext;
  activeHouseholds: ActiveHouseholdSummary[];
  preferredHouseholdId: string | null;
}

const ONBOARDING_SESSION_EXPIRED_REDIRECT = `/login?next=${encodeURIComponent(ONBOARDING_ROUTE_PATH)}&reason=session_expired`;
const DASHBOARD_SESSION_EXPIRED_REDIRECT = `/login?next=${encodeURIComponent(DASHBOARD_ENTRY_ROUTE_PATH)}&reason=session_expired`;

/**
 * Mengambil seluruh kelompok kos di mana pengguna memiliki membership `active`.
 * Baris `inactive` maupun relasi household yang gagal join disaring keluar.
 */
export async function listUserActiveHouseholds(
  supabase: KosMateSupabaseClient,
  userId: string
): Promise<ActiveHouseholdSummary[]> {
  const { data, error } = await supabase
    .from("household_members")
    .select("household_id, role, status, joined_at, households(id, name, timezone)")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("joined_at", { ascending: false });

  if (error) {
    throw new HouseholdLoadError(mapHouseholdDbError(error, "load"));
  }

  return (data ?? [])
    .map((row) => {
      if (row.status !== "active") return null;
      const hh = Array.isArray(row.households)
        ? row.households[0]
        : row.households;
      if (!hh) return null;
      return {
        householdId: hh.id,
        name: hh.name,
        timezone: hh.timezone,
        role: row.role,
        joinedAt: row.joined_at,
      };
    })
    .filter((item): item is ActiveHouseholdSummary => item !== null);
}

/**
 * Menentukan household preferensi redirect navigasi dari daftar keanggotaan aktif.
 * Jika `savedPreference` menunjuk household asing/nonaktif, otomatis jatuh ke
 * household aktif pertama atau `null`.
 */
export function resolvePreferredHouseholdId(
  activeHouseholds: readonly ActiveHouseholdSummary[],
  savedPreference: string | null | undefined
): string | null {
  if (
    savedPreference &&
    activeHouseholds.some((h) => h.householdId === savedPreference)
  ) {
    return savedPreference;
  }
  return activeHouseholds[0]?.householdId ?? null;
}

/**
 * Menentukan tujuan redirect entry route `/dashboard` secara aman & murni read-only.
 * Handler `GET /dashboard` TIDAK memutasi `profile_sensitive_details` maupun
 * `updated_at`; preferensi `active_household_id` yang basi (stale) diabaikan
 * di memori dan jatuh ke household aktif pertama atau `/onboarding`.
 * Pembersihan write-side terpisah di `healStaleActiveHouseholdPreference` (`service.ts`).
 */
export async function resolveAuthenticatedEntryDestination(): Promise<string> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(DASHBOARD_SESSION_EXPIRED_REDIRECT);
  }

  const [activeHouseholds, privacyResult] = await Promise.all([
    listUserActiveHouseholds(supabase, user.id),
    supabase
      .from("profile_sensitive_details")
      .select("active_household_id")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  if (privacyResult.error) {
    throw new HouseholdLoadError(mapHouseholdDbError(privacyResult.error, "load"));
  }

  const savedPreference = privacyResult.data?.active_household_id ?? null;
  const preferredHouseholdId = resolvePreferredHouseholdId(
    activeHouseholds,
    savedPreference
  );

  return preferredHouseholdId
    ? buildHouseholdPath(preferredHouseholdId)
    : ONBOARDING_ROUTE_PATH;
}

/**
 * Mengambil snapshot onboarding bagi pengguna terautentikasi.
 * - Identitas diverifikasi via supabase.auth.getUser() (bukan getSession).
 * - active_household_id hanya dipakai sebagai preferensi redirect navigasi.
 * - Tidak pernah membuat household secara otomatis.
 */
export async function getOnboardingPageData(options?: {
  stayOnPage?: boolean;
}): Promise<OnboardingPageData> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(ONBOARDING_SESSION_EXPIRED_REDIRECT);
  }

  const [profileResult, privacyResult, activeHouseholds] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("profile_sensitive_details")
      .select("active_household_id")
      .eq("user_id", user.id)
      .maybeSingle(),
    listUserActiveHouseholds(supabase, user.id),
  ]);

  if (profileResult.error || privacyResult.error) {
    const firstError = profileResult.error ?? privacyResult.error;
    throw new HouseholdLoadError(mapHouseholdDbError(firstError, "load"));
  }

  const savedPreference = privacyResult.data?.active_household_id ?? null;
  const preferredHouseholdId = resolvePreferredHouseholdId(
    activeHouseholds,
    savedPreference
  );

  if (preferredHouseholdId && !options?.stayOnPage) {
    redirect(buildHouseholdPath(preferredHouseholdId));
  }

  const fallbackName =
    user.email?.split("@")[0]?.trim() || "Pengguna KosMate";

  return {
    userId: user.id,
    email: user.email ?? "",
    emailConfirmedAt: user.email_confirmed_at ?? null,
    fullName: profileResult.data?.full_name ?? fallbackName,
    activeHouseholds,
    preferredHouseholdId,
  };
}

/**
 * Verifikasi URL-first context untuk rute `/h/[householdId]`.
 * Keanggotaan aktif diperiksa langsung terhadap `householdId` di URL di bawah RLS,
 * tanpa mengandalkan `profile_sensitive_details.active_household_id`.
 */
export async function getVerifiedHouseholdContext(
  rawHouseholdId: string
): Promise<VerifiedHouseholdContext> {
  const parsedId = householdIdParamSchema.safeParse(rawHouseholdId);
  if (!parsedId.success) {
    redirect(`${ONBOARDING_ROUTE_PATH}?error=household_access_denied`);
  }

  const householdId = parsedId.data;
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    const nextPath = buildHouseholdPath(householdId);
    redirect(`/login?next=${encodeURIComponent(nextPath)}&reason=session_expired`);
  }

  const [profileResult, membershipResult, householdResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("household_members")
      .select("role, status, joined_at")
      .eq("household_id", householdId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle(),
    supabase
      .from("households")
      .select("id, name, description, address, timezone, created_at")
      .eq("id", householdId)
      .maybeSingle(),
  ]);

  if (profileResult.error || membershipResult.error || householdResult.error) {
    const firstError =
      profileResult.error ?? membershipResult.error ?? householdResult.error;
    throw new HouseholdLoadError(mapHouseholdDbError(firstError, "load"));
  }

  if (!membershipResult.data || !householdResult.data) {
    redirect(`${ONBOARDING_ROUTE_PATH}?error=household_access_denied`);
  }

  const fallbackName =
    user.email?.split("@")[0]?.trim() || "Pengguna KosMate";

  return {
    userId: user.id,
    userFullName: profileResult.data?.full_name ?? fallbackName,
    userEmail: user.email ?? "",
    household: {
      id: householdResult.data.id,
      name: householdResult.data.name,
      description: householdResult.data.description,
      address: householdResult.data.address,
      timezone: householdResult.data.timezone,
      createdAt: householdResult.data.created_at,
    },
    membership: {
      role: membershipResult.data.role,
      status: "active",
      joinedAt: membershipResult.data.joined_at,
    },
  };
}

/**
 * Mengambil seluruh konteks shell workspace `/h/[householdId]`:
 * konteks terverifikasi dari URL + daftar kelompok kos aktif untuk switcher.
 */
export async function getVerifiedHouseholdShellData(
  rawHouseholdId: string
): Promise<HouseholdShellData> {
  const context = await getVerifiedHouseholdContext(rawHouseholdId);
  const supabase = await createServerSupabaseClient();
  const [activeHouseholds, privacyResult] = await Promise.all([
    listUserActiveHouseholds(supabase, context.userId),
    supabase
      .from("profile_sensitive_details")
      .select("active_household_id")
      .eq("user_id", context.userId)
      .maybeSingle(),
  ]);

  if (privacyResult.error) {
    throw new HouseholdLoadError(mapHouseholdDbError(privacyResult.error, "load"));
  }

  if (
    !activeHouseholds.some((h) => h.householdId === context.household.id)
  ) {
    redirect(`${ONBOARDING_ROUTE_PATH}?error=household_access_denied`);
  }

  const preferredHouseholdId = resolvePreferredHouseholdId(
    activeHouseholds,
    privacyResult.data?.active_household_id ?? null
  );

  return {
    context,
    activeHouseholds,
    preferredHouseholdId,
  };
}
