import React, { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildHouseholdSwitchTargetPath,
  sanitizeHouseholdSubpath,
} from "@/features/households/constants";
import type { SettlementsPageData } from "@/features/settlements/queries";

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "00000000-0000-4000-8000-000000000001";
const USER_B = "00000000-0000-4000-8000-000000000002";
const USER_C = "00000000-0000-4000-8000-000000000003";
const USER_EX = "00000000-0000-4000-8000-000000000004";
const ST_PEND = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ST_DONE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let mockSettlementsData: SettlementsPageData;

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
  usePathname: () => `/h/${HH_A}/settlements`,
}));

vi.mock("@/features/settlements/queries", () => ({
  getHouseholdSettlementsPageData: vi.fn(async () => mockSettlementsData),
}));

import HouseholdSettlementsPage from "@/app/(dashboard)/h/[householdId]/settlements/page";
import HouseholdSettlementsLoading from "@/app/(dashboard)/h/[householdId]/settlements/loading";
import HouseholdSettlementsError from "@/app/(dashboard)/h/[householdId]/settlements/error";
import { DebtSimplificationCard } from "@/features/settlements/components/debt-simplification-card";
import { PendingSettlementsQueue } from "@/features/settlements/components/pending-settlements-queue";
import { RecordSettlementPanel } from "@/features/settlements/components/record-settlement-panel";

function makeBasePageData(): SettlementsPageData {
  return {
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
    todayInTz: "2027-01-02",
    activeBalances: [],
    inactiveBalancesWithActivity: [],
    allMembers: [],
    confirmedSumZero: true,
    projectedSumZero: true,
    hasPendingConflict: false,
    recommendedTransfers: [],
    manualPairs: [],
    pendingQueue: [],
    historyFilters: {
      status: "all",
      member: "",
      from: "",
      to: "",
      page: 1,
      hasActiveFilters: false,
    },
    historyItems: [],
    historyTotalCount: 0,
    historyTotalPages: 1,
  };
}

beforeEach(() => {
  mockSettlementsData = makeBasePageData();
});

describe("Phase 3B — Settlements UI components, RBAC gating, privacy & route guards", () => {
  it("renders positive all-settled empty state when balances are zero", async () => {
    mockSettlementsData.activeBalances = [
      {
        userId: USER_A,
        fullName: "Anisa Putri",
        role: "admin",
        status: "active",
        paymentInfo: "BCA 1234",
        totalPaid: "0",
        totalPaidFormatted: "Rp 0",
        totalShare: "0",
        totalShareFormatted: "Rp 0",
        totalCompletedOut: "0",
        totalCompletedOutFormatted: "Rp 0",
        totalCompletedIn: "0",
        totalCompletedInFormatted: "Rp 0",
        confirmedBalance: "0",
        confirmedBalanceFormatted: "Rp 0",
        pendingOut: "0",
        pendingOutFormatted: "Rp 0",
        pendingIn: "0",
        pendingInFormatted: "Rp 0",
        projectedBalance: "0",
        projectedBalanceFormatted: "Rp 0",
        availableDebtToSettle: "0",
        availableDebtToSettleFormatted: "Rp 0",
        availableCreditToReceive: "0",
        availableCreditToReceiveFormatted: "Rp 0",
        hasActivity: false,
      },
    ];

    const html = renderToStaticMarkup(
      await HouseholdSettlementsPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({}),
      })
    );
    expect(html).toContain("Total Kelompok Rp 0");
    expect(html).toContain("Semua saldo sudah impas");
    expect(html).toContain("Belum ada riwayat pelunasan");
    expect(html).toContain("tabular-money");
  });

  it("renders populated balances (active + inactive), Min-Cash-Flow transfer, RBAC pending actions, and reversal trigger", async () => {
    mockSettlementsData.activeBalances = [
      {
        userId: USER_A,
        fullName: "Anisa Putri",
        role: "admin",
        status: "active",
        paymentInfo: "BCA 1234567890 a.n. Anisa",
        totalPaid: "200000",
        totalPaidFormatted: "Rp 200.000",
        totalShare: "100000",
        totalShareFormatted: "Rp 100.000",
        totalCompletedOut: "0",
        totalCompletedOutFormatted: "Rp 0",
        totalCompletedIn: "0",
        totalCompletedInFormatted: "Rp 0",
        confirmedBalance: "100000",
        confirmedBalanceFormatted: "+Rp 100.000",
        pendingOut: "0",
        pendingOutFormatted: "Rp 0",
        pendingIn: "40000",
        pendingInFormatted: "Rp 40.000",
        projectedBalance: "60000",
        projectedBalanceFormatted: "+Rp 60.000",
        availableDebtToSettle: "0",
        availableDebtToSettleFormatted: "Rp 0",
        availableCreditToReceive: "60000",
        availableCreditToReceiveFormatted: "Rp 60.000",
        hasActivity: true,
      },
      {
        userId: USER_B,
        fullName: "Budi Pratama",
        role: "member",
        status: "active",
        paymentInfo: null,
        totalPaid: "0",
        totalPaidFormatted: "Rp 0",
        totalShare: "100000",
        totalShareFormatted: "Rp 100.000",
        totalCompletedOut: "0",
        totalCompletedOutFormatted: "Rp 0",
        totalCompletedIn: "0",
        totalCompletedInFormatted: "Rp 0",
        confirmedBalance: "-100000",
        confirmedBalanceFormatted: "-Rp 100.000",
        pendingOut: "40000",
        pendingOutFormatted: "Rp 40.000",
        pendingIn: "0",
        pendingInFormatted: "Rp 0",
        projectedBalance: "-60000",
        projectedBalanceFormatted: "-Rp 60.000",
        availableDebtToSettle: "60000",
        availableDebtToSettleFormatted: "Rp 60.000",
        availableCreditToReceive: "0",
        availableCreditToReceiveFormatted: "Rp 0",
        hasActivity: true,
      },
    ];
    mockSettlementsData.inactiveBalancesWithActivity = [
      {
        ...mockSettlementsData.activeBalances[1]!,
        userId: USER_EX,
        fullName: "Dodi Mantan",
        status: "inactive",
        confirmedBalance: "0",
        confirmedBalanceFormatted: "Rp 0",
        pendingOut: "0",
        pendingOutFormatted: "Rp 0",
      },
    ];
    mockSettlementsData.recommendedTransfers = [
      {
        fromUserId: USER_B,
        fromName: "Budi Pratama",
        toUserId: USER_A,
        toName: "Anisa Putri",
        amount: "60000",
        amountFormatted: "Rp 60.000",
        maxSettleable: "60000",
        maxSettleableFormatted: "Rp 60.000",
        canCurrentUserRecord: true,
        payeePaymentInfo: "BCA 1234567890 a.n. Anisa",
      },
    ];
    mockSettlementsData.manualPairs = [
      {
        payerId: USER_B,
        payerName: "Budi Pratama",
        payeeId: USER_A,
        payeeName: "Anisa Putri",
        maxSettleable: "60000",
        maxSettleableFormatted: "Rp 60.000",
        callerRoleInPair: "payee",
        payeePaymentInfo: "BCA 1234567890 a.n. Anisa",
        hasOpposingPending: false,
      },
    ];
    mockSettlementsData.pendingQueue = [
      {
        id: ST_PEND,
        payerId: USER_B,
        payerName: "Budi Pratama",
        payeeId: USER_A,
        payeeName: "Anisa Putri",
        amount: "40000",
        amountFormatted: "Rp 40.000",
        paymentDate: "2027-01-01",
        paymentMethod: "Transfer Bank",
        notes: "DP pelunasan",
        createdAt: "2026-12-28T00:00:00Z",
        createdByName: "Budi Pratama",
        lastRemindedAt: null,
        escalatedAt: "2027-01-02T01:00:00Z",
        escalatedByName: "Budi Pratama",
        escalationNote: "Mohon dicek",
        isStale: true,
        isEscalated: true,
        canConfirm: true,
        canCancel: true,
        cancelRequiresReason: true,
        canRemind: false,
        remindAvailableNow: false,
        canEscalate: true,
        payeePaymentInfo: "BCA 1234567890 a.n. Anisa",
      },
    ];
    mockSettlementsData.historyItems = [
      {
        id: ST_DONE,
        entryType: "payment",
        status: "completed",
        lifecycleKind: "completed",
        payerId: USER_B,
        payerName: "Budi Pratama",
        payeeId: USER_A,
        payeeName: "Anisa Putri",
        amount: "20000",
        amountFormatted: "Rp 20.000",
        paymentDate: "2027-01-01",
        paymentMethod: "Tunai",
        notes: null,
        createdAt: "2027-01-01T00:00:00Z",
        createdByName: "Anisa Putri",
        confirmedAt: "2027-01-01T00:00:00Z",
        confirmedByName: "Anisa Putri",
        cancelledAt: null,
        cancelledByName: null,
        cancelReason: null,
        reversedAt: null,
        reversedByName: null,
        reversalReason: null,
        reversalOfId: null,
        canReverse: true,
      },
    ];
    mockSettlementsData.historyTotalCount = 1;

    const html = renderToStaticMarkup(
      await HouseholdSettlementsPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({}),
      })
    );
    expect(html).toContain("+Rp 100.000");
    expect(html).toContain("-Rp 100.000");
    expect(html).toContain("Mantan Anggota (Riwayat Buku Besar)");
    expect(html).toContain("Dodi Mantan");
    expect(html).toContain("Perlu Ditindaklanjuti");
    expect(html).toContain("Dieskalasi");
    expect(html).toContain("Konfirmasi Diterima");
    expect(html).toContain("Reversal");
    expect(html).toContain("BCA 1234567890 a.n. Anisa");
    expect(html).toContain("Catat &amp; Konfirmasi Lunas");
  });

  it("hides restricted payment_info and gates third-party member actions strictly", () => {
    const recHtml = renderToStaticMarkup(
      React.createElement(RecordSettlementPanel, {
        householdId: HH_A,
        householdTimezone: "Asia/Jakarta",
        todayInTz: "2027-01-02",
        initialIdempotencyKey: "99999999-9999-4999-8999-999999999999",
        manualPairs: [
          {
            payerId: USER_B,
            payerName: "Budi Pratama",
            payeeId: USER_A,
            payeeName: "Anisa Putri",
            maxSettleable: "50000",
            maxSettleableFormatted: "Rp 50.000",
            callerRoleInPair: "payer",
            payeePaymentInfo: null, // hidden by privacy
            hasOpposingPending: false,
          },
        ],
      })
    );
    expect(recHtml).toContain("dibatasi pengaturan privasi penerima");
    expect(recHtml).not.toContain("Salin");
    expect(recHtml).toContain("Menunggu Konfirmasi");

    const thirdPartyQueueHtml = renderToStaticMarkup(
      React.createElement(PendingSettlementsQueue, {
        householdId: HH_A,
        items: [
          {
            id: ST_PEND,
            payerId: USER_B,
            payerName: "Budi Pratama",
            payeeId: USER_A,
            payeeName: "Anisa Putri",
            amount: "40000",
            amountFormatted: "Rp 40.000",
            paymentDate: "2027-01-02",
            paymentMethod: null,
            notes: null,
            createdAt: "2027-01-02T00:00:00Z",
            createdByName: "Budi Pratama",
            lastRemindedAt: null,
            escalatedAt: null,
            escalatedByName: null,
            escalationNote: null,
            isStale: false,
            isEscalated: false,
            canConfirm: false,
            canCancel: false,
            cancelRequiresReason: true,
            canRemind: false,
            remindAvailableNow: false,
            canEscalate: false,
            payeePaymentInfo: null,
          },
        ],
      })
    );
    expect(thirdPartyQueueHtml).not.toContain("Konfirmasi Diterima");
    expect(thirdPartyQueueHtml).not.toContain("Batalkan");
    expect(thirdPartyQueueHtml).not.toContain("Ingatkan");
    expect(thirdPartyQueueHtml).not.toContain("Eskalasi Admin");

    const thirdPartyTransferHtml = renderToStaticMarkup(
      React.createElement(DebtSimplificationCard, {
        transfers: [
          {
            fromUserId: USER_B,
            fromName: "Budi Pratama",
            toUserId: USER_C,
            toName: "Citra Dewi",
            amount: "50000",
            amountFormatted: "Rp 50.000",
            maxSettleable: "50000",
            maxSettleableFormatted: "Rp 50.000",
            canCurrentUserRecord: false,
            payeePaymentInfo: null,
          },
        ],
      })
    );
    expect(thirdPartyTransferHtml).toContain("Khusus pihak terkait");
    expect(thirdPartyTransferHtml).not.toContain("Catat Pembayaran");
  });

  it("renders loading skeleton, sanitized error boundary, and sanitizes /settlements subpath", () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(HouseholdSettlementsLoading)
    );
    expect(loadingHtml).toContain('aria-busy="true"');

    const errorHtml = renderToStaticMarkup(
      React.createElement(HouseholdSettlementsError, {
        error: new Error("sensitive sql stack"),
        reset: () => {},
      })
    );
    expect(errorHtml).toContain('href="/onboarding?mode=switch"');
    expect(errorHtml).not.toContain("sensitive sql stack");

    expect(sanitizeHouseholdSubpath("/settlements")).toBe("/settlements");
    expect(sanitizeHouseholdSubpath(`/h/${HH_A}/settlements`)).toBe("/settlements");
    expect(sanitizeHouseholdSubpath("//evil.com/settlements")).toBe("");
    expect(
      buildHouseholdSwitchTargetPath(HH_B, `/h/${HH_A}/settlements?status=pending`)
    ).toBe(`/h/${HH_B}/settlements`);
  });
});
