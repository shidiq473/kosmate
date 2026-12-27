import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectSignal extends Error {
  constructor(public readonly url: string) {
    super(`NEXT_REDIRECT:${url}`);
  }
}

const mockAuth = {
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  getUser: vi.fn(),
  resend: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
};

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new RedirectSignal(url);
  }),
}));

vi.mock("@/lib/env", () => ({
  getAppEnv: () => ({
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(async () => ({
    auth: mockAuth,
  })),
}));

import {
  forgotPasswordAction,
  resendVerificationEmailAction,
  signInAction,
  signOutAction,
  signUpAction,
  updatePasswordAction,
} from "@/features/auth/actions";
import { INITIAL_AUTH_ACTION_STATE } from "@/features/auth/errors";

function makeFormData(entries: Record<string, string>): FormData {
  const fd = new FormData();
  Object.entries(entries).forEach(([key, value]) => fd.set(key, value));
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("auth server actions", () => {
  it("signInAction mengarahkan ke ?next yang aman saat login berhasil", async () => {
    mockAuth.signInWithPassword.mockResolvedValue({ error: null });

    await expect(
      signInAction(
        INITIAL_AUTH_ACTION_STATE,
        makeFormData({
          email: "user@example.com",
          password: "Password1",
          next: "/join?token=abc",
        })
      )
    ).rejects.toThrow("NEXT_REDIRECT:/join?token=abc");
  });

  it("signInAction menandai unconfirmedEmail saat email belum diverifikasi", async () => {
    mockAuth.signInWithPassword.mockResolvedValue({
      error: { code: "email_not_confirmed", message: "Email not confirmed" },
    });

    const state = await signInAction(
      INITIAL_AUTH_ACTION_STATE,
      makeFormData({ email: "USER@example.com", password: "Password1" })
    );

    expect(state.status).toBe("error");
    expect(state.unconfirmedEmail).toBe("user@example.com");
  });

  it("signUpAction mengarahkan ke /verify-email bila konfirmasi email masih dibutuhkan", async () => {
    mockAuth.signUp.mockResolvedValue({
      data: { user: { id: "u1" }, session: null },
      error: null,
    });

    await expect(
      signUpAction(
        INITIAL_AUTH_ACTION_STATE,
        makeFormData({
          fullName: "Anisa Putri",
          email: "anisa@example.com",
          password: "Password1",
          confirmPassword: "Password1",
        })
      )
    ).rejects.toThrow(
      "NEXT_REDIRECT:/verify-email?email=anisa%40example.com&sent=1"
    );

    expect(mockAuth.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "anisa@example.com",
        options: expect.objectContaining({
          data: { full_name: "Anisa Putri" },
          emailRedirectTo: "http://localhost:3000/auth/callback?next=%2Fonboarding",
        }),
      })
    );
  });

  it("signUpAction langsung mengarahkan ke tujuan jika session langsung aktif", async () => {
    mockAuth.signUp.mockResolvedValue({
      data: { user: { id: "u1" }, session: { access_token: "tok" } },
      error: null,
    });

    await expect(
      signUpAction(
        INITIAL_AUTH_ACTION_STATE,
        makeFormData({
          fullName: "Anisa Putri",
          email: "anisa@example.com",
          password: "Password1",
          confirmPassword: "Password1",
          next: "//evil.com",
        })
      )
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding");
  });

  it("forgotPasswordAction & resendVerificationEmailAction selalu mengembalikan pesan netral anti-enumerasi", async () => {
    mockAuth.resetPasswordForEmail.mockResolvedValue({
      error: { code: "user_not_found", message: "User not found" },
    });
    const forgotState = await forgotPasswordAction(
      INITIAL_AUTH_ACTION_STATE,
      makeFormData({ email: "ghost@example.com" })
    );
    expect(forgotState.status).toBe("success");

    mockAuth.resend.mockResolvedValue({ error: null });
    const resendState = await resendVerificationEmailAction(
      INITIAL_AUTH_ACTION_STATE,
      makeFormData({ email: "ghost@example.com" })
    );
    expect(resendState.status).toBe("success");
  });

  it("updatePasswordAction menolak pembaruan kata sandi bila sesi tidak valid (getUser)", async () => {
    mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });

    const state = await updatePasswordAction(
      INITIAL_AUTH_ACTION_STATE,
      makeFormData({
        password: "NewPassword1",
        confirmPassword: "NewPassword1",
      })
    );

    expect(state.status).toBe("error");
    expect(state.message).toMatch(/berakhir/i);
    expect(mockAuth.updateUser).not.toHaveBeenCalled();
  });

  it("updatePasswordAction memperbarui kata sandi saat sesi aktif terverifikasi", async () => {
    mockAuth.getUser.mockResolvedValue({
      data: { user: { id: "u1" } },
      error: null,
    });
    mockAuth.updateUser.mockResolvedValue({ error: null });

    await expect(
      updatePasswordAction(
        INITIAL_AUTH_ACTION_STATE,
        makeFormData({
          password: "NewPassword1",
          confirmPassword: "NewPassword1",
        })
      )
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?passwordUpdated=1");
  });

  it("signOutAction memanggil signOut lalu redirect ke /login?signedOut=1", async () => {
    mockAuth.getUser.mockResolvedValue({
      data: { user: { id: "u1" } },
      error: null,
    });
    mockAuth.signOut.mockResolvedValue({ error: null });

    await expect(signOutAction()).rejects.toThrow(
      "NEXT_REDIRECT:/login?signedOut=1"
    );
    expect(mockAuth.signOut).toHaveBeenCalledTimes(1);
  });
});
