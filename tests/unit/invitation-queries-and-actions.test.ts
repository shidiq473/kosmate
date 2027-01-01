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
  } as { id: string; email: string; email_confirmed_at: string | null } | null,
  profileRow: { id: "user-1111", full_name: "Anisa Putri" } as Record<string, unknown> | null,
  membershipRow: { role: "admin", status: "active", joined_at: "2026-12-01T00:00:00Z" } as Record<
    string,
    unknown
  > | null,
  householdRow: {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Kos Melati",
    description: null,
    address: null,
    timezone: "Asia/Jakarta",
    created_at: "2026-12-01T00:00:00Z",
  } as Record<string, unknown> | null,
  invRows: [] as Array<Record<string, unknown>>,
  invQueryCalled: false,
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rpcResponses: {} as Record<string, { data: unknown; error: unknown }>,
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
        error: null,
      })),
    },
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      mockState.rpcCalls.push({ fn, args });
      return (
        mockState.rpcResponses[fn] ?? {
          data: null,
          error: { message: `NO_MOCK_${fn}` },
        }
      );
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
      if (table === "household_members") {
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              maybeSingle: async () => ({
                data: mockState.membershipRow,
                error: null,
              }),
            };
            return chain;
          },
        };
      }
      if (table === "households") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: mockState.householdRow,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "household_invitations") {
        mockState.invQueryCalled = true;
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({ data: mockState.invRows, error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  })),
}));

import {
  acceptInvitationAction,
  createHouseholdInvitationAction,
  revokeHouseholdInvitationAction,
} from "@/features/households/invitation-actions";
import {
  INITIAL_ACCEPT_INVITATION_STATE,
  INITIAL_CREATE_INVITATION_STATE,
  INITIAL_REVOKE_INVITATION_STATE,
} from "@/features/households/invitation-errors";
import {
  getHouseholdMembersAndInvitationsPageData,
  getJoinInvitationPageData,
} from "@/features/households/invitation-queries";

function makeFormData(entries: Record<string, string>): FormData {
  const fd = new FormData();
  Object.entries(entries).forEach(([k, v]) => fd.set(k, v));
  return fd;
}

beforeEach(() => {
  mockState.user = {
    id: "user-1111",
    email: "ani@example.com",
    email_confirmed_at: "2026-12-01T00:00:00Z",
  };
  mockState.membershipRow = {
    role: "admin",
    status: "active",
    joined_at: "2026-12-01T00:00:00Z",
  };
  mockState.invRows = [];
  mockState.invQueryCalled = false;
  mockState.rpcCalls = [];
  mockState.rpcResponses = {
    get_household_member_directory: {
      data: [
        {
          user_id: "user-1111",
          full_name: "Anisa Putri",
          role: "admin",
          status: "active",
          joined_at: "2026-12-01T00:00:00Z",
          phone: null,
          payment_info: null,
        },
      ],
      error: null,
    },
    create_household_invitation: {
      data: [{ invitation_id: "inv-new-1", expires_at: "2027-01-03T00:00:00Z" }],
      error: null,
    },
    revoke_household_invitation: {
      data: [
        {
          invitation_id: "22222222-2222-4222-8222-222222222222",
          status: "revoked",
          revoked_at: "2026-12-27T05:00:00Z",
        },
      ],
      error: null,
    },
    preview_household_invitation: {
      data: [
        {
          preview_status: "valid",
          household_id: null,
          household_name: "Kos Melati",
          household_timezone: "Asia/Jakarta",
          assigned_role: "member",
          inviter_name: "Anisa Putri",
          expires_at: "2027-01-03T00:00:00Z",
          email_restricted: false,
        },
      ],
      error: null,
    },
    accept_household_invitation: {
      data: [{ household_id: "33333333-3333-4333-8333-333333333333", role: "member" }],
      error: null,
    },
  };
});

describe("invitation queries", () => {
  it("memuat riwayat undangan HANYA untuk admin, tidak untuk member biasa", async () => {
    mockState.invRows = [
      {
        id: "inv-1",
        code_hint: "KM-AB••-••••-••CD",
        invited_email: null,
        role: "member",
        status: "pending",
        expires_at: "2027-01-01T00:00:00Z",
        created_at: "2026-12-27T01:00:00Z",
        accepted_at: null,
        revoked_at: null,
      },
    ];

    const adminData = await getHouseholdMembersAndInvitationsPageData(
      "11111111-1111-4111-8111-111111111111"
    );
    expect(mockState.invQueryCalled).toBe(true);
    expect(adminData.invitations).toHaveLength(1);

    mockState.invQueryCalled = false;
    mockState.membershipRow = {
      role: "member",
      status: "active",
      joined_at: "2026-12-01T00:00:00Z",
    };
    const memberData = await getHouseholdMembersAndInvitationsPageData(
      "11111111-1111-4111-8111-111111111111"
    );
    expect(mockState.invQueryCalled).toBe(false);
    expect(memberData.invitations).toEqual([]);
  });

  it("getJoinInvitationPageData mengarahkan guest ke login sambil mempertahankan ?token=, serta menghash token sebelum memanggil RPC", async () => {
    mockState.user = null;
    const sampleToken = "x".repeat(43);
    await expect(
      getJoinInvitationPageData({ rawToken: sampleToken })
    ).rejects.toThrow(
      `NEXT_REDIRECT:/login?next=${encodeURIComponent(`/join?token=${sampleToken}`)}&reason=session_expired`
    );

    mockState.user = {
      id: "user-1111",
      email: "ani@example.com",
      email_confirmed_at: "2026-12-01T00:00:00Z",
    };
    const bad = await getJoinInvitationPageData({ rawToken: "too-short" });
    expect(bad.preview?.previewStatus).toBe("invalid_format");
    expect(mockState.rpcCalls).toHaveLength(0);

    const ok = await getJoinInvitationPageData({ rawToken: sampleToken });
    expect(ok.preview?.previewStatus).toBe("valid");
    expect(ok.preview?.householdId).toBeNull();
    expect(mockState.rpcCalls[0]?.fn).toBe("preview_household_invitation");
    const sentHash = String(mockState.rpcCalls[0]?.args.p_token_hash);
    expect(sentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(sentHash).not.toBe(sampleToken);
  });
});

describe("invitation server actions", () => {
  it("createHouseholdInvitationAction mengirim hanya hash SHA-256 ke RPC dan mengembalikan plaintext sekali", async () => {
    const res = await createHouseholdInvitationAction(
      INITIAL_CREATE_INVITATION_STATE,
      makeFormData({
        householdId: "11111111-1111-4111-8111-111111111111",
        role: "member",
        invitedEmail: "teman@example.com",
        expiresInHours: "72",
      })
    );

    expect(res.status).toBe("success");
    expect(res.revealedInvitation?.rawCode).toMatch(/^KM-/);
    expect(res.revealedInvitation?.inviteLink).toContain("/join?token=");
    const args = mockState.rpcCalls[0]!.args;
    expect(args.p_code_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(args.p_token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(args.p_code_hash).not.toBe(res.revealedInvitation?.rawCode);
    expect(args.p_token_hash).not.toContain(res.revealedInvitation?.rawCode);
  });

  it("revokeHouseholdInvitationAction memvalidasi input dan memanggil RPC", async () => {
    const bad = await revokeHouseholdInvitationAction(
      INITIAL_REVOKE_INVITATION_STATE,
      makeFormData({ householdId: "bad", invitationId: "bad" })
    );
    expect(bad.status).toBe("error");
    expect(mockState.rpcCalls).toHaveLength(0);

    const ok = await revokeHouseholdInvitationAction(
      INITIAL_REVOKE_INVITATION_STATE,
      makeFormData({
        householdId: "11111111-1111-4111-8111-111111111111",
        invitationId: "22222222-2222-4222-8222-222222222222",
      })
    );
    expect(ok.status).toBe("success");
    expect(mockState.rpcCalls[0]?.fn).toBe("revoke_household_invitation");
  });

  it("acceptInvitationAction mengabaikan household_id/role browser, menghash kode, dan redirect ke /h/[id]?joined=1", async () => {
    await expect(
      acceptInvitationAction(
        INITIAL_ACCEPT_INVITATION_STATE,
        makeFormData({
          mode: "code",
          value: "kmab23cd45ef67",
          household_id: "forged-hh",
          role: "admin",
          user_id: "forged-user",
        })
      )
    ).rejects.toThrow(
      "NEXT_REDIRECT:/h/33333333-3333-4333-8333-333333333333?joined=1"
    );

    const call = mockState.rpcCalls[0]!;
    expect(call.fn).toBe("accept_household_invitation");
    expect(Object.keys(call.args)).toEqual(["p_token_hash", "p_code_hash"]);
    expect(String(call.args.p_code_hash)).toMatch(/^[a-f0-9]{64}$/);
  });
});
