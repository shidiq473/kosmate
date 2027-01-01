import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectSignal extends Error {
  constructor(public readonly url: string) {
    super(`NEXT_REDIRECT:${url}`);
  }
}

const mockState = {
  user: {
    id: "user-1111",
    email: "ani@example.com",
    email_confirmed_at: "2026-12-01T00:00:00Z",
  } as {
    id: string;
    email: string;
    email_confirmed_at: string | null;
  } | null,
  authError: null as { message: string } | null,
  profileRow: { id: "user-1111", full_name: "Anisa Putri" } as Record<string, unknown> | null,
  privacyRow: { active_household_id: null } as Record<string, unknown> | null,
  membershipList: [] as Array<Record<string, unknown>>,
  singleMembershipRow: null as Record<string, unknown> | null,
  singleHouseholdRow: null as Record<string, unknown> | null,
  rpcCalls: 0,
  rpcResult: {
    data: [{ household_id: "22222222-2222-4222-8222-222222222222", replayed: false }] as Array<{
      household_id: string;
      replayed: boolean;
    }> | null,
    error: null as { code?: string; message: string } | null,
  },
  lastRpcArgs: null as Record<string, unknown> | null,
  preferenceUpdates: 0,
  preRpcHouseholdSelects: 0,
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
    rpc: vi.fn(async (_fn: string, args: Record<string, unknown>) => {
      mockState.rpcCalls += 1;
      mockState.lastRpcArgs = args;
      await new Promise((r) => setTimeout(r, 15));
      return mockState.rpcResult;
    }),
    from: (table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: mockState.profileRow, error: null }),
            }),
          }),
        };
      }
      if (table === "profile_sensitive_details") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: mockState.privacyRow, error: null }),
            }),
          }),
          update: () => {
            mockState.preferenceUpdates += 1;
            return {
              eq: async () => ({ error: null }),
            };
          },
        };
      }
      if (table === "household_members") {
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              order: async () => ({ data: mockState.membershipList, error: null }),
              maybeSingle: async () => ({
                data: mockState.singleMembershipRow,
                error: null,
              }),
            };
            return chain;
          },
        };
      }
      if (table === "households") {
        mockState.preRpcHouseholdSelects += 1;
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              maybeSingle: async () => ({
                data: mockState.singleHouseholdRow,
                error: null,
              }),
            };
            return chain;
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  })),
}));

import { createHouseholdAction } from "@/features/households/actions";
import { INITIAL_HOUSEHOLD_ACTION_STATE } from "@/features/households/errors";
import { resetHouseholdIdempotencyStateForTests } from "@/features/households/idempotency";
import {
  getOnboardingPageData,
  getVerifiedHouseholdContext,
} from "@/features/households/queries";

function makeFormData(entries: Record<string, string>): FormData {
  const fd = new FormData();
  Object.entries(entries).forEach(([key, value]) => fd.set(key, value));
  return fd;
}

beforeEach(() => {
  resetHouseholdIdempotencyStateForTests();
  mockState.user = {
    id: "user-1111",
    email: "ani@example.com",
    email_confirmed_at: "2026-12-01T00:00:00Z",
  };
  mockState.authError = null;
  mockState.profileRow = { id: "user-1111", full_name: "Anisa Putri" };
  mockState.privacyRow = { active_household_id: null };
  mockState.membershipList = [];
  mockState.singleMembershipRow = null;
  mockState.singleHouseholdRow = null;
  mockState.rpcCalls = 0;
  mockState.rpcResult = {
    data: [{ household_id: "22222222-2222-4222-8222-222222222222", replayed: false }],
    error: null,
  };
  mockState.lastRpcArgs = null;
  mockState.preferenceUpdates = 0;
  mockState.preRpcHouseholdSelects = 0;
});

describe("household onboarding queries", () => {
  it("getOnboardingPageData mengarahkan anonim ke login dan TIDAK membuat household otomatis saat kosong", async () => {
    mockState.user = null;
    await expect(getOnboardingPageData()).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Fonboarding&reason=session_expired"
    );

    mockState.user = {
      id: "user-1111",
      email: "ani@example.com",
      email_confirmed_at: "2026-12-01T00:00:00Z",
    };
    const data = await getOnboardingPageData();
    expect(data.activeHouseholds).toEqual([]);
    expect(data.preferredHouseholdId).toBeNull();
    expect(mockState.rpcCalls).toBe(0);
  });

  it("getOnboardingPageData mengarahkan ke household preferensi aktif kecuali stayOnPage=true", async () => {
    mockState.privacyRow = {
      active_household_id: "33333333-3333-4333-8333-333333333333",
    };
    mockState.membershipList = [
      {
        household_id: "44444444-4444-4444-8444-444444444444",
        role: "member",
        status: "active",
        joined_at: "2026-12-20T00:00:00Z",
        households: {
          id: "44444444-4444-4444-8444-444444444444",
          name: "Kos Lama",
          timezone: "Asia/Jakarta",
        },
      },
      {
        household_id: "33333333-3333-4333-8333-333333333333",
        role: "admin",
        status: "active",
        joined_at: "2026-12-10T00:00:00Z",
        households: {
          id: "33333333-3333-4333-8333-333333333333",
          name: "Kos Preferensi",
          timezone: "Asia/Makassar",
        },
      },
    ];

    await expect(getOnboardingPageData()).rejects.toThrow(
      "NEXT_REDIRECT:/h/33333333-3333-4333-8333-333333333333"
    );

    const stayed = await getOnboardingPageData({ stayOnPage: true });
    expect(stayed.preferredHouseholdId).toBe(
      "33333333-3333-4333-8333-333333333333"
    );
  });

  it("getVerifiedHouseholdContext memvalidasi UUID, sesi, dan membership aktif langsung dari URL", async () => {
    await expect(getVerifiedHouseholdContext("bukan-uuid")).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding?error=household_access_denied"
    );

    mockState.user = null;
    await expect(
      getVerifiedHouseholdContext("22222222-2222-4222-8222-222222222222")
    ).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Fh%2F22222222-2222-4222-8222-222222222222&reason=session_expired"
    );

    mockState.user = {
      id: "user-1111",
      email: "ani@example.com",
      email_confirmed_at: "2026-12-01T00:00:00Z",
    };
    await expect(
      getVerifiedHouseholdContext("22222222-2222-4222-8222-222222222222")
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding?error=household_access_denied");

    mockState.singleMembershipRow = {
      role: "admin",
      status: "active",
      joined_at: "2026-12-27T01:00:00Z",
    };
    mockState.singleHouseholdRow = {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Kos Melati",
      description: "Desc",
      address: "Jl. Test",
      timezone: "Asia/Jakarta",
      created_at: "2026-12-27T01:00:00Z",
    };
    const ctx = await getVerifiedHouseholdContext(
      "22222222-2222-4222-8222-222222222222"
    );
    expect(ctx.household.name).toBe("Kos Melati");
    expect(ctx.membership.role).toBe("admin");
  });
});

describe("createHouseholdAction", () => {
  it("menolak user belum login dan memblokir input/idempotencyKey tidak valid tanpa memanggil RPC", async () => {
    mockState.user = null;
    await expect(
      createHouseholdAction(
        INITIAL_HOUSEHOLD_ACTION_STATE,
        makeFormData({
          name: "Kos Baru",
          timezone: "Asia/Jakarta",
          idempotencyKey: "99999999-9999-4999-8999-999999999999",
        })
      )
    ).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Fonboarding%3Fmode%3Dcreate&reason=session_expired"
    );

    mockState.user = {
      id: "user-1111",
      email: "ani@example.com",
      email_confirmed_at: "2026-12-01T00:00:00Z",
    };
    const bad = await createHouseholdAction(
      INITIAL_HOUSEHOLD_ACTION_STATE,
      makeFormData({ name: "A", timezone: "Mars/Olympus" })
    );
    expect(bad.status).toBe("error");
    expect(bad.fieldErrors?.name).toBeDefined();
    expect(bad.fieldErrors?.timezone).toBeDefined();
    expect(bad.fieldErrors?.idempotencyKey).toBeDefined();
    expect(mockState.rpcCalls).toBe(0);
  });

  it("membuat household via RPC tanpa query TOCTOU pra-RPC dan tanpa update active_household_id terpisah", async () => {
    const fd = makeFormData({
      name: "  Kos Melati Baru  ",
      timezone: "Asia/Makassar",
      address: "Jl. Anggrek 1",
      description: "Catatan kos",
      idempotencyKey: "99999999-9999-4999-8999-999999999999",
      user_id: "forged-user",
      created_by: "forged-user",
      role: "member",
    });

    const results = await Promise.allSettled([
      createHouseholdAction(INITIAL_HOUSEHOLD_ACTION_STATE, fd),
      createHouseholdAction(INITIAL_HOUSEHOLD_ACTION_STATE, fd),
    ]);

    expect(mockState.rpcCalls).toBe(1);
    expect(mockState.preRpcHouseholdSelects).toBe(0);
    expect(mockState.preferenceUpdates).toBe(0);
    expect(mockState.lastRpcArgs).toEqual({
      p_name: "Kos Melati Baru",
      p_description: "Catatan kos",
      p_address: "Jl. Anggrek 1",
      p_timezone: "Asia/Makassar",
      p_idempotency_key: "99999999-9999-4999-8999-999999999999",
    });
    for (const r of results) {
      expect(r.status).toBe("rejected");
      if (r.status === "rejected") {
        expect(String(r.reason)).toContain(
          "NEXT_REDIRECT:/h/22222222-2222-4222-8222-222222222222?created=1"
        );
      }
    }
  });

  it("menolak reuse idempotencyKey dengan payload berbeda dengan errorCode IDEMPOTENCY_KEY_CONFLICT", async () => {
    const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    await expect(
      createHouseholdAction(
        INITIAL_HOUSEHOLD_ACTION_STATE,
        makeFormData({
          name: "Kos Pertama",
          timezone: "Asia/Jakarta",
          idempotencyKey: key,
        })
      )
    ).rejects.toThrow("NEXT_REDIRECT:");

    const conflict = await createHouseholdAction(
      INITIAL_HOUSEHOLD_ACTION_STATE,
      makeFormData({
        name: "Kos Berbeda",
        timezone: "Asia/Jakarta",
        idempotencyKey: key,
      })
    );
    expect(conflict.status).toBe("error");
    expect(conflict.errorCode).toBe("IDEMPOTENCY_KEY_CONFLICT");
    expect(mockState.rpcCalls).toBe(1);
  });

  it("meneruskan errorCode DUPLICATE_HOUSEHOLD_REQUEST dari RPC tanpa membocorkan detail DB", async () => {
    mockState.rpcResult = {
      data: null,
      error: {
        code: "P0001",
        message: "DUPLICATE_HOUSEHOLD_REQUEST",
      },
    };
    const res = await createHouseholdAction(
      INITIAL_HOUSEHOLD_ACTION_STATE,
      makeFormData({
        name: "Kos Duplikat",
        timezone: "Asia/Jakarta",
        idempotencyKey: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      })
    );
    expect(res.status).toBe("error");
    expect(res.errorCode).toBe("DUPLICATE_HOUSEHOLD_REQUEST");
    expect(res.message).toMatch(/60 detik/i);
  });

  it("menyaring error internal database saat RPC gagal", async () => {
    mockState.rpcResult = {
      data: null,
      error: {
        code: "XX000",
        message: "FATAL: postgres internal function create_household_with_admin failed",
      },
    };
    const res = await createHouseholdAction(
      INITIAL_HOUSEHOLD_ACTION_STATE,
      makeFormData({
        name: "Kos Uji Error",
        timezone: "Asia/Jakarta",
        idempotencyKey: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      })
    );
    expect(res.status).toBe("error");
    expect(res.message).not.toMatch(/FATAL|postgres|create_household_with_admin|XX000/i);
  });
});
