import { describe, expect, it } from "vitest";
import { mapAuthQueryError, mapSupabaseAuthError } from "@/features/auth/errors";
import {
  getSupabaseAuthCookieNames,
  hasSupabaseAuthCookie,
  isGuestOnlyAuthPath,
  isProtectedPath,
  isRecoveryProtectedPath,
  sanitizeNextPath,
} from "@/features/auth/redirect";
import {
  extractFieldErrors,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
} from "@/features/auth/schemas";

describe("auth redirect & route classification", () => {
  it("mengizinkan path internal relatif yang aman termasuk query string", () => {
    expect(sanitizeNextPath("/onboarding")).toBe("/onboarding");
    expect(sanitizeNextPath("/join?token=abc123")).toBe("/join?token=abc123");
    expect(
      sanitizeNextPath(
        "/h/00000000-0000-4000-8000-000000000001/dashboard?tab=summary"
      )
    ).toBe("/h/00000000-0000-4000-8000-000000000001/dashboard?tab=summary");
  });

  it("menolak vektor open redirect dan mengembalikan fallback aman", () => {
    expect(sanitizeNextPath(null)).toBe("/onboarding");
    expect(sanitizeNextPath("")).toBe("/onboarding");
    expect(sanitizeNextPath("//evil.example.com")).toBe("/onboarding");
    expect(sanitizeNextPath("https://evil.example.com/phish")).toBe(
      "/onboarding"
    );
    expect(sanitizeNextPath("/\\evil.example.com")).toBe("/onboarding");
    expect(sanitizeNextPath("javascript:alert(1)")).toBe("/onboarding");
    expect(sanitizeNextPath("/onboarding\r\nSet-Cookie: evil=1")).toBe(
      "/onboarding"
    );
    expect(sanitizeNextPath("onboarding")).toBe("/onboarding");
  });

  it("mencegah loop redirect ke halaman autentikasi", () => {
    expect(sanitizeNextPath("/login")).toBe("/onboarding");
    expect(sanitizeNextPath("/login?next=/onboarding")).toBe("/onboarding");
    expect(sanitizeNextPath("/register")).toBe("/onboarding");
    expect(sanitizeNextPath("/forgot-password")).toBe("/onboarding");
    expect(sanitizeNextPath("/auth/signout")).toBe("/onboarding");
    expect(sanitizeNextPath("/auth/callback?code=1")).toBe("/onboarding");
    expect(sanitizeNextPath("/auth/confirm?token_hash=1")).toBe("/onboarding");
  });

  it("mengklasifikasikan rute terlindungi, guest-only, dan recovery secara tepat", () => {
    expect(isProtectedPath("/onboarding")).toBe(true);
    expect(isProtectedPath("/account/profile")).toBe(true);
    expect(isProtectedPath("/join")).toBe(true);
    expect(isProtectedPath("/h/123/dashboard")).toBe(true);
    expect(isProtectedPath("/dashboard")).toBe(true);
    expect(isProtectedPath("/login")).toBe(false);
    expect(isProtectedPath("/")).toBe(false);

    expect(isGuestOnlyAuthPath("/login")).toBe(true);
    expect(isGuestOnlyAuthPath("/register")).toBe(true);
    expect(isGuestOnlyAuthPath("/forgot-password")).toBe(true);
    expect(isGuestOnlyAuthPath("/reset-password")).toBe(false);
    expect(isGuestOnlyAuthPath("/verify-email")).toBe(false);

    expect(isRecoveryProtectedPath("/reset-password")).toBe(true);
    expect(isRecoveryProtectedPath("/forgot-password")).toBe(false);
  });

  it("membedakan cookie sesi Supabase dari cookie PKCE code-verifier", () => {
    expect(
      hasSupabaseAuthCookie([
        { name: "sb-rmczgjbaeozflinrbgrk-auth-token-code-verifier", value: "x" },
      ])
    ).toBe(false);

    const cookies = [
      { name: "sb-rmczgjbaeozflinrbgrk-auth-token.0", value: "chunk0" },
      { name: "sb-rmczgjbaeozflinrbgrk-auth-token.1", value: "chunk1" },
      { name: "other-cookie", value: "abc" },
    ];
    expect(hasSupabaseAuthCookie(cookies)).toBe(true);
    expect(getSupabaseAuthCookieNames(cookies)).toEqual([
      "sb-rmczgjbaeozflinrbgrk-auth-token.0",
      "sb-rmczgjbaeozflinrbgrk-auth-token.1",
    ]);
  });
});

describe("auth Zod 4 validation schemas", () => {
  it("menormalisasi email dan memvalidasi loginSchema", () => {
    const ok = loginSchema.safeParse({
      email: "  USER@Example.COM ",
      password: "secret",
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.email).toBe("user@example.com");
    }

    const bad = loginSchema.safeParse({ email: "bukan-email", password: "" });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      const errors = extractFieldErrors(bad.error.issues);
      expect(errors.email).toBeDefined();
      expect(errors.password).toBeDefined();
    }
  });

  it("menegakkan batas nama tampilan, kompleksitas & panjang bcrypt 72 karakter saat registrasi", () => {
    const tooShort = registerSchema.safeParse({
      fullName: "A",
      email: "a@example.com",
      password: "Password1",
      confirmPassword: "Password1",
    });
    expect(tooShort.success).toBe(false);

    const noNumber = registerSchema.safeParse({
      fullName: "Anisa Putri",
      email: "a@example.com",
      password: "PasswordOnly",
      confirmPassword: "PasswordOnly",
    });
    expect(noNumber.success).toBe(false);

    const tooLong = registerSchema.safeParse({
      fullName: "Anisa Putri",
      email: "a@example.com",
      password: `A1${"x".repeat(71)}`,
      confirmPassword: `A1${"x".repeat(71)}`,
    });
    expect(tooLong.success).toBe(false);

    const mismatch = registerSchema.safeParse({
      fullName: "Anisa Putri",
      email: "a@example.com",
      password: "Password1",
      confirmPassword: "Password2",
    });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) {
      expect(extractFieldErrors(mismatch.error.issues).confirmPassword).toMatch(
        /tidak cocok/i
      );
    }

    const valid = registerSchema.safeParse({
      fullName: "  Anisa Putri  ",
      email: "anisa@example.com",
      password: "Password1",
      confirmPassword: "Password1",
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.fullName).toBe("Anisa Putri");
    }
  });

  it("memvalidasi forgotPassword, resendVerification, dan resetPassword schemas", () => {
    expect(forgotPasswordSchema.safeParse({ email: "a@b.co" }).success).toBe(
      true
    );
    expect(
      resendVerificationSchema.safeParse({ email: "invalid" }).success
    ).toBe(false);
    expect(
      resetPasswordSchema.safeParse({
        password: "NewPassword9",
        confirmPassword: "NewPassword9",
      }).success
    ).toBe(true);
  });
});

describe("auth error mapping", () => {
  it("memetakan error Supabase Auth dengan aman tanpa enumerasi akun", () => {
    expect(
      mapSupabaseAuthError({ code: "invalid_credentials" }, "login").message
    ).toBe("Email atau kata sandi tidak sesuai.");

    const unconfirmed = mapSupabaseAuthError(
      { code: "email_not_confirmed" },
      "login"
    );
    expect(unconfirmed.isEmailNotConfirmed).toBe(true);

    const rateLimited = mapSupabaseAuthError({ status: 429 }, "reset");
    expect(rateLimited.isRateLimited).toBe(true);

    expect(
      mapSupabaseAuthError({ code: "user_already_exists" }, "register").message
    ).toMatch(/sudah memiliki akun/i);

    expect(
      mapSupabaseAuthError({ message: "raw postgres internal error" }, "login")
        .message
    ).not.toMatch(/postgres/i);
  });

  it("memetakan kode error URL secara konsisten", () => {
    expect(mapAuthQueryError("otp_expired")).toMatch(/kedaluwarsa/i);
    expect(mapAuthQueryError("invalid_verification_link")).toMatch(
      /tidak valid/i
    );
    expect(mapAuthQueryError("unknown_code")).toBeNull();
  });
});
