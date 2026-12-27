/**
 * KosMate Pure Ledger Balance & Greedy Min-Cash-Flow Debt Simplifier (bigint).
 * Selaras penuh dengan docs/FINANCIAL_LEDGER_RULES.md v1.2:
 * - Memisahkan confirmed_balance vs reservasi pending_out/pending_in.
 * - Mendukung expenses status 'active' | 'superseded' | 'voided'.
 * - Mendukung settlements status 'pending' | 'completed' | 'cancelled'
 *   serta entry_type 'payment' | 'reversal'.
 */

import {
  DomainError,
  MAX_TRANSACTION_AMOUNT_IDR,
  type ExpenseStatus,
  type SettlementEntryType,
  type SettlementStatus,
} from "./constants";
import {
  type MoneyString,
  absBigInt,
  assertPositiveTransactionAmount,
  maxBigInt,
  minBigInt,
  sumBigInts,
  toMoneyString,
} from "./money";

export interface LedgerExpenseRecord {
  id: string;
  paidBy: string;
  amount: bigint;
  status: ExpenseStatus;
  shares: readonly {
    userId: string;
    shareAmount: bigint;
  }[];
}

export interface LedgerSettlementRecord {
  id: string;
  entryType: SettlementEntryType;
  payerId: string;
  payeeId: string;
  amount: bigint;
  status: SettlementStatus;
}

export interface HouseholdLedgerInput {
  memberIds: readonly string[];
  expenses: readonly LedgerExpenseRecord[];
  settlements: readonly LedgerSettlementRecord[];
}

export interface MemberBalanceSummary {
  userId: string;
  totalPaid: bigint;
  totalShare: bigint;
  totalCompletedOut: bigint;
  totalCompletedIn: bigint;
  confirmedBalance: bigint;
  pendingOut: bigint;
  pendingIn: bigint;
  projectedBalance: bigint;
  availableDebtToSettle: bigint;
  availableCreditToReceive: bigint;
  outstandingObligation: bigint;
}

export interface MemberBalanceSummaryTransport {
  userId: string;
  totalPaid: MoneyString;
  totalShare: MoneyString;
  totalCompletedOut: MoneyString;
  totalCompletedIn: MoneyString;
  confirmedBalance: MoneyString;
  pendingOut: MoneyString;
  pendingIn: MoneyString;
  projectedBalance: MoneyString;
  availableDebtToSettle: MoneyString;
  availableCreditToReceive: MoneyString;
  outstandingObligation: MoneyString;
}

export interface MemberNetPosition {
  userId: string;
  balance: bigint;
}

export interface SimplifiedDebtTransfer {
  fromUserId: string;
  toUserId: string;
  amount: bigint;
}

export interface SimplifiedDebtTransferTransport {
  fromUserId: string;
  toUserId: string;
  amount: MoneyString;
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function computeHouseholdBalances(
  input: HouseholdLedgerInput
): MemberBalanceSummary[] {
  const uniqueMembers = [...new Set(input.memberIds)].sort(compareAscii);
  const memberSet = new Set(uniqueMembers);

  const paidMap = new Map<string, bigint>();
  const shareMap = new Map<string, bigint>();
  const completedOutMap = new Map<string, bigint>();
  const completedInMap = new Map<string, bigint>();
  const pendingOutMap = new Map<string, bigint>();
  const pendingInMap = new Map<string, bigint>();

  const add = (map: Map<string, bigint>, key: string, value: bigint) => {
    map.set(key, (map.get(key) ?? 0n) + value);
  };

  for (const expense of input.expenses) {
    if (expense.status !== "active") {
      continue;
    }
    if (!memberSet.has(expense.paidBy)) {
      throw new DomainError(
        "LEDGER_IMBALANCE",
        `Pembayar pengeluaran (${expense.paidBy}) bukan anggota dalam daftar household.`
      );
    }
    const shareTotal = sumBigInts(expense.shares.map((s) => s.shareAmount));
    if (shareTotal !== expense.amount) {
      throw new DomainError(
        "SHARE_SUM_MISMATCH",
        `Total share pengeluaran ${expense.id} tidak sama dengan nominalnya.`
      );
    }
    add(paidMap, expense.paidBy, expense.amount);
    for (const share of expense.shares) {
      if (!memberSet.has(share.userId)) {
        throw new DomainError(
          "LEDGER_IMBALANCE",
          `Peserta pengeluaran (${share.userId}) bukan anggota dalam daftar household.`
        );
      }
      add(shareMap, share.userId, share.shareAmount);
    }
  }

  for (const settlement of input.settlements) {
    if (settlement.payerId === settlement.payeeId) {
      throw new DomainError(
        "INVALID_SETTLEMENT_PARTIES",
        "Pengirim dan penerima settlement tidak boleh sama."
      );
    }
    if (!memberSet.has(settlement.payerId) || !memberSet.has(settlement.payeeId)) {
      throw new DomainError(
        "LEDGER_IMBALANCE",
        `Pihak settlement ${settlement.id} bukan anggota dalam daftar household.`
      );
    }
    if (settlement.status === "completed") {
      add(completedOutMap, settlement.payerId, settlement.amount);
      add(completedInMap, settlement.payeeId, settlement.amount);
    } else if (settlement.status === "pending") {
      add(pendingOutMap, settlement.payerId, settlement.amount);
      add(pendingInMap, settlement.payeeId, settlement.amount);
    }
  }

  const summaries: MemberBalanceSummary[] = uniqueMembers.map((userId) => {
    const totalPaid = paidMap.get(userId) ?? 0n;
    const totalShare = shareMap.get(userId) ?? 0n;
    const totalCompletedOut = completedOutMap.get(userId) ?? 0n;
    const totalCompletedIn = completedInMap.get(userId) ?? 0n;
    const pendingOut = pendingOutMap.get(userId) ?? 0n;
    const pendingIn = pendingInMap.get(userId) ?? 0n;

    const confirmedBalance =
      totalPaid - totalShare + (totalCompletedOut - totalCompletedIn);
    const projectedBalance = confirmedBalance + pendingOut - pendingIn;
    const availableDebtToSettle = maxBigInt(0n, -confirmedBalance - pendingOut);
    const availableCreditToReceive = maxBigInt(0n, confirmedBalance - pendingIn);
    const outstandingObligation = maxBigInt(0n, -projectedBalance);

    return {
      userId,
      totalPaid,
      totalShare,
      totalCompletedOut,
      totalCompletedIn,
      confirmedBalance,
      pendingOut,
      pendingIn,
      projectedBalance,
      availableDebtToSettle,
      availableCreditToReceive,
      outstandingObligation,
    };
  });

  const confirmedSum = sumBigInts(summaries.map((s) => s.confirmedBalance));
  const projectedSum = sumBigInts(summaries.map((s) => s.projectedBalance));
  if (confirmedSum !== 0n || projectedSum !== 0n) {
    throw new DomainError(
      "LEDGER_IMBALANCE",
      "Invariant buku besar gagal: total saldo kelompok tidak sama dengan Rp 0."
    );
  }

  return summaries;
}

export function computeMaxSettleableAmount(
  payer: MemberBalanceSummary,
  payee: MemberBalanceSummary
): bigint {
  if (payer.userId === payee.userId) return 0n;
  if (payer.confirmedBalance >= 0n || payee.confirmedBalance <= 0n) return 0n;
  return minBigInt(payer.availableDebtToSettle, payee.availableCreditToReceive);
}

export function computeSingleTransactionSettleableCap(
  payer: MemberBalanceSummary,
  payee: MemberBalanceSummary
): bigint {
  return minBigInt(
    computeMaxSettleableAmount(payer, payee),
    MAX_TRANSACTION_AMOUNT_IDR
  );
}

export function hasOpposingPendingSettlement(
  settlements: readonly LedgerSettlementRecord[],
  payerId: string,
  payeeId: string
): boolean {
  return settlements.some(
    (s) =>
      s.status === "pending" &&
      s.payerId === payeeId &&
      s.payeeId === payerId
  );
}

export function validateSettlementRequest(params: {
  payer: MemberBalanceSummary;
  payee: MemberBalanceSummary;
  amount: bigint;
  existingSettlements?: readonly LedgerSettlementRecord[];
}): void {
  const { payer, payee, amount, existingSettlements } = params;
  assertPositiveTransactionAmount(amount);

  if (payer.userId === payee.userId) {
    throw new DomainError(
      "INVALID_SETTLEMENT_PARTIES",
      "Pengirim dan penerima pembayaran tidak boleh orang yang sama."
    );
  }

  if (
    existingSettlements &&
    hasOpposingPendingSettlement(existingSettlements, payer.userId, payee.userId)
  ) {
    throw new DomainError(
      "PENDING_SETTLEMENT_CONFLICT",
      "Terdapat pembayaran pending arah sebaliknya antara kedua anggota ini yang harus dikonfirmasi atau dibatalkan terlebih dahulu."
    );
  }

  if (hasPendingSettlementConflict([payer, payee])) {
    throw new DomainError(
      "PENDING_SETTLEMENT_CONFLICT",
      "Terdapat reservasi pembayaran pending yang melebihi saldo terkonfirmasi saat ini. Konfirmasi atau batalkan pembayaran pending terkait terlebih dahulu."
    );
  }

  const maxSettleable = computeMaxSettleableAmount(payer, payee);
  if (amount > maxSettleable) {
    throw new DomainError(
      "INSUFFICIENT_SETTLEABLE_BALANCE",
      `Nominal melebihi batas saldo yang dapat diselesaikan saat ini (${toMoneyString(maxSettleable)} Rupiah).`
    );
  }
}

export function hasPendingSettlementConflict(
  summaries: readonly MemberBalanceSummary[]
): boolean {
  return summaries.some(
    (s) =>
      s.pendingOut > maxBigInt(0n, -s.confirmedBalance) ||
      s.pendingIn > maxBigInt(0n, s.confirmedBalance)
  );
}

export function assertNoPendingSettlementConflict(
  summaries: readonly MemberBalanceSummary[]
): void {
  if (hasPendingSettlementConflict(summaries)) {
    throw new DomainError(
      "PENDING_SETTLEMENT_CONFLICT",
      "Perubahan diblokir karena terdapat pembayaran menunggu konfirmasi yang melebihi saldo baru. Konfirmasi atau batalkan pembayaran pending terkait terlebih dahulu."
    );
  }
}

/**
 * Validasi Conditional Blocking untuk mutasi ledger (create/amend/void expense atau reversal):
 * menghitung saldo pasca-mutasi lalu menolak jika ada reservasi pending yang melebihi kapasitas baru.
 */
export function validateLedgerMutationAgainstPending(
  input: HouseholdLedgerInput
): MemberBalanceSummary[] {
  const summaries = computeHouseholdBalances(input);
  assertNoPendingSettlementConflict(summaries);
  return summaries;
}

/**
 * Greedy Min-Cash-Flow Debt Simplification (deterministik & 100% bigint).
 * Disarankan dijalankan atas projectedBalance agar nominal pending tidak direkomendasikan ulang.
 */
export function simplifyDebts(
  positions: readonly MemberNetPosition[]
): SimplifiedDebtTransfer[] {
  const netSum = sumBigInts(positions.map((p) => p.balance));
  if (netSum !== 0n) {
    throw new DomainError(
      "LEDGER_IMBALANCE",
      "Total saldo bersih harus sama dengan Rp 0 sebelum menyederhanakan utang."
    );
  }

  const debtors = positions
    .filter((p) => p.balance < 0n)
    .map((p) => ({ userId: p.userId, remaining: absBigInt(p.balance) }));
  const creditors = positions
    .filter((p) => p.balance > 0n)
    .map((p) => ({ userId: p.userId, remaining: p.balance }));

  const sortDesc = (a: { userId: string; remaining: bigint }, b: { userId: string; remaining: bigint }) => {
    if (a.remaining > b.remaining) return -1;
    if (a.remaining < b.remaining) return 1;
    return compareAscii(a.userId, b.userId);
  };

  const transfers: SimplifiedDebtTransfer[] = [];

  while (true) {
    const activeDebtors = debtors.filter((d) => d.remaining > 0n).sort(sortDesc);
    const activeCreditors = creditors.filter((c) => c.remaining > 0n).sort(sortDesc);
    const topDebtor = activeDebtors[0];
    const topCreditor = activeCreditors[0];

    if (!topDebtor || !topCreditor) {
      break;
    }

    const transferAmount = minBigInt(topDebtor.remaining, topCreditor.remaining);
    transfers.push({
      fromUserId: topDebtor.userId,
      toUserId: topCreditor.userId,
      amount: transferAmount,
    });

    topDebtor.remaining -= transferAmount;
    topCreditor.remaining -= transferAmount;
  }

  return transfers;
}

export function serializeMemberBalanceSummary(
  summary: MemberBalanceSummary
): MemberBalanceSummaryTransport {
  return {
    userId: summary.userId,
    totalPaid: toMoneyString(summary.totalPaid),
    totalShare: toMoneyString(summary.totalShare),
    totalCompletedOut: toMoneyString(summary.totalCompletedOut),
    totalCompletedIn: toMoneyString(summary.totalCompletedIn),
    confirmedBalance: toMoneyString(summary.confirmedBalance),
    pendingOut: toMoneyString(summary.pendingOut),
    pendingIn: toMoneyString(summary.pendingIn),
    projectedBalance: toMoneyString(summary.projectedBalance),
    availableDebtToSettle: toMoneyString(summary.availableDebtToSettle),
    availableCreditToReceive: toMoneyString(summary.availableCreditToReceive),
    outstandingObligation: toMoneyString(summary.outstandingObligation),
  };
}

export function serializeSimplifiedTransfers(
  transfers: readonly SimplifiedDebtTransfer[]
): SimplifiedDebtTransferTransport[] {
  return transfers.map((t) => ({
    fromUserId: t.fromUserId,
    toUserId: t.toUserId,
    amount: toMoneyString(t.amount),
  }));
}
