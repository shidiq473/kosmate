"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getRequiredSupabaseEnv } from "@/lib/env";
import type { Database } from "@/types/database.types";

/**
 * Browser Supabase client — HANYA menggunakan NEXT_PUBLIC_SUPABASE_URL
 * dan publishable/anon key. Tidak pernah memuat service role key.
 */
export function createBrowserSupabaseClient() {
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY } =
    getRequiredSupabaseEnv();

  return createBrowserClient<Database>(
    NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}
