import React, { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  sanitizeHouseholdSubpath,
  buildHouseholdSwitchTargetPath,
} from "@/features/households/constants";
import { computeLiveSplitPreview } from "@/features/expenses/live-split-preview";

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const EXP_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EXP_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_A = "00000000-0000-4000-8000-000000000001";
const USER_B = "00000000-0000-4000-8000-000000000002";
const USER_C = "00000000-0000-4000-8000-000000000003";

const MEMBERS = [
  { userId: USER_A, fullName: "Anisa Putri", role: "admin" as const, status: "active" as const },
  { userId: USER_B, fullName: "Budi Pratama", role: "member" as const, status: "active" as const },
  { userId: USER_C, fullName: "Citra Dewi", role: "member" as const, status: "active" as const },
];

const mockPageData = {
  list: null as unknown,
  detail: null as unknown,
};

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
  usePathname: () => `/h/${HH_A}/expenses`,
}));

vi.mock("@/features/expenses/queries", () => ({
  getHouseholdExpensesListPageData: vi.fn(async () => mockPageData.list),
  getHouseholdExpenseDetailPageData: vi.fn(async () => mockPageData.detail),
  getHouseholdExpenseFormPageData: vi.fn(async () => ({
    context: {
      userId: USER_A,
      userFullName: "Anisa Putri",
      userEmail: "ani@example.com",
      household: {
        id: HH_A,
        name: "Kos Melati",
        description: null,
        address: null,
        timezone: "Asia/Jakarta",
        createdAt: "2026-12-01T00:00:00Z",
      },
      membership: { role: "admin", status: "active", joinedAt: "2026-12-01T00:00:00Z" },
    },
    activeMembers: MEMBERS,
    defaultExpenseDate: "2027-01-02",
    todayInTz: "2027-01-02",
  })),
}));

import { ExpenseFilters } from "@/features/expenses/components/expense-filters";
import { ExpenseForm } from "@/features/expenses/components/expense-form";
import { VoidExpenseDialog } from "@/features/expenses/components/void-expense-dialog";
import HouseholdExpensesPage from "@/app/(dashboard)/h/[householdId]/expenses/page";
import HouseholdExpensesLoading from "@/app/(dashboard)/h/[householdId]/expenses/loading";
import HouseholdExpensesError from "@/app/(dashboard)/h/[householdId]/expenses/error";
import ExpenseDetailPage from "@/app/(dashboard)/h/[householdId]/expenses/[expenseId]/page";
import EditExpensePage from "@/app/(dashboard)/h/[householdId]/expenses/[expenseId]/edit/page";

function makeBaseContext(role: "admin" | "member" = "admin", userId = USER_A) {
  return {
    userId,
    userFullName: role === "admin" ? "Anisa Putri" : "Citra Dewi",
    userEmail: "user@example.com",
    household: {
      id: HH_A,
      name: "Kos Melati",
      description: null,
      address: null,
      timezone: "Asia/Jakarta",
      createdAt: "2026-12-01T00:00:00Z",
    },
    membership: { role, status: "active" as const, joinedAt: "2026-12-01T00:00:00Z" },
  };
}

beforeEach(() => {
  mockPageData.list = null;
  mockPageData.detail = null;
});

describe("Phase 3A — Live Split Preview, UI Components, Routes & Isolation", () => {
  it("computes live split preview accurately for equal, custom, and percentage (Hamilton) methods", () => {
    const eq = computeLiveSplitPreview({
      rawAmount: "100.000",
      splitMethod: "equal",
      participants: MEMBERS.map((m) => ({ ...m, included: true })),
    });
    expect(eq.isValid).toBe(true);
    expect(eq.remainingAmount).toBe(0n);
    expect(eq.rows.map((r) => r.shareAmount)).toEqual([33_334n, 33_333n, 33_333n]);

    const customBad = computeLiveSplitPreview({
      rawAmount: "100.000",
      splitMethod: "custom",
      participants: [
        { ...MEMBERS[0]!, included: true, customAmount: "50.000" },
        { ...MEMBERS[1]!, included: true, customAmount: "49.999" },
        { ...MEMBERS[2]!, included: false },
      ],
    });
    expect(customBad.isValid).toBe(false);
    expect(customBad.remainingAmount).toBe(1n);
    expect(customBad.errorMessage).toContain("Rp 1");

    const pctOk = computeLiveSplitPreview({
      rawAmount: "10.000",
      splitMethod: "percentage",
      participants: [
        { ...MEMBERS[0]!, included: true, percentage: "33.33" },
        { ...MEMBERS[1]!, included: true, percentage: "33.33" },
        { ...MEMBERS[2]!, included: true, percentage: "33.34" },
      ],
    });
    expect(pctOk.isValid).toBe(true);
    expect(pctOk.allocatedBps).toBe(10_000n);
    expect(pctOk.remainingBps).toBe(0n);
    expect(pctOk.rows.map((r) => r.shareAmount)).toEqual([3333n, 3333n, 3334n]);
  });

  it("renders ExpenseForm in create and amend modes with live preview, tabular-nums, and disabled invalid submit", () => {
    const createHtml = renderToStaticMarkup(
      React.createElement(ExpenseForm, {
        mode: "create",
        householdId: HH_A,
        householdTimezone: "Asia/Jakarta",
        todayInTz: "2027-01-02",
        idempotencyKey: "99999999-9999-4999-8999-999999999999",
        activeMembers: MEMBERS,
        initialValues: {
          title: "",
          amount: "100.000",
          category: "utilities",
          paidBy: USER_A,
          expenseDate: "2027-01-02",
          splitMethod: "equal",
          notes: "",
          includedUserIds: MEMBERS.map((m) => m.userId),
        },
        cancelHref: `/h/${HH_A}/expenses`,
      })
    );
    expect(createHtml).toContain('name="idempotencyKey"');
    expect(createHtml).toContain("Rp 33.334");
    expect(createHtml).toContain("Rp 33.333");
    expect(createHtml).toContain("tabular-money");
    expect(createHtml).toContain("Simpan Pengeluaran");

    const invalidHtml = renderToStaticMarkup(
      React.createElement(ExpenseForm, {
        mode: "amend",
        householdId: HH_A,
        householdTimezone: "Asia/Jakarta",
        todayInTz: "2027-01-02",
        activeMembers: MEMBERS,
        initialValues: {
          expenseId: EXP_1,
          title: "Token Listrik",
          amount: "0",
          category: "utilities",
          paidBy: USER_A,
          expenseDate: "2027-01-02",
          splitMethod: "custom",
          notes: "",
          includedUserIds: [USER_A, USER_B],
        },
        cancelHref: `/h/${HH_A}/expenses/${EXP_1}`,
      })
    );
    expect(invalidHtml).toContain("Alasan Perubahan (Wajib)");
    expect(invalidHtml).toContain('name="expenseId"');
    expect(invalidHtml).toContain("disabled");
  });

  it("renders ExpenseFilters, VoidExpenseDialog trigger, list states, loading skeletons, and safe error boundaries", async () => {
    const filterHtml = renderToStaticMarkup(
      React.createElement(ExpenseFilters, {
        actionPath: `/h/${HH_A}/expenses`,
        filters: {
          q: "Listrik",
          category: "utilities",
          payer: USER_A,
          status: "active",
          from: "2027-01-01",
          to: "2027-01-31",
          page: 1,
          hasActiveFilters: true,
        },
        members: MEMBERS,
      })
    );
    expect(filterHtml).toContain("Listrik &amp; Air");
    expect(filterHtml).toContain("Reset");

    const voidHtml = renderToStaticMarkup(
      React.createElement(VoidExpenseDialog, {
        householdId: HH_A,
        expenseId: EXP_1,
        expenseTitle: "Token Listrik",
        expenseAmountFormatted: "Rp 100.000",
      })
    );
    expect(voidHtml).toContain("Batalkan (Void)");

    // Empty state with CTA
    mockPageData.list = {
      context: makeBaseContext(),
      filters: {
        q: "",
        category: "",
        payer: "",
        status: "active_voided",
        from: "",
        to: "",
        page: 1,
        hasActiveFilters: false,
      },
      items: [],
      totalCount: 0,
      totalPages: 1,
      hasAnyExpenses: false,
      members: MEMBERS,
    };
    const emptyHtml = renderToStaticMarkup(
      await HouseholdExpensesPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({}),
      })
    );
    expect(emptyHtml).toContain("Belum ada pengeluaran tercatat");
    expect(emptyHtml).toContain(`href="/h/${HH_A}/expenses/new"`);

    // Populated list
    mockPageData.list = {
      ...(mockPageData.list as object),
      items: [
        {
          id: EXP_1,
          title: "WiFi Januari",
          category: "internet",
          amount: "300000",
          amountFormatted: "Rp 300.000",
          paidBy: USER_A,
          paidByName: "Anisa Putri",
          splitMethod: "equal",
          expenseDate: "2027-01-02",
          status: "active",
          version: 2,
          participantCount: 3,
          participantSummary: "Anisa Putri, Budi Pratama, +1",
        },
      ],
      totalCount: 1,
      hasAnyExpenses: true,
    };
    const listHtml = renderToStaticMarkup(
      await HouseholdExpensesPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({}),
      })
    );
    expect(listHtml).toContain("WiFi Januari");
    expect(listHtml).toContain("Rp 300.000");
    expect(listHtml).toContain("v2");

    // Loading & error boundary
    const loadingHtml = renderToStaticMarkup(React.createElement(HouseholdExpensesLoading));
    expect(loadingHtml).toContain('aria-busy="true"');

    const errorHtml = renderToStaticMarkup(
      React.createElement(HouseholdExpensesError, {
        error: new Error("secret postgres detail"),
        reset: () => {},
      })
    );
    expect(errorHtml).toContain('href="/onboarding?mode=switch"');
    expect(errorHtml).not.toContain("secret postgres detail");
  });

  it("gates Amend and Void buttons on ExpenseDetailPage and EditExpensePage strictly by owner/admin and active status", async () => {
    const baseExpense = {
      id: EXP_2,
      householdId: HH_A,
      rootExpenseId: EXP_1,
      amendsExpenseId: EXP_1,
      supersededById: null,
      title: "Token Listrik v2",
      category: "utilities" as const,
      amount: "100000",
      amountFormatted: "Rp 100.000",
      paidBy: USER_A,
      paidByName: "Anisa Putri",
      splitMethod: "equal" as const,
      expenseDate: "2027-01-02",
      notes: "Revisi dari struk PLN",
      status: "active" as const,
      version: 2,
      createdBy: USER_A,
      createdByName: "Anisa Putri",
      createdAt: "2027-01-02T08:00:00Z",
      voidedAt: null,
      voidedByName: null,
      voidReason: null,
      shares: [
        {
          userId: USER_A,
          fullName: "Anisa Putri",
          memberStatus: "active" as const,
          shareAmount: "50000",
          shareAmountFormatted: "Rp 50.000",
          percentageBps: null,
          percentageLabel: null,
        },
        {
          userId: USER_B,
          fullName: "Budi Pratama",
          memberStatus: "active" as const,
          shareAmount: "50000",
          shareAmountFormatted: "Rp 50.000",
          percentageBps: null,
          percentageLabel: null,
        },
      ],
      versionHistory: [
        {
          id: EXP_1,
          version: 1,
          status: "superseded" as const,
          amount: "80000",
          amountFormatted: "Rp 80.000",
          title: "Token Listrik",
          expenseDate: "2027-01-02",
          createdAt: "2027-01-02T07:00:00Z",
          createdByName: "Anisa Putri",
          voidReason: "Koreksi nominal",
          isCurrent: false,
        },
        {
          id: EXP_2,
          version: 2,
          status: "active" as const,
          amount: "100000",
          amountFormatted: "Rp 100.000",
          title: "Token Listrik v2",
          expenseDate: "2027-01-02",
          createdAt: "2027-01-02T08:00:00Z",
          createdByName: "Anisa Putri",
          voidReason: null,
          isCurrent: true,
        },
      ],
      latestActiveVersionId: EXP_2,
    };

    // Owner/admin sees Amend + Void + version chain
    mockPageData.detail = {
      kind: "found",
      context: makeBaseContext("admin", USER_A),
      expense: baseExpense,
      isOwnerOrAdmin: true,
      canAmend: true,
      canVoid: true,
      activeMembers: MEMBERS,
      todayInTz: "2027-01-02",
    };
    const adminHtml = renderToStaticMarkup(
      await ExpenseDetailPage({
        params: Promise.resolve({ householdId: HH_A, expenseId: EXP_2 }),
        searchParams: Promise.resolve({ replayed: "1" }),
      })
    );
    expect(adminHtml).toContain("Ubah (Amend)");
    expect(adminHtml).toContain("Batalkan (Void)");
    expect(adminHtml).toContain("Pengiriman ulang aman terdeteksi");
    expect(adminHtml).toContain("Riwayat Versi (2)");

    // Regular non-owner member does NOT see Amend/Void and EditPage rejects
    mockPageData.detail = {
      ...(mockPageData.detail as object),
      context: makeBaseContext("member", USER_C),
      isOwnerOrAdmin: false,
      canAmend: false,
      canVoid: false,
    };
    const memberHtml = renderToStaticMarkup(
      await ExpenseDetailPage({
        params: Promise.resolve({ householdId: HH_A, expenseId: EXP_2 }),
        searchParams: Promise.resolve({}),
      })
    );
    expect(memberHtml).not.toContain("Ubah (Amend)");
    expect(memberHtml).not.toContain("Batalkan (Void)");

    const blockedEditHtml = renderToStaticMarkup(
      await EditExpensePage({
        params: Promise.resolve({ householdId: HH_A, expenseId: EXP_2 }),
      })
    );
    expect(blockedEditHtml).toContain("Pengeluaran tidak dapat diubah");
  });

  it("sanitizes /expenses subpaths safely on household switching", () => {
    expect(sanitizeHouseholdSubpath("/expenses")).toBe("/expenses");
    expect(sanitizeHouseholdSubpath(`/h/${HH_A}/expenses`)).toBe("/expenses");
    expect(sanitizeHouseholdSubpath(`/h/${HH_A}/expenses/new`)).toBe("/expenses");
    expect(sanitizeHouseholdSubpath(`/h/${HH_A}/expenses/${EXP_1}`)).toBe("/expenses");
    expect(sanitizeHouseholdSubpath(`/h/${HH_A}/expenses/${EXP_1}/edit`)).toBe("/expenses");
    expect(sanitizeHouseholdSubpath("//evil.com/expenses")).toBe("");
    expect(buildHouseholdSwitchTargetPath(HH_B, `/h/${HH_A}/expenses/${EXP_1}`)).toBe(
      `/h/${HH_B}/expenses`
    );
  });
});
