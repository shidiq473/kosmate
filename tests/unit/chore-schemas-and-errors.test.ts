import { describe, expect, it } from "vitest";
import {
  INITIAL_CHORE_ASSIGNMENT_STATE,
  INITIAL_CHORE_TEMPLATE_STATE,
  mapChoreDbError,
  resolveScopedChoreAssignmentState,
  resolveScopedChoreTemplateState,
} from "@/features/chores/errors";
import {
  buildChoreDueAtIsoInTimezone,
  classifyChoreAssignmentUrgency,
  completeChoreAssignmentSchema,
  createChoreTemplateSchema,
  extractChoreFieldErrors,
  getMonthUtcRangeInTimezone,
  parseChoresPageQueryParams,
  scheduleChoreAssignmentSchema,
  updateChoreTemplateSchema,
} from "@/features/chores/schemas";

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const CHORE_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ASSIGN_1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_A = "00000000-0000-4000-8000-000000000001";

describe("Phase 3D — Chore schemas, timezone helpers & error mapping", () => {
  it("validates create, update, schedule, and complete chore schemas accurately", () => {
    const okCreate = createChoreTemplateSchema.safeParse({
      householdId: HH_A,
      title: "  Buang sampah dapur  ",
      description: "   ",
      frequency: "weekly",
    });
    expect(okCreate.success).toBe(true);
    if (okCreate.success) {
      expect(okCreate.data.title).toBe("Buang sampah dapur");
      expect(okCreate.data.description).toBeNull();
    }

    const badCreate = createChoreTemplateSchema.safeParse({
      householdId: HH_A,
      title: "A",
      description: "x".repeat(501),
      frequency: "yearly",
    });
    expect(badCreate.success).toBe(false);
    if (!badCreate.success) {
      const fe = extractChoreFieldErrors(badCreate.error.issues);
      expect(fe.title).toBeTruthy();
      expect(fe.description).toBeTruthy();
      expect(fe.frequency).toBeTruthy();
    }

    expect(
      updateChoreTemplateSchema.safeParse({
        householdId: HH_A,
        choreId: CHORE_1,
        title: "Sapu ruang tamu",
        description: "Setiap Jumat",
        frequency: "weekly",
        isActive: false,
      }).success
    ).toBe(true);

    const okSched = scheduleChoreAssignmentSchema.safeParse({
      householdId: HH_A,
      choreId: CHORE_1,
      assignedTo: USER_A,
      scheduledDate: "2027-01-05",
      dueTime: "21:30",
      notes: "",
    });
    expect(okSched.success).toBe(true);
    if (okSched.success) expect(okSched.data.notes).toBeNull();

    const badSched = scheduleChoreAssignmentSchema.safeParse({
      householdId: HH_A,
      choreId: "not-uuid",
      assignedTo: "not-uuid",
      scheduledDate: "2027-02-29", // 2027 not leap year
      dueTime: "25:99",
      notes: "n".repeat(501),
    });
    expect(badSched.success).toBe(false);
    if (!badSched.success) {
      const fe = extractChoreFieldErrors(badSched.error.issues);
      expect(fe.choreId).toBeTruthy();
      expect(fe.assignedTo).toBeTruthy();
      expect(fe.scheduledDate).toBeTruthy();
      expect(fe.dueTime).toBeTruthy();
      expect(fe.notes).toBeTruthy();
    }

    expect(
      completeChoreAssignmentSchema.safeParse({
        householdId: HH_A,
        assignmentId: ASSIGN_1,
        notes: "Selesai tepat waktu",
      }).success
    ).toBe(true);
  });

  it("converts scheduled_date + dueTime to UTC ISO accurately across WIB, WITA, and WIT", () => {
    // 2027-01-05 21:00 Asia/Jakarta (UTC+7) -> 2027-01-05T14:00:00.000Z
    expect(
      buildChoreDueAtIsoInTimezone("2027-01-05", "21:00", "Asia/Jakarta")
    ).toBe("2027-01-05T14:00:00.000Z");

    // 2027-01-05 21:00 Asia/Makassar (UTC+8) -> 2027-01-05T13:00:00.000Z
    expect(
      buildChoreDueAtIsoInTimezone("2027-01-05", "21:00", "Asia/Makassar")
    ).toBe("2027-01-05T13:00:00.000Z");

    // 2027-01-05 21:00 Asia/Jayapura (UTC+9) -> 2027-01-05T12:00:00.000Z
    expect(
      buildChoreDueAtIsoInTimezone("2027-01-05", "21:00", "Asia/Jayapura")
    ).toBe("2027-01-05T12:00:00.000Z");

    // February 2027 month range in Asia/Jakarta (non-leap year, 28 days)
    expect(getMonthUtcRangeInTimezone("2027-02", "Asia/Jakarta")).toEqual({
      startIso: "2027-01-31T17:00:00.000Z",
      endExclusiveIso: "2027-02-28T17:00:00.000Z",
    });

    // February 2028 month range in Asia/Jakarta (leap year, 29 days)
    expect(getMonthUtcRangeInTimezone("2028-02", "Asia/Jakarta")).toEqual({
      startIso: "2028-01-31T17:00:00.000Z",
      endExclusiveIso: "2028-02-29T17:00:00.000Z",
    });
  });

  it("classifies urgency accurately and sanitizes query params", () => {
    const now = new Date("2027-01-05T12:00:00.000Z");

    expect(
      classifyChoreAssignmentUrgency({
        status: "completed",
        dueAtIso: "2027-01-01T12:00:00.000Z",
        now,
      })
    ).toEqual({ kind: "completed", isOverdue: false, isDueSoon: false });

    expect(
      classifyChoreAssignmentUrgency({
        status: "pending",
        dueAtIso: "2027-01-05T11:59:59.000Z",
        now,
      })
    ).toEqual({ kind: "overdue", isOverdue: true, isDueSoon: false });

    expect(
      classifyChoreAssignmentUrgency({
        status: "pending",
        dueAtIso: "2027-01-06T12:00:00.000Z",
        now,
      })
    ).toEqual({ kind: "due_soon", isOverdue: false, isDueSoon: true });

    expect(
      classifyChoreAssignmentUrgency({
        status: "pending",
        dueAtIso: "2027-01-08T12:00:00.000Z",
        now,
      })
    ).toEqual({ kind: "upcoming", isOverdue: false, isDueSoon: false });

    expect(
      parseChoresPageQueryParams({
        tab: "invalid",
        filter: "overdue",
        member: "bad-uuid",
        month: "2027-13",
        page: "0",
      })
    ).toEqual({
      tab: "upcoming",
      filter: "overdue",
      member: "",
      month: "",
      page: 1,
      hasActiveUpcomingFilters: true,
      hasActiveHistoryFilters: false,
    });
  });

  it("maps DB errors safely in Bahasa Indonesia and scopes action states", () => {
    expect(
      mapChoreDbError(
        {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "chore_assignments_unique_cycle"',
        },
        "schedule_assignment"
      )
    ).toMatchObject({
      errorCode: "DUPLICATE_CHORE_CYCLE",
      fieldErrors: { scheduledDate: expect.any(String) },
    });

    expect(
      mapChoreDbError(
        { code: "P0001", message: "FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN" },
        "complete_assignment"
      ).message
    ).toContain("anggota yang ditugaskan atau Admin");

    expect(
      mapChoreDbError(
        { code: "42501", message: "permission denied for table chore_assignments" },
        "complete_assignment"
      ).message
    ).toContain("alur resmi");

    const unknown = mapChoreDbError(
      { code: "XX000", message: "secret relation public.chore_assignments crash" },
      "load"
    );
    expect(unknown.errorCode).toBe("INTERNAL_ERROR");
    expect(unknown.message).not.toContain("public.chore_assignments");
    expect(unknown.message).not.toContain("XX000");

    const tplState = {
      status: "error" as const,
      householdId: HH_A,
      choreId: CHORE_1,
      operation: "update_template" as const,
      errorCode: "INTERNAL_ERROR",
      message: "Err",
      fieldErrors: {},
    };
    expect(resolveScopedChoreTemplateState(tplState, HH_B, CHORE_1)).toEqual(
      INITIAL_CHORE_TEMPLATE_STATE
    );

    const assignState = {
      status: "success" as const,
      householdId: HH_A,
      assignmentId: ASSIGN_1,
      nextAssignmentId: "next-1",
      operation: "complete_assignment" as const,
      errorCode: null,
      message: "Ok",
      fieldErrors: {},
    };
    expect(
      resolveScopedChoreAssignmentState(assignState, HH_B, ASSIGN_1)
    ).toEqual(INITIAL_CHORE_ASSIGNMENT_STATE);
  });
});
