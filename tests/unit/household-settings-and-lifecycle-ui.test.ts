import React, { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildHouseholdSwitchTargetPath,
  sanitizeHouseholdSubpath,
} from "@/features/households/constants";
import type { HouseholdMembersAndInvitationsPageData } from "@/features/households/invitation-queries";
import type {
  HouseholdMembersLifecycleSupplement,
  HouseholdSettingsPageData,
} from "@/features/households/lifecycle-queries";
import { executeDeactivateOrLeaveMemberForUser } from "@/features/households/lifecycle-service";
import type { KosMateSupabaseClient } from "@/lib/supabase/rpc";

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "00000000-0000-4000-8000-000000000001";
const USER_B = "00000000-0000-4000-8000-000000000002";
const USER_EX = "00000000-0000-4000-8000-000000000003";

let mockSettingsData: HouseholdSettingsPageData;
let mockMembersData: HouseholdMembersAndInvitationsPageData;
let mockLifecycleSupplement: HouseholdMembersLifecycleSupplement;

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  usePathname: () => `/h/${HH_A}/settings`,
}));

vi.mock("@/features/households/lifecycle-queries", () => ({
  getHouseholdSettingsPageData: vi.fn(async () => mockSettingsData),
  getHouseholdMembersLifecycleSupplement: vi.fn(
    async () => mockLifecycleSupplement
  ),
}));

vi.mock("@/features/households/invitation-queries", () => ({
  getHouseholdMembersAndInvitationsPageData: vi.fn(async () => mockMembersData),
}));

import HouseholdMembersPage from "@/app/(dashboard)/h/[householdId]/members/page";
import HouseholdSettingsError from "@/app/(dashboard)/h/[householdId]/settings/error";
import HouseholdSettingsLoading from "@/app/(dashboard)/h/[householdId]/settings/loading";
import HouseholdSettingsPage from "@/app/(dashboard)/h/[householdId]/settings/page";

function makeContext(role: "admin" | "member") {
  return {
    userId: role === "admin" ? USER_A : USER_B,
    userFullName: role === "admin" ? "Anisa Putri" : "Budi Pratama",
    userEmail: role === "admin" ? "ani@example.com" : "budi@example.com",
    household: {
      id: HH_A,
      name: "Kos Melati",
      description: "Kos nyaman dekat kampus",
      address: "Jl. Kaliurang No. 10",
      timezone: "Asia/Jakarta",
      createdAt: "2026-12-01T00:00:00Z",
    },
    membership: {
      role,
      status: "active" as const,
      joinedAt: "2026-12-01T00:00:00Z",
    },
  };
}

beforeEach(() => {
  mockSettingsData = {
    context: makeContext("admin"),
    householdUpdatedAt: "2026-12-20T00:00:00Z",
    activeMemberCount: 2,
    inactiveMemberCount: 1,
    activeAdminCount: 1,
    selfExitReadiness: {
      confirmedBalance: "0",
      confirmedBalanceFormatted: "Rp 0",
      pendingOut: "0",
      pendingOutFormatted: "Rp 0",
      pendingIn: "0",
      pendingInFormatted: "Rp 0",
      hasNonZeroConfirmedBalance: false,
      hasPendingSettlement: false,
      isLastActiveAdmin: true,
      exitBlockReasons: [
        "Admin terakhir tidak dapat keluar atau dinonaktifkan. Angkat anggota aktif lain menjadi Admin terlebih dahulu.",
      ],
      canExitNow: false,
    },
  };

  mockMembersData = {
    context: makeContext("admin"),
    members: [
      {
        userId: USER_A,
        fullName: "Anisa Putri",
        role: "admin",
        status: "active",
        joinedAt: "2026-12-01T00:00:00Z",
        phone: "081234567890",
        paymentInfo: "BCA 1234",
      },
      {
        userId: USER_B,
        fullName: "Budi Pratama",
        role: "member",
        status: "active",
        joinedAt: "2026-12-05T00:00:00Z",
        phone: null,
        paymentInfo: null,
      },
      {
        userId: USER_EX,
        fullName: "Dodi Mantan",
        role: "member",
        status: "inactive",
        joinedAt: "2026-11-01T00:00:00Z",
        phone: null,
        paymentInfo: null,
      },
    ],
    invitations: [],
  };

  mockLifecycleSupplement = {
    activeAdminCount: 1,
    enrichedMembers: [],
    activeMembers: [
      {
        userId: USER_A,
        fullName: "Anisa Putri",
        role: "admin",
        status: "active",
        joinedAt: "2026-12-01T00:00:00Z",
        phone: "081234567890",
        paymentInfo: "BCA 1234",
        leftAt: null,
        confirmedBalance: "0",
        confirmedBalanceFormatted: "Rp 0",
        pendingOut: "0",
        pendingOutFormatted: "Rp 0",
        pendingIn: "0",
        pendingInFormatted: "Rp 0",
        hasNonZeroConfirmedBalance: false,
        hasPendingSettlement: false,
        isLastActiveAdmin: true,
        exitBlockReasons: [
          "Admin terakhir tidak dapat keluar atau dinonaktifkan.",
        ],
        canExitNow: false,
      },
      {
        userId: USER_B,
        fullName: "Budi Pratama",
        role: "member",
        status: "active",
        joinedAt: "2026-12-05T00:00:00Z",
        phone: null,
        paymentInfo: null,
        leftAt: null,
        confirmedBalance: "-50000",
        confirmedBalanceFormatted: "-Rp 50.000",
        pendingOut: "20000",
        pendingOutFormatted: "Rp 20.000",
        pendingIn: "0",
        pendingInFormatted: "Rp 0",
        hasNonZeroConfirmedBalance: true,
        hasPendingSettlement: true,
        isLastActiveAdmin: false,
        exitBlockReasons: ["Saldo terkonfirmasi harus Rp 0."],
        canExitNow: false,
      },
    ],
    inactiveMembers: [
      {
        userId: USER_EX,
        fullName: "Dodi Mantan",
        role: "member",
        status: "inactive",
        joinedAt: "2026-11-01T00:00:00Z",
        phone: null,
        paymentInfo: null,
        leftAt: "2026-12-15T00:00:00Z",
        confirmedBalance: "0",
        confirmedBalanceFormatted: "Rp 0",
        pendingOut: "0",
        pendingOutFormatted: "Rp 0",
        pendingIn: "0",
        pendingInFormatted: "Rp 0",
        hasNonZeroConfirmedBalance: false,
        hasPendingSettlement: false,
        isLastActiveAdmin: false,
        exitBlockReasons: [],
        canExitNow: true,
      },
    ],
  };
});

describe("Phase 3C — Settings & Members UI, RBAC gating, loading/error & post-leave redirects", () => {
  it("renders /settings in editable Admin mode vs read-only Member mode", async () => {
    const adminHtml = renderToStaticMarkup(
      await HouseholdSettingsPage({
        params: Promise.resolve({ householdId: HH_A }),
      })
    );
    expect(adminHtml).toContain("Simpan Perubahan");
    expect(adminHtml).toContain("settings-household-name");
    expect(adminHtml).toContain("Asia/Makassar");
    expect(adminHtml).toContain("Keluar dari Kos");
    expect(adminHtml).toContain("tabular-money");
    expect(adminHtml).not.toContain("Mode baca saja");

    mockSettingsData.context = makeContext("member");
    mockSettingsData.selfExitReadiness.isLastActiveAdmin = false;
    mockSettingsData.selfExitReadiness.exitBlockReasons = [];
    mockSettingsData.selfExitReadiness.canExitNow = true;

    const memberHtml = renderToStaticMarkup(
      await HouseholdSettingsPage({
        params: Promise.resolve({ householdId: HH_A }),
      })
    );
    expect(memberHtml).toContain("Hanya Baca");
    expect(memberHtml).toContain("Mode baca saja");
    expect(memberHtml).toContain("Kos Melati");
    expect(memberHtml).toContain("Jl. Kaliurang No. 10");
    expect(memberHtml).toContain("Siap keluar");
    expect(memberHtml).toContain("Keluar dari Kos");
    expect(memberHtml).not.toContain("Simpan Perubahan");
    expect(memberHtml).not.toContain("settings-household-name");
  });

  it("renders /members with active readiness, inactive former members (left_at), and strict admin vs member gating", async () => {
    const adminHtml = renderToStaticMarkup(
      await HouseholdMembersPage({
        params: Promise.resolve({ householdId: HH_A }),
      })
    );
    expect(adminHtml).toContain("Pengaturan Kos");
    expect(adminHtml).toContain("Admin Tunggal");
    expect(adminHtml).toContain("Saldo -Rp 50.000");
    expect(adminHtml).toContain("Ada Pelunasan Pending");
    expect(adminHtml).toContain("tabular-money");
    expect(adminHtml).toContain("Jadikan Admin");
    expect(adminHtml).toContain("Ubah ke Anggota");
    expect(adminHtml).toContain("Nonaktifkan");
    expect(adminHtml).toContain("Keluar dari Kos");
    expect(adminHtml).toContain("Mantan Penghuni (1 nonaktif)");
    expect(adminHtml).toContain("Dodi Mantan");
    expect(adminHtml).toContain("Keluar 15 Des 2026");

    // Non-admin member cannot see admin-only role/deactivate controls
    mockMembersData.context = makeContext("member");
    const memberHtml = renderToStaticMarkup(
      await HouseholdMembersPage({
        params: Promise.resolve({ householdId: HH_A }),
      })
    );
    expect(memberHtml).not.toContain("Jadikan Admin");
    expect(memberHtml).not.toContain("Ubah ke Anggota");
    expect(memberHtml).not.toContain("Nonaktifkan");
    expect(memberHtml).toContain("Keluar dari Kos");
    expect(memberHtml).toContain("Mantan Penghuni (1 nonaktif)");
  });

  it("renders /settings loading skeleton, sanitized error boundary, and sanitizes /settings subpath", () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(HouseholdSettingsLoading)
    );
    expect(loadingHtml).toContain('aria-busy="true"');

    const errorHtml = renderToStaticMarkup(
      React.createElement(HouseholdSettingsError, {
        error: new Error("secret postgres stack"),
        reset: () => {},
      })
    );
    expect(errorHtml).toContain('href="/onboarding?mode=switch"');
    expect(errorHtml).not.toContain("secret postgres stack");

    expect(sanitizeHouseholdSubpath("/settings")).toBe("/settings");
    expect(sanitizeHouseholdSubpath(`/h/${HH_A}/settings`)).toBe("/settings");
    expect(sanitizeHouseholdSubpath("//evil.com/settings")).toBe("");
    expect(
      buildHouseholdSwitchTargetPath(HH_B, `/h/${HH_A}/settings?tab=general`)
    ).toBe(`/h/${HH_B}/settings`);
  });

  it("computes safe post-leave redirect to remaining active household or /onboarding?left=1", async () => {
    function makeLeaveClient(remaining: Array<{ household_id: string }>) {
      return {
        rpc: vi.fn(async () => ({
          data: [
            {
              user_id: USER_B,
              status: "inactive",
              left_at: "2027-01-02T10:00:00Z",
            },
          ],
          error: null,
        })),
        from: (table: string) => {
          if (table === "household_members") {
            return {
              select: () => {
                const chain = {
                  eq: () => chain,
                  order: async () => ({
                    data: remaining.map((r) => ({
                      household_id: r.household_id,
                      role: "member",
                      status: "active",
                      joined_at: "2026-12-01T00:00:00Z",
                      households: {
                        id: r.household_id,
                        name: "Kos Lain",
                        timezone: "Asia/Jakarta",
                      },
                    })),
                    error: null,
                  }),
                };
                return chain;
              },
            };
          }
          if (table === "profile_sensitive_details") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { active_household_id: null },
                    error: null,
                  }),
                }),
              }),
              update: () => ({
                eq: async () => ({ error: null }),
              }),
            };
          }
          throw new Error(`Unexpected table: ${table}`);
        },
      } as unknown as KosMateSupabaseClient;
    }

    const withRemaining = await executeDeactivateOrLeaveMemberForUser(
      makeLeaveClient([{ household_id: HH_B }]),
      USER_B,
      { householdId: HH_A, targetUserId: USER_B }
    );
    expect(withRemaining).toEqual({
      ok: true,
      mode: "left_self",
      householdId: HH_A,
      userId: USER_B,
      leftAt: "2027-01-02T10:00:00Z",
      redirectTo: `/h/${HH_B}?left=1`,
    });

    const noneLeft = await executeDeactivateOrLeaveMemberForUser(
      makeLeaveClient([]),
      USER_B,
      { householdId: HH_A, targetUserId: USER_B }
    );
    expect(noneLeft).toEqual({
      ok: true,
      mode: "left_self",
      householdId: HH_A,
      userId: USER_B,
      leftAt: "2027-01-02T10:00:00Z",
      redirectTo: "/onboarding?left=1",
    });
  });
});
