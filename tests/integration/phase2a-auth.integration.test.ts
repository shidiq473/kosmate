/**
 * Integration test Phase 2A — Live Supabase SSR cookie-jar authentication flow.
 * Menggunakan akun seeded `sec-admin-kos1@kosmate.test` dari `supabase/seed.sql`
 * agar TIDAK memicu pengiriman email / rate limit SMTP Supabase Cloud.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createServerClient } from "@supabase/ssr";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/types/database.types";

interface CookieJar {
  getAll: () => Array<{ name: string; value: string }>;
  setAll: (
    cookies: Array<{
      name: string;
      value: string;
      options: { maxAge?: number };
    }>
  ) => void;
  values: Map<string, string>;
}

function loadEnvLocal(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), ".env.local");
  const content = readFileSync(envPath, "utf8");
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    result[line.slice(0, eqIdx).trim()] = line.slice(eqIdx + 1).trim();
  }
  return result;
}

function createMemoryCookieJar(initial?: Map<string, string>): CookieJar {
  const values = new Map<string, string>(initial);
  return {
    values,
    getAll() {
      return Array.from(values.entries()).map(([name, value]) => ({
        name,
        value,
      }));
    },
    setAll(cookies) {
      for (const { name, value, options } of cookies) {
        if (options.maxAge === 0 || value === "") {
          values.delete(name);
        } else {
          values.set(name, value);
        }
      }
    },
  };
}

describe("Phase 2A live Supabase SSR auth integration", () => {
  let supabaseUrl = "";
  let anonKey = "";

  beforeAll(() => {
    const env = loadEnvLocal();
    supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    expect(supabaseUrl).toBeTruthy();
    expect(anonKey).toBeTruthy();
  });

  it("menjalankan siklus penuh login -> SSR cookie jar -> getUser() -> RLS profiles -> refreshSession -> signOut", async () => {
    const jar = createMemoryCookieJar();
    const loginClient = createServerClient<Database>(supabaseUrl, anonKey, {
      cookies: {
        getAll: () => jar.getAll(),
        setAll: (cookies) => jar.setAll(cookies),
      },
    });

    // 1. Login dengan akun valid
    const { data: loginData, error: loginError } =
      await loginClient.auth.signInWithPassword({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
      });

    expect(loginError).toBeNull();
    expect(loginData.user?.id).toBeTruthy();
    expect(jar.values.size).toBeGreaterThan(0);

    // 2. Client server baru membaca cookie yang tersimpan & memverifikasi via getUser()
    const freshServerClient = createServerClient<Database>(
      supabaseUrl,
      anonKey,
      {
        cookies: {
          getAll: () => jar.getAll(),
          setAll: (cookies) => jar.setAll(cookies),
        },
      }
    );

    const { data: userData, error: userError } =
      await freshServerClient.auth.getUser();
    expect(userError).toBeNull();
    expect(userData.user?.id).toBe(loginData.user?.id);

    // 3. Query tabel profiles berjalan tunduk kepada RLS menggunakan sesi cookie
    const { data: profile, error: profileError } = await freshServerClient
      .from("profiles")
      .select("id, full_name")
      .eq("id", loginData.user!.id)
      .single();
    expect(profileError).toBeNull();
    expect(profile?.id).toBe(loginData.user?.id);

    // 4. Refresh session memperbarui token & tetap terverifikasi oleh getUser()
    const { data: refreshData, error: refreshError } =
      await freshServerClient.auth.refreshSession();
    expect(refreshError).toBeNull();
    expect(refreshData.user?.id).toBe(loginData.user?.id);

    const { data: afterRefreshUser } = await freshServerClient.auth.getUser();
    expect(afterRefreshUser.user?.id).toBe(loginData.user?.id);

    // 5. Logout menghapus sesi dari cookie jar
    const { error: signOutError } = await freshServerClient.auth.signOut();
    expect(signOutError).toBeNull();
    expect(
      Array.from(jar.values.keys()).some((k) => k.includes("-auth-token"))
    ).toBe(false);

    // 6. Client baru tanpa cookie sesi ditolak sebagai anonim
    const postLogoutClient = createServerClient<Database>(
      supabaseUrl,
      anonKey,
      {
        cookies: {
          getAll: () => jar.getAll(),
          setAll: (cookies) => jar.setAll(cookies),
        },
      }
    );
    const { data: postLogoutUser } = await postLogoutClient.auth.getUser();
    expect(postLogoutUser.user).toBeNull();
  });

  it("menolak kata sandi salah tanpa membuka sesi", async () => {
    const jar = createMemoryCookieJar();
    const client = createServerClient<Database>(supabaseUrl, anonKey, {
      cookies: {
        getAll: () => jar.getAll(),
        setAll: (cookies) => jar.setAll(cookies),
      },
    });

    const { data, error } = await client.auth.signInWithPassword({
      email: "sec-admin-kos1@kosmate.test",
      password: "WrongPassword!999",
    });

    expect(error).not.toBeNull();
    expect(data.session).toBeNull();
    expect(jar.values.size).toBe(0);
  });

  it("menolak cookie sesi JWT yang dimanipulasi saat diverifikasi getUser()", async () => {
    const projectRef = new URL(supabaseUrl).hostname.split(".")[0];
    const tamperedJar = createMemoryCookieJar(
      new Map([
        [
          `sb-${projectRef}-auth-token`,
          JSON.stringify({
            access_token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmb3JnZWQifQ.invalid",
            refresh_token: "invalid-refresh-token",
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            token_type: "bearer",
          }),
        ],
      ])
    );

    const client = createServerClient<Database>(supabaseUrl, anonKey, {
      cookies: {
        getAll: () => tamperedJar.getAll(),
        setAll: (cookies) => tamperedJar.setAll(cookies),
      },
    });

    const { data, error } = await client.auth.getUser();
    expect(data.user).toBeNull();
    expect(error).not.toBeNull();
  });
});
