import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { DEFAULT_AUTH_REDIRECT } from "@/features/auth/constants";
import { sanitizeNextPath } from "@/features/auth/redirect";
import { createRouteSupabaseClient } from "@/lib/supabase/route";

const ALLOWED_EMAIL_OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "email",
  "recovery",
  "invite",
  "magiclink",
  "email_change",
]);

function isAllowedEmailOtpType(value: string | null): value is EmailOtpType {
  return value !== null && ALLOWED_EMAIL_OTP_TYPES.has(value as EmailOtpType);
}

/**
 * Token Hash email verification / recovery handler (`/auth/confirm?token_hash=...&type=...`).
 * Mendukung konfirmasi lintas browser tanpa ketergantungan PKCE code verifier.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const safeNext = sanitizeNextPath(
    searchParams.get("next"),
    DEFAULT_AUTH_REDIRECT
  );

  const { supabase, applyToResponse } = createRouteSupabaseClient(request);

  if (!tokenHash || !isAllowedEmailOtpType(rawType)) {
    const targetPath =
      rawType === "recovery" ? "/forgot-password" : "/login";
    const failureUrl = new URL(targetPath, request.url);
    failureUrl.searchParams.set("error", "invalid_verification_link");
    return applyToResponse(NextResponse.redirect(failureUrl));
  }

  const { error } = await supabase.auth.verifyOtp({
    type: rawType,
    token_hash: tokenHash,
  });

  if (error) {
    const targetPath =
      rawType === "recovery" ? "/forgot-password" : "/login";
    const failureUrl = new URL(targetPath, request.url);
    failureUrl.searchParams.set(
      "error",
      error.code === "otp_expired" ? "otp_expired" : "verification_failed"
    );
    return applyToResponse(NextResponse.redirect(failureUrl));
  }

  const destination = rawType === "recovery" ? "/reset-password" : safeNext;
  const successUrl = new URL(destination, request.url);
  if (
    rawType !== "recovery" &&
    (rawType === "signup" || rawType === "email") &&
    !successUrl.searchParams.has("verified")
  ) {
    successUrl.searchParams.set("verified", "1");
  }

  return applyToResponse(NextResponse.redirect(successUrl));
}
