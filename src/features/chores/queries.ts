import {
  getTodayDateInTimezone,
  type ChoreFrequency,
  type ChoreStatus,
  type MemberStatus,
} from "@/domain";
import {
  getVerifiedHouseholdContext,
  type VerifiedHouseholdContext,
} from "@/features/households/queries";
import { rpcGetHouseholdMemberDirectory } from "@/lib/supabase/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  CHORE_HISTORY_PAGE_SIZE,
  CHORE_TEMPLATES_LIMIT,
  CHORE_UPCOMING_PAGE_SIZE,
} from "./constants";
import { ChoreLoadError, mapChoreDbError } from "./errors";
import {
  classifyChoreAssignmentUrgency,
  getMonthUtcRangeInTimezone,
  parseChoresPageQueryParams,
  type ChoreUrgencyKind,
  type ParsedChoresQueryParams,
} from "./schemas";

export interface ChoreMemberOption {
  userId: string;
  fullName: string;
  status: MemberStatus;
}

export interface ChoreTemplatePendingAssignee {
  assignmentId: string;
  assignedTo: string;
  assignedToName: string;
  scheduledDate: string;
  dueAt: string;
}

export interface ChoreTemplateView {
  id: string;
  title: string;
  description: string | null;
  frequency: ChoreFrequency;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  totalAssignmentCount: number;
  pendingAssignmentCount: number;
  pendingAssignments: ChoreTemplatePendingAssignee[];
}

export interface UpcomingChoreAssignmentView {
  id: string;
  choreId: string;
  choreTitle: string;
  choreFrequency: ChoreFrequency;
  choreIsActive: boolean;
  assignedTo: string;
  assignedToName: string;
  assignedToStatus: MemberStatus;
  scheduledDate: string;
  dueAt: string;
  notes: string | null;
  urgency: ChoreUrgencyKind;
  isOverdue: boolean;
  isDueSoon: boolean;
  canComplete: boolean;
  canDelete: boolean;
}

export interface CompletedChoreAssignmentView {
  id: string;
  choreId: string;
  choreTitle: string;
  choreFrequency: ChoreFrequency;
  assignedTo: string;
  assignedToName: string;
  completedBy: string | null;
  completedByName: string;
  scheduledDate: string;
  dueAt: string;
  completedAt: string | null;
  notes: string | null;
}

export interface HouseholdChoresPageData {
  context: VerifiedHouseholdContext;
  todayInTz: string;
  query: ParsedChoresQueryParams;
  allMembers: ChoreMemberOption[];
  activeMembers: ChoreMemberOption[];
  templates: ChoreTemplateView[];
  activeTemplates: ChoreTemplateView[];
  summary: {
    pendingCount: number;
    overdueCount: number;
    myPendingCount: number;
    activeTemplateCount: number;
    completedCount: number;
  };
  upcomingItems: UpcomingChoreAssignmentView[];
  upcomingTotalCount: number;
  upcomingTotalPages: number;
  historyItems: CompletedChoreAssignmentView[];
  historyTotalCount: number;
  historyTotalPages: number;
}

export async function getHouseholdChoresPageData(
  rawHouseholdId: string,
  rawSearchParams: Record<string, string | string[] | undefined>
): Promise<HouseholdChoresPageData> {
  const context = await getVerifiedHouseholdContext(rawHouseholdId);
  const query = parseChoresPageQueryParams(rawSearchParams);
  const supabase = await createServerSupabaseClient();
  const householdId = context.household.id;
  const now = new Date();
  const nowIso = now.toISOString();
  const todayInTz = getTodayDateInTimezone(context.household.timezone, now);
  const isAdmin = context.membership.role === "admin";

  const [
    directoryRes,
    templatesRes,
    allAssignmentsMetaRes,
    completedCountRes,
  ] = await Promise.all([
    rpcGetHouseholdMemberDirectory(supabase, householdId),
    supabase
      .from("chores")
      .select(
        "id, title, description, frequency, is_active, created_at, updated_at"
      )
      .eq("household_id", householdId)
      .order("is_active", { ascending: false })
      .order("title", { ascending: true })
      .limit(CHORE_TEMPLATES_LIMIT),
    supabase
      .from("chore_assignments")
      .select("id, chore_id, assigned_to, scheduled_date, status, due_at")
      .eq("household_id", householdId)
      .order("due_at", { ascending: true }),
    supabase
      .from("chore_assignments")
      .select("id", { count: "exact", head: true })
      .eq("household_id", householdId)
      .eq("status", "completed"),
  ]);

  if (
    directoryRes.error ||
    templatesRes.error ||
    allAssignmentsMetaRes.error ||
    completedCountRes.error
  ) {
    const firstError =
      directoryRes.error ??
      templatesRes.error ??
      allAssignmentsMetaRes.error ??
      completedCountRes.error;
    throw new ChoreLoadError(mapChoreDbError(firstError, "load").message);
  }

  const allMembers: ChoreMemberOption[] = (directoryRes.data ?? []).map((m) => ({
    userId: m.userId,
    fullName: m.fullName,
    status: m.status,
  }));
  const activeMembers = allMembers.filter((m) => m.status === "active");
  const memberMap = new Map(allMembers.map((m) => [m.userId, m]));

  const totalByChore = new Map<string, number>();
  const pendingByChore = new Map<string, number>();
  const pendingListByChore = new Map<string, ChoreTemplatePendingAssignee[]>();
  let pendingCount = 0;
  let overdueCount = 0;
  let myPendingCount = 0;

  for (const row of allAssignmentsMetaRes.data ?? []) {
    totalByChore.set(row.chore_id, (totalByChore.get(row.chore_id) ?? 0) + 1);
    if (row.status === "pending") {
      pendingCount += 1;
      pendingByChore.set(
        row.chore_id,
        (pendingByChore.get(row.chore_id) ?? 0) + 1
      );
      const assigneeList = pendingListByChore.get(row.chore_id) ?? [];
      assigneeList.push({
        assignmentId: row.id,
        assignedTo: row.assigned_to,
        assignedToName: memberMap.get(row.assigned_to)?.fullName ?? "Penghuni",
        scheduledDate: row.scheduled_date,
        dueAt: row.due_at,
      });
      pendingListByChore.set(row.chore_id, assigneeList);
      if (row.assigned_to === context.userId) {
        myPendingCount += 1;
      }
      if (Date.parse(row.due_at) < now.getTime()) {
        overdueCount += 1;
      }
    }
  }

  const templates: ChoreTemplateView[] = (templatesRes.data ?? []).map((c) => ({
    id: c.id,
    title: c.title,
    description: c.description,
    frequency: c.frequency,
    isActive: c.is_active,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    totalAssignmentCount: totalByChore.get(c.id) ?? 0,
    pendingAssignmentCount: pendingByChore.get(c.id) ?? 0,
    pendingAssignments: pendingListByChore.get(c.id) ?? [],
  }));
  const activeTemplates = templates.filter((t) => t.isActive);
  const templateMap = new Map(templates.map((t) => [t.id, t]));

  let upcomingItems: UpcomingChoreAssignmentView[] = [];
  let upcomingTotalCount = 0;
  let upcomingTotalPages = 1;

  let historyItems: CompletedChoreAssignmentView[] = [];
  let historyTotalCount = 0;
  let historyTotalPages = 1;

  if (query.tab === "upcoming") {
    const from = (query.page - 1) * CHORE_UPCOMING_PAGE_SIZE;
    const to = from + CHORE_UPCOMING_PAGE_SIZE - 1;

    let upQuery = supabase
      .from("chore_assignments")
      .select(
        "id, chore_id, assigned_to, scheduled_date, due_at, status, notes",
        { count: "exact" }
      )
      .eq("household_id", householdId)
      .eq("status", "pending");

    if (query.filter === "mine") {
      upQuery = upQuery.eq("assigned_to", context.userId);
    } else if (query.filter === "overdue") {
      upQuery = upQuery.lt("due_at", nowIso);
    }

    if (query.member) {
      upQuery = upQuery.eq("assigned_to", query.member);
    }

    const upRes = await upQuery
      .order("due_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);

    if (upRes.error) {
      throw new ChoreLoadError(mapChoreDbError(upRes.error, "load").message);
    }

    upcomingTotalCount = upRes.count ?? 0;
    upcomingTotalPages = Math.max(
      1,
      Math.ceil(upcomingTotalCount / CHORE_UPCOMING_PAGE_SIZE)
    );

    upcomingItems = (upRes.data ?? []).map((row) => {
      const template = templateMap.get(row.chore_id);
      const assignee = memberMap.get(row.assigned_to);
      const urgency = classifyChoreAssignmentUrgency({
        status: row.status as ChoreStatus,
        dueAtIso: row.due_at,
        now,
      });
      return {
        id: row.id,
        choreId: row.chore_id,
        choreTitle: template?.title ?? "Tugas Dihapus",
        choreFrequency: template?.frequency ?? "once",
        choreIsActive: template?.isActive ?? false,
        assignedTo: row.assigned_to,
        assignedToName: assignee?.fullName ?? "Penghuni",
        assignedToStatus: assignee?.status ?? "inactive",
        scheduledDate: row.scheduled_date,
        dueAt: row.due_at,
        notes: row.notes,
        urgency: urgency.kind,
        isOverdue: urgency.isOverdue,
        isDueSoon: urgency.isDueSoon,
        canComplete: isAdmin || row.assigned_to === context.userId,
        canDelete: isAdmin,
      };
    });
  } else if (query.tab === "history") {
    const from = (query.page - 1) * CHORE_HISTORY_PAGE_SIZE;
    const to = from + CHORE_HISTORY_PAGE_SIZE - 1;

    let histQuery = supabase
      .from("chore_assignments")
      .select(
        "id, chore_id, assigned_to, scheduled_date, due_at, status, completed_at, completed_by, notes",
        { count: "exact" }
      )
      .eq("household_id", householdId)
      .eq("status", "completed");

    if (query.member) {
      histQuery = histQuery.eq("assigned_to", query.member);
    }

    if (query.month) {
      const { startIso, endExclusiveIso } = getMonthUtcRangeInTimezone(
        query.month,
        context.household.timezone
      );
      histQuery = histQuery
        .gte("completed_at", startIso)
        .lt("completed_at", endExclusiveIso);
    }

    const histRes = await histQuery
      .order("completed_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (histRes.error) {
      throw new ChoreLoadError(mapChoreDbError(histRes.error, "load").message);
    }

    historyTotalCount = histRes.count ?? 0;
    historyTotalPages = Math.max(
      1,
      Math.ceil(historyTotalCount / CHORE_HISTORY_PAGE_SIZE)
    );

    historyItems = (histRes.data ?? []).map((row) => {
      const template = templateMap.get(row.chore_id);
      const assignee = memberMap.get(row.assigned_to);
      const completer = row.completed_by
        ? memberMap.get(row.completed_by)
        : undefined;
      return {
        id: row.id,
        choreId: row.chore_id,
        choreTitle: template?.title ?? "Tugas Dihapus",
        choreFrequency: template?.frequency ?? "once",
        assignedTo: row.assigned_to,
        assignedToName: assignee?.fullName ?? "Penghuni",
        completedBy: row.completed_by,
        completedByName: completer?.fullName ?? "Penghuni",
        scheduledDate: row.scheduled_date,
        dueAt: row.due_at,
        completedAt: row.completed_at,
        notes: row.notes,
      };
    });
  }

  return {
    context,
    todayInTz,
    query,
    allMembers,
    activeMembers,
    templates,
    activeTemplates,
    summary: {
      pendingCount,
      overdueCount,
      myPendingCount,
      activeTemplateCount: activeTemplates.length,
      completedCount: completedCountRes.count ?? 0,
    },
    upcomingItems,
    upcomingTotalCount,
    upcomingTotalPages,
    historyItems,
    historyTotalCount,
    historyTotalPages,
  };
}
