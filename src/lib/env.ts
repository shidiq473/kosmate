import { z } from "zod";

const phase0EnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.url().optional().default("http://localhost:3000"),
});

const supabaseEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
});

export function getAppEnv() {
  return phase0EnvSchema.parse({
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || undefined,
  });
}

/**
 * Helper khusus Phase 1+ setelah koneksi Supabase diaktifkan.
 * Tidak dipanggil pada Phase 0 agar startup lokal tidak bergantung pada Supabase.
 */
export function getRequiredSupabaseEnv() {
  return supabaseEnvSchema.parse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
}
