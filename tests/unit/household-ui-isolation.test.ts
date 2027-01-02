import React, { type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectSignal extends Error {
  constructor(public readonly url: string) {
    super(`NEXT_REDIRECT:${url}`);
  }
}

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const INV_A_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const mockUiState = {
  pathname: `/h/${HH_A}`,
  user: {
    id: "user-ani",
    email: "ani@example.com",
    email_confirmed_at: "2026-12-01T00:00:00Z",
  },
  privacyRow: { active_household_id: HH_A as string | null },
  households: {
    [HH_A]: {
      id: HH_A,
      name: "Kos Alpha",
      description: "Deskripsi Khusus Alpha",
      address: "Jl. Alpha Rahasia No. 1",
      timezone: "Asia/Jakarta",
      created_at: "2026-12-01T00:00:00Z",
    },
    [HH_B]: {
      id: HH_B,
      name: "Kos Beta",
      description: "Deskripsi Mandiri Beta",
      address: "Jl. Beta Mandiri No. 2",
      timezone: "Asia/Makassar",
      created_at: "2026-12-10T00:00:00Z",
    },
  } as Record<string, Record<string, unknown>>,
  memberships: [] as Array<Record<string, unknown>>,
  invitationsByHousehold: {} as Record<string, Array<Record<string, unknown>>>,
};

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mockUiState.pathname,
  redirect: vi.fn((url: string) => {
    throw new RedirectSignal(url);
  }),
}));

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

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: mockUiState.user },
        error: null,
      })),
    },
    rpc: vi.fn(async (fn: string, args: { p_household_id: string }) => {
      if (fn === "get_household_member_directory") {
        const isAlpha = args.p_household_id === HH_A;
        return {
          data: [
            {
              user_id: "user-ani",
              full_name: "Anisa Putri",
              role: isAlpha ? "admin" : "member",
              status: "active",
              joined_at: "2026-12-01T00:00:00Z",
              phone: isAlpha ? "081111111111" : null,
              payment_info: isAlpha ? "BCA ALPHA-ONLY" : null,
            },
          ],
          error: null,
        };
      }
      return { data: null, error: { message: `UNEXPECTED_RPC_${fn}` } };
    }),
    from: (table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: "user-ani", full_name: "Anisa Putri" },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "profile_sensitive_details") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: mockUiState.privacyRow,
                error: null,
              }),
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            const chain = {
              eq: () => chain,
              select: async () => {
                if ("active_household_id" in payload) {
                  mockUiState.privacyRow = {
                    active_household_id:
                      typeof payload.active_household_id === "string"
                        ? payload.active_household_id
                        : null,
                  };
                }
                return { data: [{ user_id: "user-ani" }], error: null };
              },
            };
            return chain;
          },
        };
      }
      if (table === "household_members") {
        return {
          select: () => {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq: (col: string, val: unknown) => {
                filters[col] = val;
                return chain;
              },
              order: async () => ({
                data: mockUiState.memberships.filter(
                  (row) =>
                    (!filters.user_id || row.user_id === filters.user_id) &&
                    (!filters.status || row.status === filters.status)
                ),
                error: null,
              }),
              maybeSingle: async () => {
                const found =
                  mockUiState.memberships.find(
                    (row) =>
                      (!filters.household_id || row.household_id === filters.household_id) &&
                      (!filters.user_id || row.user_id === filters.user_id) &&
                      (!filters.status || row.status === filters.status)
                  ) ?? null;
                return { data: found, error: null };
              },
              then: (resolve: (value: unknown) => void) => {
                resolve({
                  data: mockUiState.memberships.filter(
                    (row) =>
                      (!filters.household_id || row.household_id === filters.household_id) &&
                      (!filters.user_id || row.user_id === filters.user_id) &&
                      (!filters.status || row.status === filters.status)
                  ),
                  error: null,
                });
              },
            };
            return chain;
          },
        };
      }
      if (table === "household_member_balances") {
        return {
          select: () => ({
            eq: async () => ({
              data: [],
              error: null,
            }),
          }),
        };
      }
      if (table === "households") {
        return {
          select: () => {
            let targetId = "";
            const chain = {
              eq: (_col: string, val: string) => {
                targetId = val;
                return chain;
              },
              maybeSingle: async () => ({
                data: mockUiState.households[targetId] ?? null,
                error: null,
              }),
            };
            return chain;
          },
        };
      }
      if (table === "household_invitations") {
        return {
          select: () => {
            let targetId = "";
            const chain = {
              eq: (_col: string, val: string) => {
                targetId = val;
                return chain;
              },
              order: () => ({
                limit: async () => ({
                  data: mockUiState.invitationsByHousehold[targetId] ?? [],
                  error: null,
                }),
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

import HouseholdError from "@/app/(dashboard)/h/[householdId]/error";
import HouseholdLayout from "@/app/(dashboard)/h/[householdId]/layout";
import HouseholdMembersError from "@/app/(dashboard)/h/[householdId]/members/error";
import HouseholdMembersPage from "@/app/(dashboard)/h/[householdId]/members/page";
import HouseholdLandingPage from "@/app/(dashboard)/h/[householdId]/page";
import { switchHouseholdAction } from "@/features/households/actions";
import { CreateInvitationForm } from "@/features/households/components/create-invitation-form";
import { HouseholdNavLinks } from "@/features/households/components/household-nav-links";
import { HouseholdSwitcher } from "@/features/households/components/household-switcher";
import { RevokeInvitationButton } from "@/features/households/components/revoke-invitation-button";
import {
  INITIAL_CREATE_INVITATION_STATE,
  INITIAL_REVOKE_INVITATION_STATE,
  resolveScopedCreateInvitationState,
  resolveScopedRevokeInvitationState,
} from "@/features/households/invitation-errors";

function collectElements(node: ReactNode, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    node.forEach((child) => collectElements(child, found));
    return found;
  }
  if (!React.isValidElement(node)) {
    return found;
  }
  found.push(node);
  const props = node.props as { children?: ReactNode };
  if (props && props.children !== undefined) {
    collectElements(props.children, found);
  }
  return found;
}

beforeEach(() => {
  mockUiState.pathname = `/h/${HH_A}`;
  mockUiState.privacyRow = { active_household_id: HH_A };
  mockUiState.memberships = [
    {
      household_id: HH_A,
      user_id: "user-ani",
      role: "admin",
      status: "active",
      joined_at: "2026-12-01T00:00:00Z",
      households: mockUiState.households[HH_A],
    },
    {
      household_id: HH_B,
      user_id: "user-ani",
      role: "member",
      status: "active",
      joined_at: "2026-12-10T00:00:00Z",
      households: mockUiState.households[HH_B],
    },
  ];
  mockUiState.invitationsByHousehold = {
    [HH_A]: [
      {
        id: INV_A_ID,
        code_hint: "KM-AL••-••••-••99",
        invited_email: "rahasia-alpha@example.com",
        role: "member",
        status: "pending",
        expires_at: "2027-01-10T00:00:00Z",
        created_at: "2026-12-27T01:00:00Z",
        accepted_at: null,
        revoked_at: null,
      },
    ],
    [HH_B]: [],
  };
});

describe("Phase 2E — UI post-switch isolation & state scoping (AUD-2E-05, NV-2E-02)", () => {
  it("render sebelum & sesudah switchHouseholdAction tidak membocorkan data, alamat, undangan, atau role Kos Alpha ke Kos Beta", async () => {
    const landingA = await HouseholdLandingPage({
      params: Promise.resolve({ householdId: HH_A }),
      searchParams: Promise.resolve({}),
    });
    const layoutA = await HouseholdLayout({
      params: Promise.resolve({ householdId: HH_A }),
      children: landingA,
    });
    const htmlLandingA = renderToStaticMarkup(layoutA);
    expect(htmlLandingA).toContain("Jl. Alpha Rahasia No. 1");
    expect(htmlLandingA).toContain("Admin Aktif");
    expect(htmlLandingA).not.toContain("Jl. Beta Mandiri No. 2");

    mockUiState.pathname = `/h/${HH_A}/members`;
    const membersA = await HouseholdMembersPage({
      params: Promise.resolve({ householdId: HH_A }),
    });
    const htmlMembersA = renderToStaticMarkup(
      await HouseholdLayout({
        params: Promise.resolve({ householdId: HH_A }),
        children: membersA,
      })
    );
    expect(htmlMembersA).toContain("Buat Undangan Baru");
    expect(htmlMembersA).toContain("KM-AL••-••••-••99");
    expect(htmlMembersA).toContain("BCA ALPHA-ONLY");
    expect(htmlMembersA).toContain(`name="householdId" value="${HH_A}"`);

    // Switch Kos Alpha -> Kos Beta via Server Action
    const fd = new FormData();
    fd.set("targetHouseholdId", HH_B);
    fd.set("subpath", `/h/${HH_A}/members`);
    await expect(switchHouseholdAction(fd)).rejects.toThrow(
      `NEXT_REDIRECT:/h/${HH_B}/members`
    );

    mockUiState.pathname = `/h/${HH_B}`;
    const landingB = await HouseholdLandingPage({
      params: Promise.resolve({ householdId: HH_B }),
      searchParams: Promise.resolve({}),
    });
    const htmlLandingB = renderToStaticMarkup(
      await HouseholdLayout({
        params: Promise.resolve({ householdId: HH_B }),
        children: landingB,
      })
    );
    expect(htmlLandingB).toContain("Kos Beta");
    expect(htmlLandingB).toContain("Jl. Beta Mandiri No. 2");
    expect(htmlLandingB).toContain("Anggota Aktif");
    expect(htmlLandingB).not.toContain("Jl. Alpha Rahasia No. 1");
    expect(htmlLandingB).not.toContain("Deskripsi Khusus Alpha");

    mockUiState.pathname = `/h/${HH_B}/members`;
    const membersB = await HouseholdMembersPage({
      params: Promise.resolve({ householdId: HH_B }),
    });
    const htmlMembersB = renderToStaticMarkup(
      await HouseholdLayout({
        params: Promise.resolve({ householdId: HH_B }),
        children: membersB,
      })
    );
    expect(htmlMembersB).toContain("Kos Beta");
    expect(htmlMembersB).toContain("Pengelolaan undangan khusus Admin");
    expect(htmlMembersB).not.toContain("Jl. Alpha Rahasia No. 1");
    expect(htmlMembersB).not.toContain("KM-AL••-••••-••99");
    expect(htmlMembersB).not.toContain("rahasia-alpha@example.com");
    expect(htmlMembersB).not.toContain("BCA ALPHA-ONLY");
    expect(htmlMembersB).not.toContain("Buat Undangan Baru");
    expect(htmlMembersB).not.toContain(`name="householdId" value="${HH_A}"`);
  });

  it("memasang React key eksplisit berbasis householdId pada layout, switcher, nav, form undangan, dan tombol cabut", async () => {
    const layoutTree = await HouseholdLayout({
      params: Promise.resolve({ householdId: HH_A }),
      children: React.createElement("div", null, "child"),
    });
    const layoutEls = collectElements(layoutTree);

    const mainEl = layoutEls.find((el) => el.type === "main");
    expect(mainEl?.key).toBe(HH_A);

    const switchers = layoutEls.filter((el) => el.type === HouseholdSwitcher);
    expect(switchers.map((el) => el.key)).toEqual([
      `desktop-${HH_A}`,
      `mobile-${HH_A}`,
    ]);

    const navs = layoutEls.filter((el) => el.type === HouseholdNavLinks);
    expect(navs.map((el) => el.key)).toEqual([`side-${HH_A}`, `bottom-${HH_A}`]);

    const membersTree = await HouseholdMembersPage({
      params: Promise.resolve({ householdId: HH_A }),
    });
    const memberEls = collectElements(membersTree);

    const createForm = memberEls.find((el) => el.type === CreateInvitationForm);
    expect(createForm?.key).toBe(HH_A);

    const revokeBtn = memberEls.find((el) => el.type === RevokeInvitationButton);
    expect(revokeBtn?.key).toBe(`${HH_A}:${INV_A_ID}`);
  });

  it("menolak reuse state revealedInvitation dan revoke antar-household meskipun tanpa React key", () => {
    const alphaState = {
      status: "success" as const,
      householdId: HH_A,
      message: "Undangan berhasil dibuat.",
      revealedInvitation: {
        householdId: HH_A,
        invitationId: INV_A_ID,
        codeHint: "KM-AL••-••••-••99",
        rawCode: "KM-ALPHA-SECRET",
        inviteLink: "http://localhost:3000/join?token=alpha_secret_token",
        role: "member" as const,
        invitedEmail: null,
        expiresAt: "2027-01-10T00:00:00Z",
      },
    };

    expect(resolveScopedCreateInvitationState(alphaState, HH_A)).toEqual(alphaState);
    expect(resolveScopedCreateInvitationState(alphaState, HH_B)).toEqual(
      INITIAL_CREATE_INVITATION_STATE
    );

    const revokeAlpha = {
      status: "success" as const,
      householdId: HH_A,
      invitationId: INV_A_ID,
      message: "Undangan berhasil dicabut.",
    };
    expect(resolveScopedRevokeInvitationState(revokeAlpha, HH_A, INV_A_ID)).toEqual(
      revokeAlpha
    );
    expect(resolveScopedRevokeInvitationState(revokeAlpha, HH_B, INV_A_ID)).toEqual(
      INITIAL_REVOKE_INVITATION_STATE
    );
    expect(
      resolveScopedRevokeInvitationState(revokeAlpha, HH_A, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
    ).toEqual(INITIAL_REVOKE_INVITATION_STATE);
  });

  it("error fallback boundary mengarah ke /onboarding?mode=switch tanpa redirect loop", () => {
    const htmlRootErr = renderToStaticMarkup(
      React.createElement(HouseholdError, {
        error: new Error("sensitive db detail"),
        reset: () => {},
      })
    );
    const htmlMembersErr = renderToStaticMarkup(
      React.createElement(HouseholdMembersError, {
        error: new Error("sensitive db detail"),
        reset: () => {},
      })
    );

    expect(htmlRootErr).toContain('href="/onboarding?mode=switch"');
    expect(htmlRootErr).not.toContain('href="/onboarding?mode=create"');
    expect(htmlRootErr).not.toContain("sensitive db detail");

    expect(htmlMembersErr).toContain('href="/onboarding?mode=switch"');
    expect(htmlMembersErr).not.toContain('href="/onboarding"');
    expect(htmlMembersErr).not.toContain("sensitive db detail");
  });
});
