/**
 * KosMate Pure Bill Split Engine (bigint + Largest Remainder Method).
 * Menjamin invariant SUM(share_amount) === totalAmount hingga satuan Rp 1.
 */

import { DomainError, TOTAL_PERCENTAGE_BPS } from "./constants";
import {
  type MoneyString,
  assertNonNegativeShareAmount,
  assertPositiveTransactionAmount,
  parseNonNegativeShareAmount,
  parsePercentToBps,
  parsePositiveTransactionAmount,
  sumBigInts,
  toMoneyString,
} from "./money";

export interface CalculatedExpenseShare {
  userId: string;
  shareAmount: bigint;
  percentageBps: bigint | null;
}

export interface CalculatedExpenseShareTransport {
  userId: string;
  shareAmount: MoneyString;
  percentageBps: string | null;
}

export interface EqualSplitInput {
  method: "equal";
  totalAmount: bigint;
  participantIds: readonly string[];
}

export interface CustomSplitInput {
  method: "custom";
  totalAmount: bigint;
  shares: readonly {
    userId: string;
    shareAmount: bigint;
  }[];
}

export interface PercentageSplitInput {
  method: "percentage";
  totalAmount: bigint;
  shares: readonly {
    userId: string;
    percentageBps: bigint;
  }[];
}

export type SplitCalculationInput =
  | EqualSplitInput
  | CustomSplitInput
  | PercentageSplitInput;

export type SplitCalculationTransportInput =
  | {
      method: "equal";
      totalAmount: MoneyString;
      participantIds: readonly string[];
    }
  | {
      method: "custom";
      totalAmount: MoneyString;
      shares: readonly {
        userId: string;
        shareAmount: MoneyString;
      }[];
    }
  | {
      method: "percentage";
      totalAmount: MoneyString;
      shares: readonly {
        userId: string;
        percentage: string;
      }[];
    };

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function assertUniqueNonEmptyUserIds(userIds: readonly string[]): string[] {
  if (userIds.length === 0) {
    throw new DomainError(
      "EMPTY_PARTICIPANTS",
      "Minimal satu anggota aktif harus dipilih dalam pembagian tagihan."
    );
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const rawId of userIds) {
    const id = rawId.trim();
    if (id.length === 0) {
      throw new DomainError(
        "EMPTY_PARTICIPANTS",
        "ID peserta pembagian tagihan tidak boleh kosong."
      );
    }
    if (seen.has(id)) {
      throw new DomainError(
        "DUPLICATE_PARTICIPANT",
        "Setiap peserta hanya boleh muncul satu kali dalam satu pembagian tagihan."
      );
    }
    seen.add(id);
    normalized.push(id);
  }
  return normalized;
}

export function calculateExpenseShares(
  input: SplitCalculationInput
): CalculatedExpenseShare[] {
  const totalAmount = assertPositiveTransactionAmount(input.totalAmount);

  let results: CalculatedExpenseShare[];

  switch (input.method) {
    case "equal": {
      const sortedIds = assertUniqueNonEmptyUserIds(input.participantIds).sort(
        compareAscii
      );
      const count = BigInt(sortedIds.length);
      const baseShare = totalAmount / count;
      const remainder = totalAmount % count;

      results = sortedIds.map((userId, index) => ({
        userId,
        shareAmount: baseShare + (BigInt(index) < remainder ? 1n : 0n),
        percentageBps: null,
      }));
      break;
    }

    case "custom": {
      assertUniqueNonEmptyUserIds(input.shares.map((s) => s.userId));
      const normalized = input.shares
        .map((share) => ({
          userId: share.userId.trim(),
          shareAmount: assertNonNegativeShareAmount(share.shareAmount),
          percentageBps: null,
        }))
        .sort((a, b) => compareAscii(a.userId, b.userId));

      const totalShares = sumBigInts(normalized.map((s) => s.shareAmount));
      if (totalShares !== totalAmount) {
        const diff = totalShares - totalAmount;
        throw new DomainError(
          "SHARE_SUM_MISMATCH",
          `Total pembagian kustom tidak sama dengan nominal pengeluaran (selisih ${diff > 0n ? "+" : ""}${diff.toString(10)} Rupiah).`
        );
      }
      results = normalized;
      break;
    }

    case "percentage": {
      assertUniqueNonEmptyUserIds(input.shares.map((s) => s.userId));
      const validated = input.shares.map((share) => {
        if (
          share.percentageBps < 0n ||
          share.percentageBps > TOTAL_PERCENTAGE_BPS
        ) {
          throw new DomainError(
            "PERCENTAGE_OUT_OF_RANGE",
            "Persentase setiap peserta harus berada di rentang 0,00%–100,00%."
          );
        }
        return {
          userId: share.userId.trim(),
          percentageBps: share.percentageBps,
        };
      });

      const totalBps = sumBigInts(validated.map((s) => s.percentageBps));
      if (totalBps !== TOTAL_PERCENTAGE_BPS) {
        throw new DomainError(
          "PERCENTAGE_SUM_INVALID",
          "Total persentase pembagian harus tepat 100,00%."
        );
      }

      // Hamilton's Largest Remainder Method (100% bigint)
      const allocations = validated.map((entry) => {
        const numerator = totalAmount * entry.percentageBps;
        return {
          userId: entry.userId,
          percentageBps: entry.percentageBps,
          shareAmount: numerator / TOTAL_PERCENTAGE_BPS,
          remainder: numerator % TOTAL_PERCENTAGE_BPS,
        };
      });

      const allocatedSum = sumBigInts(allocations.map((a) => a.shareAmount));
      const leftover = totalAmount - allocatedSum;

      // Urutkan remainder DESC, tie-breaker userId ASC
      const priorityOrder = [...allocations].sort((a, b) => {
        if (a.remainder > b.remainder) return -1;
        if (a.remainder < b.remainder) return 1;
        return compareAscii(a.userId, b.userId);
      });

      const extraSet = new Set<string>();
      for (let i = 0n; i < leftover; i += 1n) {
        const item = priorityOrder[Number(i)];
        if (item) {
          extraSet.add(item.userId);
        }
      }

      results = allocations
        .map((entry) => ({
          userId: entry.userId,
          shareAmount: entry.shareAmount + (extraSet.has(entry.userId) ? 1n : 0n),
          percentageBps: entry.percentageBps,
        }))
        .sort((a, b) => compareAscii(a.userId, b.userId));
      break;
    }
  }

  // Final runtime invariant check
  const finalSum = sumBigInts(results.map((r) => r.shareAmount));
  if (finalSum !== totalAmount) {
    throw new DomainError(
      "SHARE_SUM_MISMATCH",
      "Invariant pembagian tagihan gagal: jumlah akhir tidak sama dengan total pengeluaran."
    );
  }

  return results;
}

export function serializeCalculatedShares(
  shares: readonly CalculatedExpenseShare[]
): CalculatedExpenseShareTransport[] {
  return shares.map((share) => ({
    userId: share.userId,
    shareAmount: toMoneyString(share.shareAmount),
    percentageBps:
      share.percentageBps === null ? null : share.percentageBps.toString(10),
  }));
}

export function calculateExpenseSharesTransport(
  input: SplitCalculationTransportInput
): CalculatedExpenseShareTransport[] {
  const totalAmount = parsePositiveTransactionAmount(input.totalAmount);

  if (input.method === "equal") {
    return serializeCalculatedShares(
      calculateExpenseShares({
        method: "equal",
        totalAmount,
        participantIds: input.participantIds,
      })
    );
  }

  if (input.method === "custom") {
    return serializeCalculatedShares(
      calculateExpenseShares({
        method: "custom",
        totalAmount,
        shares: input.shares.map((s) => ({
          userId: s.userId,
          shareAmount: parseNonNegativeShareAmount(s.shareAmount),
        })),
      })
    );
  }

  return serializeCalculatedShares(
    calculateExpenseShares({
      method: "percentage",
      totalAmount,
      shares: input.shares.map((s) => ({
        userId: s.userId,
        percentageBps: parsePercentToBps(s.percentage),
      })),
    })
  );
}
