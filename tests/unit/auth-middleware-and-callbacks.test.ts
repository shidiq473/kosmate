import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type MockCookieEntry = {
  name: string;
  value: string;
  options: Record<string, unknown>;
};

const mockState = {
  user: null as { id: string; email: string } | null,
  refreshedCookies: [] as MockCookieEntry[],
  refreshedHeaders: {} as Record<string, string>,
  exchangeCodeResult: { error: null as { code?: string; message?: string } | null },
  verifyOtpResult: { error: null as { code?: string; message?: string } | null },
  signOutCalled: 0,
  lastExchangeCode: null as string | null,
  lastVerifyOtpArgs: null as { type: string; token_hash: string } | null,
};

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  getRequiredSupabaseEnv: () => ({
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-placeholder",
  }),
  getAppEnv: () => ({
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    options: {
      cookies: {
        getAll: () => Array<{ name: string; value: string }>;
        setAll: (
          cookies: MockCookieEntry[],
          headers?: Record<string, string>
        ) => void;
      };
    }
  ) => ({
    auth: {
      getUser: vi.fn(async () => {
        if (mockState.refreshedCookies.length > 0) {
          options.cookies.setAll(
            mockState.refreshedCookies,
            mockState.refreshedHeaders
          );
        }
        return {
          data: { user: mockState.user },
          error: null,
        };
      }),
      exchangeCodeForSession: vi.fn(async (code: string) => {
        mockState.lastExchangeCode = code;
        if (!mockState.exchangeCodeResult.error) {
          options.cookies.setAll(
            [
              {
                name: "sb-test-auth-token",
                value: "new-session-token",
                options: { path: "/", httpOnly: true },
              },
            ],
            {
              "Cache-Control":
                "private, no-cache, no-store, must-revalidate, max-age=0",
            }
          );
        }
        return { data: { session: null, user: mockState.user }, ...mockState.exchangeCodeResult };
      }),
      verifyOtp: vi.fn(async (args: { type: string; token_hash: string }) => {
        mockState.lastVerifyOtpArgs = args;
        if (!mockState.verifyOtpResult.error) {
          options.cookies.setAll(
            [
              {
                name: "sb-test-auth-token",
                value: "verified-session-token",
                options: { path: "/", httpOnly: true },
              },
            ],
            {
              "Cache-Control":
                "private, no-cache, no-store, must-revalidate, max-age=0",
            }
          );
        }
        return { data: { session: null, user: mockState.user }, ...mockState.verifyOtpResult };
      }),
      signOut: vi.fn(async () => {
        mockState.signOutCalled += 1;
        options.cookies.setAll(
          [
            {
              name: "sb-test-auth-token",
              value: "",
              options: { path: "/", maxAge: 0 },
            },
          ],
          {
            "Cache-Control":
              "private, no-cache, no-store, must-revalidate, max-age=0",
          }
        );
        return { error: null };
      }),
    },
  }),
}));

import { GET as callbackGet } from "@/app/auth/callback/route";
import { GET as confirmGet } from "@/app/auth/confirm/route";
import { POST as signoutPost } from "@/app/auth/signout/route";
import { middleware } from "@/middleware";

beforeEach(() => {
  mockState.user = null;
  mockState.refreshedCookies = [];
  mockState.refreshedHeaders = {};
  mockState.exchangeCodeResult = { error: null };
  mockState.verifyOtpResult = { error: null };
  mockState.signOutCalled = 0;
  mockState.lastExchangeCode = null;
  mockState.lastVerifyOtpArgs = null;
});

describe("middleware session refresh & route protection", () => {
  it.each([
    "/onboarding",
    "/account/profile",
    "/join?token=abc123",
    "/h/00000000-0000-4000-8000-000000000001/dashboard",
  ])("mengarahkan user anonim dari %s ke /login?next=...", async (path) => {
    const request = new NextRequest(`http://localhost:3000${path}`);
    const response = await middleware(request);

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe(path);
    expect(location.searchParams.get("reason")).toBeNull();
  });

  it("mendeteksi cookie sesi kedaluwarsa, menambahkan reason=session_expired, dan menghapus cookie lama", async () => {
    const request = new NextRequest("http://localhost:3000/onboarding", {
      headers: {
        cookie: "sb-rmczgjbaeozflinrbgrk-auth-token=stale-jwt",
      },
    });
    const response = await middleware(request);

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("reason")).toBe("session_expired");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.cookies.get("sb-rmczgjbaeozflinrbgrk-auth-token")?.value).toBe(
      ""
    );
  });

  it("mengarahkan akses /reset-password tanpa sesi ke /forgot-password?reason=session_expired", async () => {
    const request = new NextRequest("http://localhost:3000/reset-password");
    const response = await middleware(request);

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/forgot-password");
    expect(location.searchParams.get("reason")).toBe("session_expired");
  });

  it("mengarahkan user yang sudah login dari /login ke tujuan aman dan tetap menyalin cookie refresh", async () => {
    mockState.user = { id: "user-1", email: "user@example.com" };
    mockState.refreshedCookies = [
      {
        name: "sb-rmczgjbaeozflinrbgrk-auth-token",
        value: "refreshed-token",
        options: { path: "/" },
      },
    ];
    mockState.refreshedHeaders = {
      "Cache-Control":
        "private, no-cache, no-store, must-revalidate, max-age=0",
    };

    const request = new NextRequest(
      "http://localhost:3000/login?next=/h/11111111-1111-4111-8111-111111111111/dashboard"
    );
    const response = await middleware(request);

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe(
      "/h/11111111-1111-4111-8111-111111111111/dashboard"
    );
    expect(
      response.cookies.get("sb-rmczgjbaeozflinrbgrk-auth-token")?.value
    ).toBe("refreshed-token");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("menolak open redirect pada ?next saat user sudah login", async () => {
    mockState.user = { id: "user-1", email: "user@example.com" };
    const request = new NextRequest(
      "http://localhost:3000/login?next=//evil.example.com"
    );
    const response = await middleware(request);

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.origin).toBe("http://localhost:3000");
    expect(location.pathname).toBe("/onboarding");
  });
});

describe("auth route handlers (/auth/callback, /auth/confirm, /auth/signout)", () => {
  it("menukar PKCE code pada GET /auth/callback dan meneruskan cookie serta ?verified=1", async () => {
    const request = new NextRequest(
      "http://localhost:3000/auth/callback?code=pkce-code-123&next=/onboarding"
    );
    const response = await callbackGet(request);

    expect(mockState.lastExchangeCode).toBe("pkce-code-123");
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/onboarding");
    expect(location.searchParams.get("verified")).toBe("1");
    expect(response.cookies.get("sb-test-auth-token")?.value).toBe(
      "new-session-token"
    );
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("mengarahkan callback recovery gagal ke /forgot-password?error=otp_expired", async () => {
    mockState.exchangeCodeResult = { error: { code: "otp_expired" } };
    const request = new NextRequest(
      "http://localhost:3000/auth/callback?code=expired&next=/reset-password"
    );
    const response = await callbackGet(request);

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/forgot-password");
    expect(location.searchParams.get("error")).toBe("otp_expired");
  });

  it("memverifikasi token_hash recovery pada GET /auth/confirm ke /reset-password", async () => {
    const request = new NextRequest(
      "http://localhost:3000/auth/confirm?token_hash=hash-xyz&type=recovery"
    );
    const response = await confirmGet(request);

    expect(mockState.lastVerifyOtpArgs).toEqual({
      type: "recovery",
      token_hash: "hash-xyz",
    });
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/reset-password");
    expect(response.cookies.get("sb-test-auth-token")?.value).toBe(
      "verified-session-token"
    );
  });

  it("menolak type OTP tidak dikenal pada GET /auth/confirm", async () => {
    const request = new NextRequest(
      "http://localhost:3000/auth/confirm?token_hash=hash-xyz&type=invalid_type"
    );
    const response = await confirmGet(request);

    expect(mockState.lastVerifyOtpArgs).toBeNull();
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("error")).toBe("invalid_verification_link");
  });

  it("membersihkan cookie sesi pada POST /auth/signout dengan HTTP 303", async () => {
    mockState.user = { id: "user-1", email: "user@example.com" };
    const request = new NextRequest("http://localhost:3000/auth/signout", {
      method: "POST",
    });
    const response = await signoutPost(request);

    expect(mockState.signOutCalled).toBe(1);
    expect(response.status).toBe(303);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("signedOut")).toBe("1");
    expect(response.cookies.get("sb-test-auth-token")?.value).toBe("");
  });
});
