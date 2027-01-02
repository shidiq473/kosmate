import {
  type HouseholdRole,
  type MemberBalanceSummary,
  type MemberStatus,
  type MoneyString,
  type SettlementEntryType,
  type SettlementStatus,
  canSendSettlementReminder,
  computeSingleTransactionSettleableCap,
  formatRupiah,
  getTodayDateInTimezone,
  hasPendingSettlementConflict,
  isPendingSettlementStale,
  simplifyDebts,
  sumBigInts,
} from "@/domain";
import {
  getVerifiedHouseholdContext,
  type VerifiedHouseholdContext,
} from "@/features/households/queries";
import {
  dbIntToBigInt,
  dbIntToMoneyString,
  queryHouseholdMemberBalances,
  rpcGetHouseholdMemberDirectory,
} from "@/lib/supabase/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  SETTLEMENT_HISTORY_PAGE_SIZE,
  SETTLEMENT_PENDING_QUEUE_LIMIT,
} from "./constants";
import { SettlementLoadError, mapSettlementDbError } from "./errors";
import {
  parseSettlementHistoryFilters,
  type ParsedSettlementHistoryFilters,
} from "./schemas";

// Eksplisit TANPA kolom `idempotency_key` agar tidak pernah bocor ke UI/RSC payload.
const SETTLEMENT_PUBLIC_COLUMNS =
  "id, household_id, entry_type, payer_id, payee_id, amount, status, payment_date, payment_method, notes, created_by, created_at, confirmed_by, confirmed_at, cancelled_by, cancelled_at, cancel_reason, last_reminded_at, escalated_at, escalated_by, escalation_note, reversal_of_id, reversed_by, reversed_at, reversal_reason";

export interface SettlementMemberBalanceView {
  userId: string;
  fullName: string;
  role: HouseholdRole;
  status: MemberStatus;
  paymentInfo: string | null;
  totalPaid: MoneyString;
  totalPaidFormatted: string;
  totalShare: MoneyString;
  totalShareFormatted: string;
  totalCompletedOut: MoneyString;
  totalCompletedOutFormatted: string;
  totalCompletedIn: MoneyString;
  totalCompletedInFormatted: string;
  confirmedBalance: MoneyString;
  confirmedBalanceFormatted: string;
  pendingOut: MoneyString;
  pendingOutFormatted: string;
  pendingIn: MoneyString;
  pendingInFormatted: string;
  projectedBalance: MoneyString;
  projectedBalanceFormatted: string;
  availableDebtToSettle: MoneyString;
  availableDebtToSettleFormatted: string;
  availableCreditToReceive: MoneyString;
  availableCreditToReceiveFormatted: string;
  hasActivity: boolean;
}

export interface RecommendedTransferView {
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  amount: MoneyString;
  amountFormatted: string;
  maxSettleable: MoneyString;
  maxSettleableFormatted: string;
  canCurrentUserRecord: boolean;
  payeePaymentInfo: string | null;
}

export interface ManualSettlementPairOption {
  payerId: string;
  payerName: string;
  payeeId: string;
  payeeName: string;
  maxSettleable: MoneyString;
  maxSettleableFormatted: string;
  callerRoleInPair: "payer" | "payee";
  payeePaymentInfo: string | null;
  hasOpposingPending: boolean;
}

export interface PendingSettlementItemView {
  id: string;
  payerId: string;
  payerName: string;
  payeeId: string;
  payeeName: string;
  amount: MoneyString;
  amountFormatted: string;
  paymentDate: string;
  paymentMethod: string | null;
  notes: string | null;
  createdAt: string;
  createdByName: string;
  lastRemindedAt: string | null;
  escalatedAt: string | null;
  escalatedByName: string | null;
  escalationNote: string | null;
  isStale: boolean;
  isEscalated: boolean;
  canConfirm: boolean;
  canCancel: boolean;
  cancelRequiresReason: boolean;
  canRemind: boolean;
  remindAvailableNow: boolean;
  canEscalate: boolean;
  payeePaymentInfo: string | null;
}

export type SettlementHistoryLifecycleKind =
  | "pending"
  | "completed"
  | "cancelled"
  | "reversed_original"
  | "reversal_entry";

export interface SettlementHistoryItemView {
  id: string;
  entryType: SettlementEntryType;
  status: SettlementStatus;
  lifecycleKind: SettlementHistoryLifecycleKind;
  payerId: string;
  payerName: string;
  payeeId: string;
  payeeName: string;
  amount: MoneyString;
  amountFormatted: string;
  paymentDate: string;
  paymentMethod: string | null;
  notes: string | null;
  createdAt: string;
  createdByName: string;
  confirmedAt: string | null;
  confirmedByName: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  reversedAt: string | null;
  reversedByName: string | null;
  reversalReason: string | null;
  reversalOfId: string | null;
  canReverse: boolean;
}

export interface SettlementsPageData {
  context: VerifiedHouseholdContext;
  todayInTz: string;
  activeBalances: SettlementMemberBalanceView[];
  inactiveBalancesWithActivity: SettlementMemberBalanceView[];
  allMembers: { userId: string; fullName: string; status: MemberStatus }[];
  confirmedSumZero: boolean;
  projectedSumZero: boolean;
  hasPendingConflict: boolean;
  recommendedTransfers: RecommendedTransferView[];
  manualPairs: ManualSettlementPairOption[];
  pendingQueue: PendingSettlementItemView[];
  historyFilters: ParsedSettlementHistoryFilters;
  historyItems: SettlementHistoryItemView[];
  historyTotalCount: number;
  historyTotalPages: number;
}

export async function getHouseholdSettlementsPageData(
  rawHouseholdId: string,
  rawSearchParams: Record<string, string | string[] | undefined>
): Promise<SettlementsPageData> {
  const context = await getVerifiedHouseholdContext(rawHouseholdId);
  const filters = parseSettlementHistoryFilters(rawSearchParams);
  const supabase = await createServerSupabaseClient();
  const householdId = context.household.id;
  const now = new Date();

  let historyQuery = supabase
    .from("settlements")
    .select(SETTLEMENT_PUBLIC_COLUMNS, { count: "exact" })
    .eq("household_id", householdId);

  if (filters.status === "pending") {
    historyQuery = historyQuery.eq("status", "pending");
  } else if (filters.status === "completed") {
    historyQuery = historyQuery
      .eq("status", "completed")
      .eq("entry_type", "payment")
      .is("reversed_at", null);
  } else if (filters.status === "cancelled") {
    historyQuery = historyQuery.eq("status", "cancelled");
  } else if (filters.status === "reversed") {
    historyQuery = historyQuery.or(
      "entry_type.eq.reversal,reversed_at.not.is.null"
    );
  }

  if (filters.member) {
    historyQuery = historyQuery.or(
      `payer_id.eq.${filters.member},payee_id.eq.${filters.member}`
    );
  }
  if (filters.from) {
    historyQuery = historyQuery.gte("payment_date", filters.from);
  }
  if (filters.to) {
    historyQuery = historyQuery.lte("payment_date", filters.to);
  }

  const offset = (filters.page - 1) * SETTLEMENT_HISTORY_PAGE_SIZE;

  const [balancesRes, directoryRes, pendingRes, historyRes] = await Promise.all([
    queryHouseholdMemberBalances(supabase, householdId),
    rpcGetHouseholdMemberDirectory(supabase, householdId),
    supabase
      .from("settlements")
      .select(SETTLEMENT_PUBLIC_COLUMNS)
      .eq("household_id", householdId)
      .eq("status", "pending")
      .eq("entry_type", "payment")
      .order("escalated_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: true })
      .limit(SETTLEMENT_PENDING_QUEUE_LIMIT),
    historyQuery
      .order("payment_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + SETTLEMENT_HISTORY_PAGE_SIZE - 1),
  ]);

  if (
    balancesRes.error ||
    directoryRes.error ||
    pendingRes.error ||
    historyRes.error
  ) {
    const firstErr =
      balancesRes.error ??
      directoryRes.error ??
      pendingRes.error ??
      historyRes.error;
    throw new SettlementLoadError(mapSettlementDbError(firstErr, "load").message);
  }

  const directoryById = new Map(
    (directoryRes.data ?? []).map((d) => [d.userId, d])
  );
  const nameOf = (uid: string) =>
    directoryById.get(uid)?.fullName ?? "Penghuni Kos";

  const rawBalances = balancesRes.data ?? [];
  const summaryMap = new Map<string, MemberBalanceSummary>();
  const allBalanceViews: SettlementMemberBalanceView[] = rawBalances.map((b) => {
    const summary: MemberBalanceSummary = {
      userId: b.userId,
      totalPaid: b.totalPaid,
      totalShare: b.totalShare,
      totalCompletedOut: b.totalCompletedOut,
      totalCompletedIn: b.totalCompletedIn,
      confirmedBalance: b.confirmedBalance,
      pendingOut: b.pendingOut,
      pendingIn: b.pendingIn,
      projectedBalance: b.projectedBalance,
      availableDebtToSettle: b.availableDebtToSettle,
      availableCreditToReceive: b.availableCreditToReceive,
      outstandingObligation:
        b.projectedBalance < 0n ? -b.projectedBalance : 0n,
    };
    summaryMap.set(b.userId, summary);

    const hasActivity =
      b.totalPaid !== 0n ||
      b.totalShare !== 0n ||
      b.totalCompletedOut !== 0n ||
      b.totalCompletedIn !== 0n ||
      b.pendingOut !== 0n ||
      b.pendingIn !== 0n;

    return {
      userId: b.userId,
      fullName: nameOf(b.userId),
      role: b.role,
      status: b.status,
      paymentInfo: directoryById.get(b.userId)?.paymentInfo ?? null,
      totalPaid: b.totalPaidStr,
      totalPaidFormatted: formatRupiah(b.totalPaid),
      totalShare: b.totalShareStr,
      totalShareFormatted: formatRupiah(b.totalShare),
      totalCompletedOut: b.totalCompletedOutStr,
      totalCompletedOutFormatted: formatRupiah(b.totalCompletedOut),
      totalCompletedIn: b.totalCompletedInStr,
      totalCompletedInFormatted: formatRupiah(b.totalCompletedIn),
      confirmedBalance: b.confirmedBalanceStr,
      confirmedBalanceFormatted: formatRupiah(b.confirmedBalance, {
        showPlusSign: true,
      }),
      pendingOut: b.pendingOutStr,
      pendingOutFormatted: formatRupiah(b.pendingOut),
      pendingIn: b.pendingInStr,
      pendingInFormatted: formatRupiah(b.pendingIn),
      projectedBalance: b.projectedBalanceStr,
      projectedBalanceFormatted: formatRupiah(b.projectedBalance, {
        showPlusSign: true,
      }),
      availableDebtToSettle: b.availableDebtToSettleStr,
      availableDebtToSettleFormatted: formatRupiah(b.availableDebtToSettle),
      availableCreditToReceive: b.availableCreditToReceiveStr,
      availableCreditToReceiveFormatted: formatRupiah(b.availableCreditToReceive),
      hasActivity,
    };
  });

  allBalanceViews.sort((a, b) => a.fullName.localeCompare(b.fullName, "id-ID"));
  const activeBalances = allBalanceViews.filter((b) => b.status === "active");
  const inactiveBalancesWithActivity = allBalanceViews.filter(
    (b) => b.status === "inactive" && b.hasActivity
  );

  const allSummaries = [...summaryMap.values()];
  const confirmedSumZero =
    sumBigInts(allSummaries.map((s) => s.confirmedBalance)) === 0n;
  const projectedSumZero =
    sumBigInts(allSummaries.map((s) => s.projectedBalance)) === 0n;
  const hasPendingConflict = hasPendingSettlementConflict(allSummaries);

  const pendingRows = pendingRes.data ?? [];

  // Rekomendasi transfer Greedy Min-Cash-Flow atas projectedBalance (src/domain)
  const recommendedTransfers: RecommendedTransferView[] = projectedSumZero
    ? simplifyDebts(
        allSummaries.map((s) => ({
          userId: s.userId,
          balance: s.projectedBalance,
        }))
      ).map((t) => {
        const payerSum = summaryMap.get(t.fromUserId);
        const payeeSum = summaryMap.get(t.toUserId);
        const cap =
          payerSum && payeeSum
            ? computeSingleTransactionSettleableCap(payerSum, payeeSum)
            : 0n;
        const canCurrentUserRecord =
          cap > 0n &&
          (context.userId === t.fromUserId || context.userId === t.toUserId);

        return {
          fromUserId: t.fromUserId,
          fromName: nameOf(t.fromUserId),
          toUserId: t.toUserId,
          toName: nameOf(t.toUserId),
          amount: t.amount.toString(10),
          amountFormatted: formatRupiah(t.amount),
          maxSettleable: cap.toString(10),
          maxSettleableFormatted: formatRupiah(cap),
          canCurrentUserRecord,
          payeePaymentInfo: directoryById.get(t.toUserId)?.paymentInfo ?? null,
        };
      })
    : [];

  // Pasangan manual yang sah melibatkan pengguna aktif saat ini
  const manualPairs: ManualSettlementPairOption[] = [];
  const activeDebtors = activeBalances.filter(
    (b) => BigInt(b.availableDebtToSettle) > 0n
  );
  const activeCreditors = activeBalances.filter(
    (b) => BigInt(b.availableCreditToReceive) > 0n
  );
  for (const d of activeDebtors) {
    for (const c of activeCreditors) {
      if (d.userId === c.userId) continue;
      if (d.userId !== context.userId && c.userId !== context.userId) continue;
      const payerSum = summaryMap.get(d.userId);
      const payeeSum = summaryMap.get(c.userId);
      if (!payerSum || !payeeSum) continue;
      const cap = computeSingleTransactionSettleableCap(payerSum, payeeSum);
      if (cap <= 0n) continue;
      const hasOpposingPending = pendingRows.some(
        (p) => p.payer_id === c.userId && p.payee_id === d.userId
      );
      manualPairs.push({
        payerId: d.userId,
        payerName: d.fullName,
        payeeId: c.userId,
        payeeName: c.fullName,
        maxSettleable: cap.toString(10),
        maxSettleableFormatted: formatRupiah(cap),
        callerRoleInPair: d.userId === context.userId ? "payer" : "payee",
        payeePaymentInfo: c.paymentInfo,
        hasOpposingPending,
      });
    }
  }

  const isAdmin = context.membership.role === "admin";

  const pendingQueue: PendingSettlementItemView[] = pendingRows.map((row) => {
    const amountBig = dbIntToBigInt(row.amount);
    const isPayer = context.userId === row.payer_id;
    const isPayee = context.userId === row.payee_id;
    return {
      id: row.id,
      payerId: row.payer_id,
      payerName: nameOf(row.payer_id),
      payeeId: row.payee_id,
      payeeName: nameOf(row.payee_id),
      amount: dbIntToMoneyString(amountBig),
      amountFormatted: formatRupiah(amountBig),
      paymentDate: row.payment_date,
      paymentMethod: row.payment_method,
      notes: row.notes,
      createdAt: row.created_at,
      createdByName: nameOf(row.created_by),
      lastRemindedAt: row.last_reminded_at,
      escalatedAt: row.escalated_at,
      escalatedByName: row.escalated_by ? nameOf(row.escalated_by) : null,
      escalationNote: row.escalation_note,
      isStale: isPendingSettlementStale(row.created_at, now),
      isEscalated: row.escalated_at !== null,
      canConfirm: isPayee || isAdmin,
      canCancel: isPayer || isPayee || isAdmin,
      cancelRequiresReason: !isPayer,
      canRemind: isPayer,
      remindAvailableNow:
        isPayer && canSendSettlementReminder(row.last_reminded_at, now),
      canEscalate: isPayer || isPayee,
      payeePaymentInfo: directoryById.get(row.payee_id)?.paymentInfo ?? null,
    };
  });

  const historyRows = historyRes.data ?? [];
  const historyTotalCount = historyRes.count ?? 0;
  const historyTotalPages = Math.max(
    1,
    Math.ceil(historyTotalCount / SETTLEMENT_HISTORY_PAGE_SIZE)
  );

  const historyItems: SettlementHistoryItemView[] = historyRows.map((row) => {
    const amountBig = dbIntToBigInt(row.amount);
    let lifecycleKind: SettlementHistoryLifecycleKind;
    if (row.entry_type === "reversal") {
      lifecycleKind = "reversal_entry";
    } else if (row.status === "pending") {
      lifecycleKind = "pending";
    } else if (row.status === "cancelled") {
      lifecycleKind = "cancelled";
    } else if (row.reversed_at !== null) {
      lifecycleKind = "reversed_original";
    } else {
      lifecycleKind = "completed";
    }

    const canReverse =
      lifecycleKind === "completed" &&
      (context.userId === row.payee_id || isAdmin);

    return {
      id: row.id,
      entryType: row.entry_type,
      status: row.status,
      lifecycleKind,
      payerId: row.payer_id,
      payerName: nameOf(row.payer_id),
      payeeId: row.payee_id,
      payeeName: nameOf(row.payee_id),
      amount: dbIntToMoneyString(amountBig),
      amountFormatted: formatRupiah(amountBig),
      paymentDate: row.payment_date,
      paymentMethod: row.payment_method,
      notes: row.notes,
      createdAt: row.created_at,
      createdByName: nameOf(row.created_by),
      confirmedAt: row.confirmed_at,
      confirmedByName: row.confirmed_by ? nameOf(row.confirmed_by) : null,
      cancelledAt: row.cancelled_at,
      cancelledByName: row.cancelled_by ? nameOf(row.cancelled_by) : null,
      cancelReason: row.cancel_reason,
      reversedAt: row.reversed_at,
      reversedByName: row.reversed_by ? nameOf(row.reversed_by) : null,
      reversalReason: row.reversal_reason,
      reversalOfId: row.reversal_of_id,
      canReverse,
    };
  });

  const allMembers = allBalanceViews.map((b) => ({
    userId: b.userId,
    fullName: b.fullName,
    status: b.status,
  }));

  return {
    context,
    todayInTz: getTodayDateInTimezone(context.household.timezone, now),
    activeBalances,
    inactiveBalancesWithActivity,
    allMembers,
    confirmedSumZero,
    projectedSumZero,
    hasPendingConflict,
    recommendedTransfers,
    manualPairs,
    pendingQueue,
    historyFilters: filters,
    historyItems,
    historyTotalCount,
    historyTotalPages,
  };
}
