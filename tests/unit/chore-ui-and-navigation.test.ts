import React, { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildHouseholdSwitchTargetPath,
  sanitizeHouseholdSubpath,
} from "@/features/households/constants";
import type { HouseholdChoresPageData } from "@/features/chores/queries";

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "00000000-0000-4000-8000-000000000001";
const USER_B = "00000000-0000-4000-8000-000000000002";
const USER_C = "00000000-0000-4000-8000-000000000003";
const CHORE_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ASSIGN_1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ASSIGN_2 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

let mockChoresData: HouseholdChoresPageData;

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
  usePathname: () => `/h/${HH_A}/chores`,
}));

vi.mock("@/features/chores/queries", () => ({
  getHouseholdChoresPageData: vi.fn(async () => mockChoresData),
}));

import HouseholdChoresError from "@/app/(dashboard)/h/[householdId]/chores/error";
import HouseholdChoresLoading from "@/app/(dashboard)/h/[householdId]/chores/loading";
import HouseholdChoresPage from "@/app/(dashboard)/h/[householdId]/chores/page";
import {
  ChoresFeedbackBannerSlot,
  ChoresFeedbackProvider,
} from "@/features/chores/components/chores-feedback-context";
import { HouseholdNavLinks } from "@/features/households/components/household-nav-links";

function makeBaseData(
  role: "admin" | "member",
  userId: string
): HouseholdChoresPageData {
  return {
    context: {
      userId,
      userFullName:
        userId === USER_A
          ? "Anisa Putri"
          : userId === USER_B
            ? "Budi Pratama"
            : "Cici Lestari",
      userEmail: "user@example.com",
      household: {
        id: HH_A,
        name: "Kos Melati",
        description: null,
        address: null,
        timezone: "Asia/Jakarta",
        createdAt: "2026-12-01T00:00:00Z",
      },
      membership: {
        role,
        status: "active",
        joinedAt: "2026-12-01T00:00:00Z",
      },
    },
    todayInTz: "2027-01-02",
    query: {
      tab: "upcoming",
      filter: "all",
      member: "",
      month: "",
      page: 1,
      hasActiveUpcomingFilters: false,
      hasActiveHistoryFilters: false,
    },
    allMembers: [
      { userId: USER_A, fullName: "Anisa Putri", status: "active" },
      { userId: USER_B, fullName: "Budi Pratama", status: "active" },
      { userId: USER_C, fullName: "Cici Lestari", status: "active" },
    ],
    activeMembers: [
      { userId: USER_A, fullName: "Anisa Putri", status: "active" },
      { userId: USER_B, fullName: "Budi Pratama", status: "active" },
      { userId: USER_C, fullName: "Cici Lestari", status: "active" },
    ],
    templates: [
      {
        id: CHORE_1,
        title: "Buang Sampah Dapur",
        description: "Kumpulkan sampah ke tong depan.",
        frequency: "weekly",
        isActive: true,
        createdAt: "2026-12-10T00:00:00Z",
        updatedAt: "2026-12-10T00:00:00Z",
        totalAssignmentCount: 2,
        pendingAssignmentCount: 1,
        pendingAssignments: [
          {
            assignmentId: ASSIGN_1,
            assignedTo: USER_B,
            assignedToName: "Budi Pratama",
            scheduledDate: "2026-12-30",
            dueAt: "2026-12-30T14:00:00.000Z",
          },
        ],
      },
    ],
    activeTemplates: [
      {
        id: CHORE_1,
        title: "Buang Sampah Dapur",
        description: "Kumpulkan sampah ke tong depan.",
        frequency: "weekly",
        isActive: true,
        createdAt: "2026-12-10T00:00:00Z",
        updatedAt: "2026-12-10T00:00:00Z",
        totalAssignmentCount: 2,
        pendingAssignmentCount: 1,
        pendingAssignments: [
          {
            assignmentId: ASSIGN_1,
            assignedTo: USER_B,
            assignedToName: "Budi Pratama",
            scheduledDate: "2026-12-30",
            dueAt: "2026-12-30T14:00:00.000Z",
          },
        ],
      },
    ],
    summary: {
      pendingCount: 1,
      overdueCount: 1,
      myPendingCount: 1,
      activeTemplateCount: 1,
      completedCount: 1,
    },
    upcomingItems: [
      {
        id: ASSIGN_1,
        choreId: CHORE_1,
        choreTitle: "Buang Sampah Dapur",
        choreFrequency: "weekly",
        choreIsActive: true,
        assignedTo: USER_B,
        assignedToName: "Budi Pratama",
        assignedToStatus: "active",
        scheduledDate: "2026-12-30",
        dueAt: "2026-12-30T14:00:00.000Z",
        notes: "Jangan lupa kantong baru",
        urgency: "overdue",
        isOverdue: true,
        isDueSoon: false,
        canComplete: true,
        canDelete: true,
      },
    ],
    upcomingTotalCount: 1,
    upcomingTotalPages: 1,
    historyItems: [],
    historyTotalCount: 0,
    historyTotalPages: 1,
  };
}

beforeEach(() => {
  mockChoresData = makeBaseData("admin", USER_A);
});

describe("Phase 3D — Chores UI tabs, RBAC gating, loading/error & 5-slot mobile nav", () => {
  it("renders upcoming tab with overdue badge, admin controls, and strict assignee vs 3rd-party gating", async () => {
    const adminHtml = renderToStaticMarkup(
      await HouseholdChoresPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({ tab: "upcoming" }),
      })
    );
    expect(adminHtml).toContain("Buang Sampah Dapur");
    expect(adminHtml).toContain("Terlambat");
    expect(adminHtml).toContain("Mingguan");
    expect(adminHtml).toContain("Tandai Selesai");
    expect(adminHtml).toContain("Hapus Jadwal");
    expect(adminHtml).toContain("Jadwalkan Piket");
    expect(adminHtml).toContain("Tambah Tugas Master");

    // Assignee member (Budi) sees Tandai Selesai, NOT Hapus Jadwal / Admin actions
    mockChoresData = makeBaseData("member", USER_B);
    mockChoresData.upcomingItems[0]!.canComplete = true;
    mockChoresData.upcomingItems[0]!.canDelete = false;
    const assigneeHtml = renderToStaticMarkup(
      await HouseholdChoresPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({ tab: "upcoming" }),
      })
    );
    expect(assigneeHtml).toContain("Tandai Selesai");
    expect(assigneeHtml).not.toContain("Hapus Jadwal");
    expect(assigneeHtml).not.toContain("Tambah Tugas Master");

    // 3rd-party member (Cici) sees neither Tandai Selesai nor Hapus Jadwal
    mockChoresData = makeBaseData("member", USER_C);
    mockChoresData.upcomingItems[0]!.canComplete = false;
    mockChoresData.upcomingItems[0]!.canDelete = false;
    const thirdPartyHtml = renderToStaticMarkup(
      await HouseholdChoresPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({ tab: "upcoming" }),
      })
    );
    expect(thirdPartyHtml).not.toContain("Tandai Selesai");
    expect(thirdPartyHtml).not.toContain("Hapus Jadwal");
    expect(thirdPartyHtml).toContain("Dikerjakan Budi Pratama");
  });

  it("renders history tab and templates tab (Admin editable vs Member read-only) plus empty states", async () => {
    mockChoresData.query.tab = "history";
    mockChoresData.historyItems = [
      {
        id: ASSIGN_2,
        choreId: CHORE_1,
        choreTitle: "Buang Sampah Dapur",
        choreFrequency: "weekly",
        assignedTo: USER_B,
        assignedToName: "Budi Pratama",
        completedBy: USER_B,
        completedByName: "Budi Pratama",
        scheduledDate: "2026-12-23",
        dueAt: "2026-12-23T14:00:00.000Z",
        completedAt: "2026-12-23T12:00:00.000Z",
        notes: "Sudah beres semua",
      },
    ];
    mockChoresData.historyTotalCount = 1;

    const historyHtml = renderToStaticMarkup(
      await HouseholdChoresPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({ tab: "history" }),
      })
    );
    expect(historyHtml).toContain("Riwayat Tugas Selesai (1)");
    expect(historyHtml).toContain("Selesai");
    expect(historyHtml).toContain("Sudah beres semua");
    expect(historyHtml).toContain("Diselesaikan oleh:");

    // Templates tab: Admin mode
    mockChoresData.query.tab = "templates";
    const adminTemplatesHtml = renderToStaticMarkup(
      await HouseholdChoresPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({ tab: "templates" }),
      })
    );
    expect(adminTemplatesHtml).toContain("Edit Tugas");
    expect(adminTemplatesHtml).toContain("Hapus Tugas");
    expect(adminTemplatesHtml).toContain("Jadwalkan Piket");
    expect(adminTemplatesHtml).toContain("Tambah Tugas Master");
    expect(adminTemplatesHtml).toContain("Ditugaskan ke:");
    expect(adminTemplatesHtml).toContain("Budi Pratama");

    // Templates tab without pending assignments
    mockChoresData.templates[0]!.pendingAssignments = [];
    mockChoresData.templates[0]!.pendingAssignmentCount = 0;
    const unassignedTemplatesHtml = renderToStaticMarkup(
      await HouseholdChoresPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({ tab: "templates" }),
      })
    );
    expect(unassignedTemplatesHtml).toContain("Belum ada anggota dijadwalkan");

    // Templates tab: Member read-only mode
    mockChoresData.context.membership.role = "member";
    const memberTemplatesHtml = renderToStaticMarkup(
      await HouseholdChoresPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({ tab: "templates" }),
      })
    );
    expect(memberTemplatesHtml).toContain("Hanya Baca");
    expect(memberTemplatesHtml).not.toContain("Edit Tugas");
    expect(memberTemplatesHtml).not.toContain("Hapus Tugas");

    // Empty state on upcoming
    mockChoresData.query.tab = "upcoming";
    mockChoresData.upcomingItems = [];
    mockChoresData.upcomingTotalCount = 0;
    const emptyHtml = renderToStaticMarkup(
      await HouseholdChoresPage({
        params: Promise.resolve({ householdId: HH_A }),
        searchParams: Promise.resolve({ tab: "upcoming" }),
      })
    );
    expect(emptyHtml).toContain("Belum ada jadwal piket mendatang");
  });

  it("renders loading skeleton, sanitized error boundary, sanitizes /chores subpath, and keeps 5-slot mobile nav", () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(HouseholdChoresLoading)
    );
    expect(loadingHtml).toContain('aria-busy="true"');

    const errorHtml = renderToStaticMarkup(
      React.createElement(HouseholdChoresError, {
        error: new Error("sensitive chores sql"),
        reset: () => {},
      })
    );
    expect(errorHtml).toContain('href="/onboarding?mode=switch"');
    expect(errorHtml).not.toContain("sensitive chores sql");

    expect(sanitizeHouseholdSubpath("/chores")).toBe("/chores");
    expect(sanitizeHouseholdSubpath(`/h/${HH_A}/chores?tab=history`)).toBe(
      "/chores"
    );
    expect(sanitizeHouseholdSubpath("//evil.com/chores")).toBe("");
    expect(
      buildHouseholdSwitchTargetPath(HH_B, `/h/${HH_A}/chores?tab=templates`)
    ).toBe(`/h/${HH_B}/chores`);

    const bottomNavHtml = renderToStaticMarkup(
      React.createElement(HouseholdNavLinks, {
        householdId: HH_A,
        variant: "bottom",
      })
    );
    expect(bottomNavHtml).toContain("grid-cols-5");
    expect(bottomNavHtml).toContain("Piket");
    expect((bottomNavHtml.match(/<a /g) ?? []).length).toBe(5);

    const feedbackSlotHtml = renderToStaticMarkup(
      React.createElement(
        ChoresFeedbackProvider as React.ComponentType<{
          householdId: string;
          activeTab: "upcoming" | "history" | "templates";
          children?: ReactNode;
        }>,
        { householdId: HH_A, activeTab: "upcoming" },
        React.createElement(ChoresFeedbackBannerSlot)
      )
    );
    expect(feedbackSlotHtml).toBe("");
  });
});
