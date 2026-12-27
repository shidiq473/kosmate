import { NextResponse, type NextRequest } from "next/server";
import { DEFAULT_AUTH_REDIRECT } from "@/features/auth/constants";
import { sanitizeNextPath } from "@/features/auth/redirect";
import { createRouteSupabaseClient } from "@/lib/supabase/route";

function buildFailureUrl(
  request: NextRequest,
  safeNext: string,
  errorCode: string
): URL {
  const targetPath =
    safeNext === "/reset-password" ? "/forgot-password" : "/login";
  const url = new URL(targetPath, request.url);
  url.searchParams.set("error", errorCode);
  return url;
}

/**
 * PKCE OAuth/Email callback handler (`/auth/callback?code=...&next=...`).
 * Menukar kode otorisasi satu kali pakai menjadi sesi cookie SSR dan
 * menyalin seluruh cookie serta header anti-cache ke respons redirect.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const upstreamErrorCode = searchParams.get("error_code");
  const upstreamError = searchParams.get("error");
  const safeNext = sanitizeNextPath(
    searchParams.get("next"),
    DEFAULT_AUTH_REDIRECT
  );

  const { supabase, applyToResponse } = createRouteSupabaseClient(request);

  if (!code) {
    const mappedCode =
      upstreamErrorCode === "otp_expired" || upstreamError === "access_denied"
        ? "otp_expired"
        : "verification_failed";
    return applyToResponse(
      NextResponse.redirect(buildFailureUrl(request, safeNext, mappedCode))
    );
  }

  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    const errorCode =
      error.code === "otp_expired" ||
      error.code === "flow_state_expired" ||
      error.code === "bad_code_verifier"
        ? "otp_expired"
        : "verification_failed";
    return applyToResponse(
      NextResponse.redirect(buildFailureUrl(request, safeNext, errorCode))
    );
  }

  const successUrl = new URL(safeNext, request.url);
  if (safeNext !== "/reset-password" && !successUrl.searchParams.has("verified")) {
    successUrl.searchParams.set("verified", "1");
  }

  return applyToResponse(NextResponse.redirect(successUrl));
}
