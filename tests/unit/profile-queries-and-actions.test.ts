import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectSignal extends Error {
  constructor(public readonly url: string) {
    super(`NEXT_REDIRECT:${url}`);
  }
}

const mockState = {
  user: {
    id: "user-owner-1111",
    email: "owner@example.com",
    email_confirmed_at: "2026-12-01T00:00:00Z",
  } as {
    id: string;
    email: string;
    email_confirmed_at: string | null;
  } | null,
  authError: null as { message: string } | null,
  profileSelectResult: {
    data: {
      id: "user-owner-1111",
      full_name: "Anisa Putri",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-10T00:00:00Z",
    } as Record<string, unknown> | null,
    error: null as { code?: string; message: string } | null,
  },
  privacySelectResult: {
    data: {
      user_id: "user-owner-1111",
      phone: "081234567890",
      payment_info: "BCA 1234567890",
      phone_visibility: "private",
      payment_info_visibility: "counterparties_only",
      updated_at: "2026-12-10T00:00:00Z",
    } as Record<string, unknown> | null,
    error: null as { code?: string; message: string } | null,
  },
  updateResult: {
    data: {
      id: "user-owner-1111",
      user_id: "user-owner-1111",
      full_name: "Anisa Baru",
      updated_at: "2026-12-26T10:00:00Z",
    } as Record<string, unknown> | null,
    error: null as { code?: string; message: string } | null,
  },
  insertResult: {
    data: {
      user_id: "user-owner-1111",
      updated_at: "2026-12-26T10:05:00Z",
    } as Record<string, unknown> | null,
    error: null as { code?: string; message: string } | null,
  },
  lastTable: null as string | null,
  lastUpdatePayload: null as Record<string, unknown> | null,
  lastInsertPayload: null as Record<string, unknown> | null,
  lastEqCall: null as { column: string; value: unknown } | null,
};

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new RedirectSignal(url);
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: mockState.user },
        error: mockState.authError,
      })),
    },
    from: (table: string) => {
      mockState.lastTable = table;
      return {
        select: () => ({
          eq: (column: string, value: unknown) => {
            mockState.lastEqCall = { column, value };
            return {
              maybeSingle: async () =>
                table === "profiles"
                  ? mockState.profileSelectResult
                  : mockState.privacySelectResult,
            };
          },
        }),
        update: (payload: Record<string, unknown>) => {
          mockState.lastUpdatePayload = payload;
          return {
            eq: (column: string, value: unknown) => {
              mockState.lastEqCall = { column, value };
              return {
                select: () => ({
                  maybeSingle: async () => mockState.updateResult,
                }),
              };
            },
          };
        },
        insert: (payload: Record<string, unknown>) => {
          mockState.lastInsertPayload = payload;
          return {
            select: () => ({
              single: async () => mockState.insertResult,
            }),
          };
        },
      };
    },
  })),
}));

import {
  updateProfileIdentityAction,
  updateProfilePrivacyAction,
} from "@/features/profile/actions";
import {
  INITIAL_PROFILE_ACTION_STATE,
  ProfileLoadError,
} from "@/features/profile/errors";
import { getProfilePageData } from "@/features/profile/queries";

function makeFormData(entries: Record<string, string>): FormData {
  const fd = new FormData();
  Object.entries(entries).forEach(([key, value]) => fd.set(key, value));
  return fd;
}

beforeEach(() => {
  mockState.user = {
    id: "user-owner-1111",
    email: "owner@example.com",
    email_confirmed_at: "2026-12-01T00:00:00Z",
  };
  mockState.authError = null;
  mockState.profileSelectResult = {
    data: {
      id: "user-owner-1111",
      full_name: "Anisa Putri",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-10T00:00:00Z",
    },
    error: null,
  };
  mockState.privacySelectResult = {
    data: {
      user_id: "user-owner-1111",
      phone: "081234567890",
      payment_info: "BCA 1234567890",
      phone_visibility: "private",
      payment_info_visibility: "counterparties_only",
      updated_at: "2026-12-10T00:00:00Z",
    },
    error: null,
  };
  mockState.updateResult = {
    data: {
      id: "user-owner-1111",
      user_id: "user-owner-1111",
      full_name: "Anisa Baru",
      updated_at: "2026-12-26T10:00:00Z",
    },
    error: null,
  };
  mockState.insertResult = {
    data: {
      user_id: "user-owner-1111",
      updated_at: "2026-12-26T10:05:00Z",
    },
    error: null,
  };
  mockState.lastTable = null;
  mockState.lastUpdatePayload = null;
  mockState.lastInsertPayload = null;
  mockState.lastEqCall = null;
});

describe("profile queries & server actions", () => {
  it("getProfilePageData mengembalikan data profil & privasi user terautentikasi tanpa active_household_id", async () => {
    const data = await getProfilePageData();
    expect(data).toEqual({
      userId: "user-owner-1111",
      email: "owner@example.com",
      emailConfirmedAt: "2026-12-01T00:00:00Z",
      fullName: "Anisa Putri",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-10T00:00:00Z",
      phone: "081234567890",
      paymentInfo: "BCA 1234567890",
      phoneVisibility: "private",
      paymentInfoVisibility: "counterparties_only",
      privacyUpdatedAt: "2026-12-10T00:00:00Z",
    });
  });

  it("getProfilePageData mengarahkan ke /login?next=%2Faccount%2Fprofile&reason=session_expired saat sesi berakhir", async () => {
    mockState.user = null;
    await expect(getProfilePageData()).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Faccount%2Fprofile&reason=session_expired"
    );
  });

  it("getProfilePageData menyaring error database internal", async () => {
    mockState.privacySelectResult = {
      data: null,
      error: { code: "XX000", message: "FATAL: db secret connection failure" },
    };

    try {
      await getProfilePageData();
      expect.unreachable("Harus melempar ProfileLoadError");
    } catch (error) {
      expect(error).toBeInstanceOf(ProfileLoadError);
      expect((error as Error).message).not.toMatch(/FATAL|secret|XX000/i);
    }
  });

  it("updateProfileIdentityAction mengabaikan user_id & kolom sistem dari browser dan hanya memperbarui full_name milik user.id", async () => {
    const result = await updateProfileIdentityAction(
      INITIAL_PROFILE_ACTION_STATE,
      makeFormData({
        id: "attacker-target-id",
        user_id: "attacker-target-id",
        created_at: "1999-01-01T00:00:00Z",
        fullName: "  Anisa Baru  ",
      })
    );

    expect(result.status).toBe("success");
    expect(mockState.lastTable).toBe("profiles");
    expect(mockState.lastUpdatePayload).toEqual({ full_name: "Anisa Baru" });
    expect(mockState.lastEqCall).toEqual({
      column: "id",
      value: "user-owner-1111",
    });
  });

  it("updateProfileIdentityAction mengalihkan saat sesi berakhir & menyaring error DB", async () => {
    mockState.user = null;
    await expect(
      updateProfileIdentityAction(
        INITIAL_PROFILE_ACTION_STATE,
        makeFormData({ fullName: "Anisa Baru" })
      )
    ).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Faccount%2Fprofile&reason=session_expired"
    );

    mockState.user = {
      id: "user-owner-1111",
      email: "owner@example.com",
      email_confirmed_at: "2026-12-01T00:00:00Z",
    };
    mockState.updateResult = {
      data: null,
      error: { code: "500", message: "internal relation profiles pg error" },
    };
    const errResult = await updateProfileIdentityAction(
      INITIAL_PROFILE_ACTION_STATE,
      makeFormData({ fullName: "Anisa Baru" })
    );
    expect(errResult.status).toBe("error");
    expect(errResult.message).not.toMatch(/relation|pg error|500/i);
  });

  it("updateProfilePrivacyAction memperbarui baris sensitif milik user.id dan fallback ke INSERT jika baris belum ada", async () => {
    const ok = await updateProfilePrivacyAction(
      INITIAL_PROFILE_ACTION_STATE,
      makeFormData({
        user_id: "other-user-id",
        phone: "0812-0000-1111",
        paymentInfo: "GoPay 081200001111",
        phoneVisibility: "household_active",
        paymentInfoVisibility: "counterparties_only",
      })
    );
    expect(ok.status).toBe("success");
    expect(mockState.lastUpdatePayload).toEqual({
      phone: "0812-0000-1111",
      payment_info: "GoPay 081200001111",
      phone_visibility: "household_active",
      payment_info_visibility: "counterparties_only",
    });
    expect(mockState.lastEqCall).toEqual({
      column: "user_id",
      value: "user-owner-1111",
    });

    // Fallback insert ketika baris belum tersedia
    mockState.updateResult = { data: null, error: null };
    const inserted = await updateProfilePrivacyAction(
      INITIAL_PROFILE_ACTION_STATE,
      makeFormData({
        phone: "",
        paymentInfo: "OVO 081200002222",
        phoneVisibility: "private",
        paymentInfoVisibility: "private",
      })
    );
    expect(inserted.status).toBe("success");
    expect(mockState.lastInsertPayload).toEqual({
      user_id: "user-owner-1111",
      phone: null,
      payment_info: "OVO 081200002222",
      phone_visibility: "private",
      payment_info_visibility: "private",
    });
  });

  it("updateProfilePrivacyAction menolak input tidak valid dan mengalihkan saat sesi berakhir", async () => {
    const bad = await updateProfilePrivacyAction(
      INITIAL_PROFILE_ACTION_STATE,
      makeFormData({
        phone: "not-a-phone",
        paymentInfo: "",
        phoneVisibility: "private",
        paymentInfoVisibility: "invalid_enum",
      })
    );
    expect(bad.status).toBe("error");
    expect(bad.fieldErrors?.phone).toBeDefined();
    expect(bad.fieldErrors?.paymentInfoVisibility).toBeDefined();
    expect(mockState.lastUpdatePayload).toBeNull();

    mockState.user = null;
    await expect(
      updateProfilePrivacyAction(
        INITIAL_PROFILE_ACTION_STATE,
        makeFormData({
          phone: "",
          paymentInfo: "",
          phoneVisibility: "private",
          paymentInfoVisibility: "private",
        })
      )
    ).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Faccount%2Fprofile&reason=session_expired"
    );
  });
});
