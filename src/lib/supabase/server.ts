import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getRequiredSupabaseEnv } from "@/lib/env";
import type { Database } from "@/types/database.types";

/**
 * Server Component / Server Action / Route Handler Supabase client.
 * Mengikat JWT sesi pengguna dari HTTP-only cookie sehingga seluruh query
 * dan RPC berjalan tunduk kepada PostgreSQL RLS.
 */
export async function createServerSupabaseClient() {
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY } =
    getRequiredSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient<Database>(
    NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Di dalam Server Component (read-only), penyegaran cookie ditangani middleware.
          }
        },
      },
    }
  );
}
