import {
  AUTH_LOOP_PATHS,
  DEFAULT_AUTH_REDIRECT,
  GUEST_ONLY_AUTH_PATHS,
  PROTECTED_PATH_PREFIXES,
  RECOVERY_PROTECTED_PATH,
} from "./constants";

const INTERNAL_ORIGIN = "http://kosmate.internal";
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

function matchesPathOrPrefix(pathname: string, target: string): boolean {
  return pathname === target || pathname.startsWith(`${target}/`);
}

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PATH_PREFIXES.some((prefix) =>
    matchesPathOrPrefix(pathname, prefix)
  );
}

export function isGuestOnlyAuthPath(pathname: string): boolean {
  return GUEST_ONLY_AUTH_PATHS.some((path) =>
    matchesPathOrPrefix(pathname, path)
  );
}

export function isRecoveryProtectedPath(pathname: string): boolean {
  return matchesPathOrPrefix(pathname, RECOVERY_PROTECTED_PATH);
}

/**
 * Mendeteksi keberadaan cookie sesi Supabase (bukan PKCE code-verifier)
 * agar middleware dapat membedakan user anonim biasa vs sesi yang kedaluwarsa.
 */
export function hasSupabaseAuthCookie(
  cookies: ReadonlyArray<{ name: string; value: string }>
): boolean {
  return cookies.some(
    ({ name, value }) =>
      Boolean(value) &&
      name.startsWith("sb-") &&
      name.includes("-auth-token") &&
      !name.includes("-code-verifier")
  );
}

export function getSupabaseAuthCookieNames(
  cookies: ReadonlyArray<{ name: string; value: string }>
): string[] {
  return cookies
    .filter(
      ({ name }) =>
        name.startsWith("sb-") &&
        name.includes("-auth-token") &&
        !name.includes("-code-verifier")
    )
    .map(({ name }) => name);
}

/**
 * Memvalidasi parameter `?next=` agar hanya mengizinkan path internal relatif
 * yang aman (mencegah open redirect, protokol berbahaya, dan loop halaman auth).
 */
export function sanitizeNextPath(
  rawNext: string | null | undefined,
  fallback: string = DEFAULT_AUTH_REDIRECT
): string {
  if (!rawNext || typeof rawNext !== "string") {
    return fallback;
  }

  const trimmed = rawNext.trim();
  if (!trimmed) {
    return fallback;
  }

  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.includes("\\") ||
    CONTROL_CHAR_REGEX.test(trimmed)
  ) {
    return fallback;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, INTERNAL_ORIGIN);
  } catch {
    return fallback;
  }

  if (parsed.origin !== INTERNAL_ORIGIN) {
    return fallback;
  }

  const isAuthLoop = AUTH_LOOP_PATHS.some((path) =>
    matchesPathOrPrefix(parsed.pathname, path)
  );
  if (isAuthLoop) {
    return fallback;
  }

  return `${parsed.pathname}${parsed.search}`;
}
