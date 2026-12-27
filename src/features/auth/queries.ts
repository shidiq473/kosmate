import type { User } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DEFAULT_AUTH_REDIRECT } from "./constants";
import { sanitizeNextPath } from "./redirect";

export interface AuthGateSnapshot {
  userId: string;
  email: string;
  emailConfirmedAt: string | null;
  fullName: string;
  profileCreatedAt: string | null;
  activeHouseholdCount: number;
}

/**
 * Mengambil identitas pengguna terverifikasi di server menggunakan getUser()
 * (bukan getSession()). Mengembalikan null bila sesi tidak valid atau kosong.
 */
export async function getAuthenticatedUser(): Promise<User | null> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return null;
  }

  return user;
}

/**
 * Guard server-side untuk halaman terlindungi. Mengarahkan pengguna anonim
 * ke /login dengan `?next=` yang telah disanitasi.
 */
export async function requireAuthenticatedUser(
  currentPath: string = DEFAULT_AUTH_REDIRECT,
  options?: { unauthenticatedRedirectTo?: string }
): Promise<User> {
  const user = await getAuthenticatedUser();
  if (!user) {
    if (options?.unauthenticatedRedirectTo) {
      redirect(options.unauthenticatedRedirectTo);
    }
    const safeNext = sanitizeNextPath(currentPath, DEFAULT_AUTH_REDIRECT);
    redirect(`/login?next=${encodeURIComponent(safeNext)}`);
  }
  return user;
}

/**
 * Snapshot minimalis untuk gate halaman terlindungi Phase 2A (/onboarding).
 * Seluruh query berjalan di bawah RLS dengan identitas user terverifikasi.
 */
export async function getAuthGateSnapshot(
  currentPath: string = DEFAULT_AUTH_REDIRECT
): Promise<AuthGateSnapshot> {
  const user = await requireAuthenticatedUser(currentPath);
  const supabase = await createServerSupabaseClient();

  const [profileResult, membershipResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, created_at")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from("household_members")
      .select("household_id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("status", "active"),
  ]);

  const fallbackName =
    user.email?.split("@")[0]?.trim() || "Pengguna KosMate";

  return {
    userId: user.id,
    email: user.email ?? "",
    emailConfirmedAt: user.email_confirmed_at ?? null,
    fullName: profileResult.data?.full_name ?? fallbackName,
    profileCreatedAt: profileResult.data?.created_at ?? null,
    activeHouseholdCount: membershipResult.count ?? 0,
  };
}
