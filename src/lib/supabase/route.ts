import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { getRequiredSupabaseEnv } from "@/lib/env";
import type { Database } from "@/types/database.types";

interface PendingCookie {
  name: string;
  value: string;
  options: CookieOptions;
}

const DEFAULT_AUTH_CACHE_CONTROL =
  "private, no-cache, no-store, must-revalidate, max-age=0";

/**
 * Supabase client khusus Route Handler (GET /auth/callback, GET /auth/confirm,
 * POST /auth/signout) yang menyalin seluruh cookie sesi serta header anti-cache
 * dari @supabase/ssr ke NextResponse (termasuk respons redirect).
 */
export function createRouteSupabaseClient(request: NextRequest) {
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY } =
    getRequiredSupabaseEnv();

  const pendingCookies: PendingCookie[] = [];
  const pendingHeaders: Record<string, string> = {};

  const supabase = createServerClient<Database>(
    NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            pendingCookies.push({ name, value, options });
          });

          if (headers) {
            Object.entries(headers).forEach(([key, value]) => {
              pendingHeaders[key] = value;
            });
          }
        },
      },
    }
  );

  function applyToResponse<T extends NextResponse>(response: T): T {
    pendingCookies.forEach(({ name, value, options }) => {
      response.cookies.set(name, value, options);
    });

    Object.entries(pendingHeaders).forEach(([key, value]) => {
      response.headers.set(key, value);
    });

    if (!response.headers.has("Cache-Control")) {
      response.headers.set("Cache-Control", DEFAULT_AUTH_CACHE_CONTROL);
    }
    if (!response.headers.has("Pragma")) {
      response.headers.set("Pragma", "no-cache");
    }
    if (!response.headers.has("Expires")) {
      response.headers.set("Expires", "0");
    }

    return response;
  }

  return { supabase, applyToResponse };
}
