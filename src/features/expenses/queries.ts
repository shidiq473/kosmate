import {
  type ExpenseCategory,
  type ExpenseStatus,
  type HouseholdRole,
  type MemberStatus,
  type MoneyString,
  type SplitMethod,
  formatBpsToPercent,
  formatRupiah,
  getTodayDateInTimezone,
} from "@/domain";
import {
  getVerifiedHouseholdContext,
  type VerifiedHouseholdContext,
} from "@/features/households/queries";
import {
  type KosMateSupabaseClient,
  dbIntToBigInt,
  dbIntToMoneyString,
} from "@/lib/supabase/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  EXPENSE_LIST_PAGE_SIZE,
  EXPENSE_VERSION_HISTORY_LIMIT,
} from "./constants";
import { ExpenseLoadError, mapExpenseDbError } from "./errors";
import {
  expenseIdParamSchema,
  parseExpenseListFilters,
  type ParsedExpenseListFilters,
} from "./schemas";

export interface ExpenseMemberOption {
  userId: string;
  fullName: string;
  role: HouseholdRole;
  status: MemberStatus;
}

export interface ExpenseListItemView {
  id: string;
  title: string;
  category: ExpenseCategory;
  amount: MoneyString;
  amountFormatted: string;
  paidBy: string;
  paidByName: string;
  splitMethod: SplitMethod;
  expenseDate: string;
  status: ExpenseStatus;
  version: number;
  participantCount: number;
  participantSummary: string;
}

export interface ExpensesListPageData {
  context: VerifiedHouseholdContext;
  filters: ParsedExpenseListFilters;
  items: ExpenseListItemView[];
  totalCount: number;
  totalPages: number;
  hasAnyExpenses: boolean;
  members: ExpenseMemberOption[];
}

export interface ExpenseFormPageData {
  context: VerifiedHouseholdContext;
  activeMembers: ExpenseMemberOption[];
  defaultExpenseDate: string;
  todayInTz: string;
}

export interface ExpenseDetailShareView {
  userId: string;
  fullName: string;
  memberStatus: MemberStatus;
  shareAmount: MoneyString;
  shareAmountFormatted: string;
  percentageBps: string | null;
  percentageLabel: string | null;
}

export interface ExpenseVersionHistoryItem {
  id: string;
  version: number;
  status: ExpenseStatus;
  amount: MoneyString;
  amountFormatted: string;
  title: string;
  expenseDate: string;
  createdAt: string;
  createdByName: string;
  voidReason: string | null;
  isCurrent: boolean;
}

export interface ExpenseDetailData {
  id: string;
  householdId: string;
  rootExpenseId: string;
  amendsExpenseId: string | null;
  supersededById: string | null;
  title: string;
  category: ExpenseCategory;
  amount: MoneyString;
  amountFormatted: string;
  paidBy: string;
  paidByName: string;
  splitMethod: SplitMethod;
  expenseDate: string;
  notes: string | null;
  status: ExpenseStatus;
  version: number;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  voidedAt: string | null;
  voidedByName: string | null;
  voidReason: string | null;
  shares: ExpenseDetailShareView[];
  versionHistory: ExpenseVersionHistoryItem[];
  latestActiveVersionId: string | null;
}

export type ExpenseDetailPageData =
  | {
      kind: "found";
      context: VerifiedHouseholdContext;
      expense: ExpenseDetailData;
      isOwnerOrAdmin: boolean;
      canAmend: boolean;
      canVoid: boolean;
      activeMembers: ExpenseMemberOption[];
      todayInTz: string;
    }
  | {
      kind: "not_found";
      context: VerifiedHouseholdContext;
    };

function buildParticipantSummary(
  userIds: string[],
  membersById: Map<string, ExpenseMemberOption>
): string {
  if (userIds.length === 0) return "—";
  const names = userIds.map(
    (uid) => membersById.get(uid)?.fullName ?? "Anggota"
  );
  if (names.length <= 2) {
    return names.join(", ");
  }
  return `${names[0]}, ${names[1]}, +${names.length - 2}`;
}

export async function loadHouseholdMembersForExpenses(
  supabase: KosMateSupabaseClient,
  householdId: string
): Promise<{
  members: ExpenseMemberOption[];
  activeMembers: ExpenseMemberOption[];
  membersById: Map<string, ExpenseMemberOption>;
}> {
  const { data: memberRows, error: memberErr } = await supabase
    .from("household_members")
    .select("user_id, role, status, joined_at")
    .eq("household_id", householdId)
    .order("joined_at", { ascending: true });

  if (memberErr) {
    throw new ExpenseLoadError(mapExpenseDbError(memberErr, "load").message);
  }

  const userIds = (memberRows ?? []).map((r) => r.user_id);
  const nameById = new Map<string, string>();

  if (userIds.length > 0) {
    const { data: profileRows, error: profileErr } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", userIds);

    if (profileErr) {
      throw new ExpenseLoadError(mapExpenseDbError(profileErr, "load").message);
    }
    for (const p of profileRows ?? []) {
      nameById.set(p.id, p.full_name);
    }
  }

  const members: ExpenseMemberOption[] = (memberRows ?? []).map((row) => ({
    userId: row.user_id,
    fullName: nameById.get(row.user_id) ?? "Penghuni Kos",
    role: row.role,
    status: row.status,
  }));

  members.sort((a, b) => {
    if (a.status !== b.status) return a.status === "active" ? -1 : 1;
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  });

  const activeMembers = members.filter((m) => m.status === "active");
  const membersById = new Map(members.map((m) => [m.userId, m]));

  return { members, activeMembers, membersById };
}

export async function getHouseholdExpensesListPageData(
  rawHouseholdId: string,
  rawSearchParams: Record<string, string | string[] | undefined>
): Promise<ExpensesListPageData> {
  const context = await getVerifiedHouseholdContext(rawHouseholdId);
  const filters = parseExpenseListFilters(rawSearchParams);
  const supabase = await createServerSupabaseClient();

  const { members, membersById } = await loadHouseholdMembersForExpenses(
    supabase,
    context.household.id
  );

  let query = supabase
    .from("expenses")
    .select(
      "id, title, category, amount, paid_by, split_method, expense_date, status, version, created_at",
      { count: "exact" }
    )
    .eq("household_id", context.household.id);

  if (filters.status === "active_voided") {
    query = query.in("status", ["active", "voided"]);
  } else if (filters.status === "active") {
    query = query.eq("status", "active");
  } else if (filters.status === "voided") {
    query = query.eq("status", "voided");
  }

  if (filters.category) {
    query = query.eq("category", filters.category);
  }
  if (filters.payer) {
    query = query.eq("paid_by", filters.payer);
  }
  if (filters.from) {
    query = query.gte("expense_date", filters.from);
  }
  if (filters.to) {
    query = query.lte("expense_date", filters.to);
  }
  if (filters.q) {
    query = query.ilike("title", `%${filters.q}%`);
  }

  const offset = (filters.page - 1) * EXPENSE_LIST_PAGE_SIZE;
  const { data: rows, count, error } = await query
    .order("expense_date", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + EXPENSE_LIST_PAGE_SIZE - 1);

  if (error) {
    throw new ExpenseLoadError(mapExpenseDbError(error, "load").message);
  }

  const expenseRows = rows ?? [];
  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / EXPENSE_LIST_PAGE_SIZE));

  const shareUsersByExpense = new Map<string, string[]>();
  if (expenseRows.length > 0) {
    const expenseIds = expenseRows.map((r) => r.id);
    const { data: shareRows, error: shareErr } = await supabase
      .from("expense_shares")
      .select("expense_id, user_id")
      .eq("household_id", context.household.id)
      .in("expense_id", expenseIds)
      .order("user_id", { ascending: true });

    if (shareErr) {
      throw new ExpenseLoadError(mapExpenseDbError(shareErr, "load").message);
    }

    for (const sr of shareRows ?? []) {
      const existing = shareUsersByExpense.get(sr.expense_id) ?? [];
      existing.push(sr.user_id);
      shareUsersByExpense.set(sr.expense_id, existing);
    }
  }

  let hasAnyExpenses = totalCount > 0;
  if (!hasAnyExpenses && filters.hasActiveFilters) {
    const { count: anyCount, error: anyErr } = await supabase
      .from("expenses")
      .select("id", { count: "exact", head: true })
      .eq("household_id", context.household.id);
    if (!anyErr) {
      hasAnyExpenses = (anyCount ?? 0) > 0;
    }
  }

  const items: ExpenseListItemView[] = expenseRows.map((row) => {
    const amountBig = dbIntToBigInt(row.amount);
    const participantIds = shareUsersByExpense.get(row.id) ?? [];
    return {
      id: row.id,
      title: row.title,
      category: row.category,
      amount: dbIntToMoneyString(amountBig),
      amountFormatted: formatRupiah(amountBig),
      paidBy: row.paid_by,
      paidByName: membersById.get(row.paid_by)?.fullName ?? "Penghuni Kos",
      splitMethod: row.split_method,
      expenseDate: row.expense_date,
      status: row.status,
      version: row.version,
      participantCount: participantIds.length,
      participantSummary: buildParticipantSummary(participantIds, membersById),
    };
  });

  return {
    context,
    filters,
    items,
    totalCount,
    totalPages,
    hasAnyExpenses,
    members,
  };
}

export async function getHouseholdExpenseFormPageData(
  rawHouseholdId: string
): Promise<ExpenseFormPageData> {
  const context = await getVerifiedHouseholdContext(rawHouseholdId);
  const supabase = await createServerSupabaseClient();
  const { activeMembers } = await loadHouseholdMembersForExpenses(
    supabase,
    context.household.id
  );
  const todayInTz = getTodayDateInTimezone(context.household.timezone);

  return {
    context,
    activeMembers,
    defaultExpenseDate: todayInTz,
    todayInTz,
  };
}

export async function getHouseholdExpenseDetailPageData(
  rawHouseholdId: string,
  rawExpenseId: string
): Promise<ExpenseDetailPageData> {
  const context = await getVerifiedHouseholdContext(rawHouseholdId);
  const parsedExpenseId = expenseIdParamSchema.safeParse(rawExpenseId);
  if (!parsedExpenseId.success) {
    return { kind: "not_found", context };
  }

  const expenseId = parsedExpenseId.data;
  const supabase = await createServerSupabaseClient();

  const { data: expenseRow, error: expErr } = await supabase
    .from("expenses")
    .select("*")
    .eq("id", expenseId)
    .eq("household_id", context.household.id)
    .maybeSingle();

  if (expErr) {
    throw new ExpenseLoadError(mapExpenseDbError(expErr, "load").message);
  }
  if (!expenseRow) {
    return { kind: "not_found", context };
  }

  const [{ activeMembers, membersById }, sharesResult, historyResult] =
    await Promise.all([
      loadHouseholdMembersForExpenses(supabase, context.household.id),
      supabase
        .from("expense_shares")
        .select("user_id, share_amount, percentage_bps")
        .eq("household_id", context.household.id)
        .eq("expense_id", expenseRow.id)
        .order("user_id", { ascending: true }),
      supabase
        .from("expenses")
        .select(
          "id, version, status, amount, title, expense_date, created_at, created_by, void_reason"
        )
        .eq("household_id", context.household.id)
        .eq("root_expense_id", expenseRow.root_expense_id)
        .order("version", { ascending: true })
        .limit(EXPENSE_VERSION_HISTORY_LIMIT),
    ]);

  if (sharesResult.error || historyResult.error) {
    throw new ExpenseLoadError(
      mapExpenseDbError(sharesResult.error ?? historyResult.error, "load").message
    );
  }

  const shares: ExpenseDetailShareView[] = (sharesResult.data ?? []).map((s) => {
    const shareBig = dbIntToBigInt(s.share_amount);
    const bpsBig = s.percentage_bps !== null ? BigInt(s.percentage_bps) : null;
    const member = membersById.get(s.user_id);
    return {
      userId: s.user_id,
      fullName: member?.fullName ?? "Penghuni Kos",
      memberStatus: member?.status ?? "inactive",
      shareAmount: dbIntToMoneyString(shareBig),
      shareAmountFormatted: formatRupiah(shareBig),
      percentageBps: bpsBig !== null ? bpsBig.toString(10) : null,
      percentageLabel:
        bpsBig !== null ? formatBpsToPercent(bpsBig) : null,
    };
  });

  const versionHistory: ExpenseVersionHistoryItem[] = (
    historyResult.data ?? []
  ).map((h) => {
    const hAmount = dbIntToBigInt(h.amount);
    return {
      id: h.id,
      version: h.version,
      status: h.status,
      amount: dbIntToMoneyString(hAmount),
      amountFormatted: formatRupiah(hAmount),
      title: h.title,
      expenseDate: h.expense_date,
      createdAt: h.created_at,
      createdByName: membersById.get(h.created_by)?.fullName ?? "Penghuni Kos",
      voidReason: h.void_reason,
      isCurrent: h.id === expenseRow.id,
    };
  });

  const latestActive = versionHistory.find((v) => v.status === "active");
  const amountBig = dbIntToBigInt(expenseRow.amount);

  const isOwnerOrAdmin =
    expenseRow.created_by === context.userId ||
    context.membership.role === "admin";
  const canAmend = isOwnerOrAdmin && expenseRow.status === "active";
  const canVoid = isOwnerOrAdmin && expenseRow.status === "active";

  return {
    kind: "found",
    context,
    expense: {
      id: expenseRow.id,
      householdId: expenseRow.household_id,
      rootExpenseId: expenseRow.root_expense_id,
      amendsExpenseId: expenseRow.amends_expense_id,
      supersededById: expenseRow.superseded_by_id,
      title: expenseRow.title,
      category: expenseRow.category,
      amount: dbIntToMoneyString(amountBig),
      amountFormatted: formatRupiah(amountBig),
      paidBy: expenseRow.paid_by,
      paidByName: membersById.get(expenseRow.paid_by)?.fullName ?? "Penghuni Kos",
      splitMethod: expenseRow.split_method,
      expenseDate: expenseRow.expense_date,
      notes: expenseRow.notes,
      status: expenseRow.status,
      version: expenseRow.version,
      createdBy: expenseRow.created_by,
      createdByName:
        membersById.get(expenseRow.created_by)?.fullName ?? "Penghuni Kos",
      createdAt: expenseRow.created_at,
      voidedAt: expenseRow.voided_at,
      voidedByName: expenseRow.voided_by
        ? (membersById.get(expenseRow.voided_by)?.fullName ?? "Penghuni Kos")
        : null,
      voidReason: expenseRow.void_reason,
      shares,
      versionHistory,
      latestActiveVersionId: latestActive?.id ?? null,
    },
    isOwnerOrAdmin,
    canAmend,
    canVoid,
    activeMembers,
    todayInTz: getTodayDateInTimezone(context.household.timezone),
  };
}
