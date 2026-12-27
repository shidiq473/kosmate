import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { DEFAULT_AUTH_REDIRECT } from "@/features/auth/constants";
import {
  getSupabaseAuthCookieNames,
  hasSupabaseAuthCookie,
  isGuestOnlyAuthPath,
  isProtectedPath,
  isRecoveryProtectedPath,
  sanitizeNextPath,
} from "@/features/auth/redirect";
import { getRequiredSupabaseEnv } from "@/lib/env";
import type { Database } from "@/types/database.types";

interface PendingCookie {
  name: string;
  value: string;
  options: CookieOptions;
}

const AUTH_CACHE_CONTROL =
  "private, no-cache, no-store, must-revalidate, max-age=0";

/**
 * Middleware helper untuk menyegarkan cookie sesi Supabase via getUser()
 * (bukan getSession()), mendeteksi sesi kedaluwarsa, serta melindungi rute privat.
 */
export async function updateSupabaseSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY } =
    getRequiredSupabaseEnv();

  const incomingCookies = request.cookies.getAll();
  const hadAuthCookie = hasSupabaseAuthCookie(incomingCookies);
  const staleAuthCookieNames = hadAuthCookie
    ? getSupabaseAuthCookieNames(incomingCookies)
    : [];

  const pendingCookies: PendingCookie[] = [];
  const pendingHeaders: Record<string, string> = {};

  function applySessionMutations<T extends NextResponse>(target: T): T {
    pendingCookies.forEach(({ name, value, options }) => {
      target.cookies.set(name, value, options);
    });
    Object.entries(pendingHeaders).forEach(([key, value]) => {
      target.headers.set(key, value);
    });
    return target;
  }

  function clearStaleAuthCookies<T extends NextResponse>(target: T): T {
    staleAuthCookieNames.forEach((cookieName) => {
      target.cookies.delete(cookieName);
    });
    if (staleAuthCookieNames.length > 0) {
      target.headers.set("Cache-Control", AUTH_CACHE_CONTROL);
      target.headers.set("Pragma", "no-cache");
      target.headers.set("Expires", "0");
    }
    return target;
  }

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

          supabaseResponse = NextResponse.next({ request });
          applySessionMutations(supabaseResponse);
        },
      },
    }
  );

  // WAJIB memakai getUser() di server agar JWT diverifikasi ke Supabase Auth,
  // bukan sekadar membaca payload cookie via getSession().
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;

  if (!user && isRecoveryProtectedPath(pathname)) {
    const forgotUrl = new URL("/forgot-password", request.url);
    forgotUrl.searchParams.set("reason", "session_expired");
    const redirectResponse = NextResponse.redirect(forgotUrl);
    applySessionMutations(redirectResponse);
    clearStaleAuthCookies(redirectResponse);
    redirectResponse.headers.set("Cache-Control", AUTH_CACHE_CONTROL);
    return redirectResponse;
  }

  if (!user && isProtectedPath(pathname)) {
    const loginUrl = new URL("/login", request.url);
    const requestedPath = sanitizeNextPath(`${pathname}${search}`, DEFAULT_AUTH_REDIRECT);
    loginUrl.searchParams.set("next", requestedPath);
    if (hadAuthCookie) {
      loginUrl.searchParams.set("reason", "session_expired");
    }
    const redirectResponse = NextResponse.redirect(loginUrl);
    applySessionMutations(redirectResponse);
    clearStaleAuthCookies(redirectResponse);
    redirectResponse.headers.set("Cache-Control", AUTH_CACHE_CONTROL);
    return redirectResponse;
  }

  if (user && isGuestOnlyAuthPath(pathname)) {
    const destination = sanitizeNextPath(
      request.nextUrl.searchParams.get("next"),
      DEFAULT_AUTH_REDIRECT
    );
    const redirectResponse = NextResponse.redirect(
      new URL(destination, request.url)
    );
    applySessionMutations(redirectResponse);
    redirectResponse.headers.set("Cache-Control", AUTH_CACHE_CONTROL);
    return redirectResponse;
  }

  return supabaseResponse;
}
