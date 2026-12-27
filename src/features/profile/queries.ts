import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  PROFILE_ROUTE_PATH,
  type ContactVisibilityType,
  type PaymentVisibilityType,
} from "./constants";
import { ProfileLoadError, mapProfileDbError } from "./errors";

export interface ProfilePageData {
  userId: string;
  email: string;
  emailConfirmedAt: string | null;
  fullName: string;
  createdAt: string;
  updatedAt: string;
  phone: string | null;
  paymentInfo: string | null;
  phoneVisibility: ContactVisibilityType;
  paymentInfoVisibility: PaymentVisibilityType;
  privacyUpdatedAt: string | null;
}

const SESSION_EXPIRED_REDIRECT = `/login?next=${encodeURIComponent(PROFILE_ROUTE_PATH)}&reason=session_expired`;

/**
 * Mengambil data profil & pengaturan privasi milik pengguna yang sedang login.
 *
 * Keamanan:
 * - Identitas hanya diambil dari supabase.auth.getUser() (bukan getSession / user_metadata).
 * - Seluruh query tunduk pada RLS self-only untuk tabel sensitif.
 * - Tidak membaca maupun menampilkan data household (termasuk active_household_id)
 *   pada halaman profil global.
 */
export async function getProfilePageData(): Promise<ProfilePageData> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(SESSION_EXPIRED_REDIRECT);
  }

  const [profileResult, privacyResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, created_at, updated_at")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("profile_sensitive_details")
      .select(
        "user_id, phone, payment_info, phone_visibility, payment_info_visibility, updated_at"
      )
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  if (profileResult.error) {
    throw new ProfileLoadError(mapProfileDbError(profileResult.error, "load"));
  }

  if (privacyResult.error) {
    throw new ProfileLoadError(mapProfileDbError(privacyResult.error, "load"));
  }

  if (!profileResult.data) {
    throw new ProfileLoadError(
      "Data profil akun tidak ditemukan. Silakan keluar dan masuk kembali."
    );
  }

  return {
    userId: user.id,
    email: user.email ?? "",
    emailConfirmedAt: user.email_confirmed_at ?? null,
    fullName: profileResult.data.full_name,
    createdAt: profileResult.data.created_at,
    updatedAt: profileResult.data.updated_at,
    phone: privacyResult.data?.phone ?? null,
    paymentInfo: privacyResult.data?.payment_info ?? null,
    phoneVisibility: privacyResult.data?.phone_visibility ?? "private",
    paymentInfoVisibility:
      privacyResult.data?.payment_info_visibility ?? "household_active",
    privacyUpdatedAt: privacyResult.data?.updated_at ?? null,
  };
}
