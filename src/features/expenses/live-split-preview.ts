import {
  DomainError,
  TOTAL_PERCENTAGE_BPS,
  type SplitMethod,
  calculateExpenseShares,
  formatBpsToPercent,
  formatRupiah,
  parseNonNegativeShareAmount,
  parsePercentToBps,
  parsePositiveTransactionAmount,
  parseUserRupiahInput,
  sumBigInts,
} from "@/domain";

export interface LiveSplitParticipantInput {
  userId: string;
  fullName: string;
  included: boolean;
  customAmount?: string;
  percentage?: string;
}

export interface LiveSplitPreviewRow {
  userId: string;
  fullName: string;
  shareAmount: bigint;
  shareAmountFormatted: string;
  percentageBps: bigint | null;
  percentageLabel: string | null;
}

export interface LiveSplitPreviewResult {
  isValid: boolean;
  totalAmount: bigint | null;
  totalAmountFormatted: string;
  allocatedAmount: bigint;
  allocatedAmountFormatted: string;
  remainingAmount: bigint | null;
  remainingAmountFormatted: string | null;
  allocatedBps: bigint | null;
  remainingBps: bigint | null;
  rows: LiveSplitPreviewRow[];
  errorMessage: string | null;
}

export function computeLiveSplitPreview(input: {
  rawAmount: string;
  splitMethod: SplitMethod;
  participants: readonly LiveSplitParticipantInput[];
}): LiveSplitPreviewResult {
  const included = input.participants.filter((p) => p.included);
  const nameMap = new Map(input.participants.map((p) => [p.userId, p.fullName]));

  let totalAmount: bigint | null = null;
  try {
    const parsedMoney = parseUserRupiahInput(input.rawAmount);
    totalAmount = parsePositiveTransactionAmount(parsedMoney);
  } catch (err) {
    return {
      isValid: false,
      totalAmount: null,
      totalAmountFormatted: "Rp 0",
      allocatedAmount: 0n,
      allocatedAmountFormatted: "Rp 0",
      remainingAmount: null,
      remainingAmountFormatted: null,
      allocatedBps: input.splitMethod === "percentage" ? 0n : null,
      remainingBps: input.splitMethod === "percentage" ? TOTAL_PERCENTAGE_BPS : null,
      rows: [],
      errorMessage:
        err instanceof DomainError
          ? err.message
          : "Masukkan nominal Rupiah bulat Rp 1 hingga Rp 50.000.000.",
    };
  }

  const totalAmountFormatted = formatRupiah(totalAmount);

  if (included.length === 0) {
    return {
      isValid: false,
      totalAmount,
      totalAmountFormatted,
      allocatedAmount: 0n,
      allocatedAmountFormatted: "Rp 0",
      remainingAmount: totalAmount,
      remainingAmountFormatted: formatRupiah(totalAmount),
      allocatedBps: input.splitMethod === "percentage" ? 0n : null,
      remainingBps: input.splitMethod === "percentage" ? TOTAL_PERCENTAGE_BPS : null,
      rows: [],
      errorMessage: "Pilih minimal satu anggota aktif sebagai peserta pembagian.",
    };
  }

  try {
    if (input.splitMethod === "equal") {
      const shares = calculateExpenseShares({
        method: "equal",
        totalAmount,
        participantIds: included.map((p) => p.userId),
      });
      const allocatedAmount = sumBigInts(shares.map((s) => s.shareAmount));
      const remainingAmount = totalAmount - allocatedAmount;
      return {
        isValid: true,
        totalAmount,
        totalAmountFormatted,
        allocatedAmount,
        allocatedAmountFormatted: formatRupiah(allocatedAmount),
        remainingAmount,
        remainingAmountFormatted: formatRupiah(remainingAmount),
        allocatedBps: null,
        remainingBps: null,
        rows: shares.map((s) => ({
          userId: s.userId,
          fullName: nameMap.get(s.userId) ?? s.userId,
          shareAmount: s.shareAmount,
          shareAmountFormatted: formatRupiah(s.shareAmount),
          percentageBps: null,
          percentageLabel: "Bagi rata",
        })),
        errorMessage: null,
      };
    }

    if (input.splitMethod === "custom") {
      const parsedEntries = included.map((p) => {
        const raw = (p.customAmount ?? "").trim();
        if (raw.length === 0) {
          return { userId: p.userId, shareAmount: 0n };
        }
        const canonical = parseUserRupiahInput(raw, { allowZero: true });
        return {
          userId: p.userId,
          shareAmount: parseNonNegativeShareAmount(canonical),
        };
      });

      const allocatedAmount = sumBigInts(parsedEntries.map((e) => e.shareAmount));
      const remainingAmount = totalAmount - allocatedAmount;

      if (remainingAmount !== 0n) {
        return {
          isValid: false,
          totalAmount,
          totalAmountFormatted,
          allocatedAmount,
          allocatedAmountFormatted: formatRupiah(allocatedAmount),
          remainingAmount,
          remainingAmountFormatted: formatRupiah(remainingAmount),
          allocatedBps: null,
          remainingBps: null,
          rows: parsedEntries
            .slice()
            .sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))
            .map((e) => ({
              userId: e.userId,
              fullName: nameMap.get(e.userId) ?? e.userId,
              shareAmount: e.shareAmount,
              shareAmountFormatted: formatRupiah(e.shareAmount),
              percentageBps: null,
              percentageLabel: "Kustom",
            })),
          errorMessage:
            remainingAmount > 0n
              ? `Sisa belum teralokasi sebesar ${formatRupiah(remainingAmount)}.`
              : `Total pembagian melebihi nominal sebesar ${formatRupiah(-remainingAmount)}.`,
        };
      }

      const shares = calculateExpenseShares({
        method: "custom",
        totalAmount,
        shares: parsedEntries,
      });

      return {
        isValid: true,
        totalAmount,
        totalAmountFormatted,
        allocatedAmount,
        allocatedAmountFormatted: formatRupiah(allocatedAmount),
        remainingAmount: 0n,
        remainingAmountFormatted: "Rp 0",
        allocatedBps: null,
        remainingBps: null,
        rows: shares.map((s) => ({
          userId: s.userId,
          fullName: nameMap.get(s.userId) ?? s.userId,
          shareAmount: s.shareAmount,
          shareAmountFormatted: formatRupiah(s.shareAmount),
          percentageBps: null,
          percentageLabel: "Kustom",
        })),
        errorMessage: null,
      };
    }

    // percentage (Hamilton Largest Remainder Method in bigint)
    const parsedPctEntries = included.map((p) => {
      const raw = (p.percentage ?? "").trim();
      const bps = raw.length === 0 ? 0n : parsePercentToBps(raw);
      return { userId: p.userId, percentageBps: bps };
    });
    const allocatedBps = sumBigInts(parsedPctEntries.map((e) => e.percentageBps));
    const remainingBps = TOTAL_PERCENTAGE_BPS - allocatedBps;

    if (remainingBps !== 0n) {
      return {
        isValid: false,
        totalAmount,
        totalAmountFormatted,
        allocatedAmount: 0n,
        allocatedAmountFormatted: "Rp 0",
        remainingAmount: totalAmount,
        remainingAmountFormatted: formatRupiah(totalAmount),
        allocatedBps,
        remainingBps,
        rows: parsedPctEntries
          .slice()
          .sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))
          .map((e) => ({
            userId: e.userId,
            fullName: nameMap.get(e.userId) ?? e.userId,
            shareAmount: 0n,
            shareAmountFormatted: "—",
            percentageBps: e.percentageBps,
            percentageLabel: formatBpsToPercent(e.percentageBps),
          })),
        errorMessage:
          remainingBps > 0n
            ? `Total persentase kurang ${formatBpsToPercent(remainingBps)} dari 100.00%.`
            : `Total persentase melebihi 100.00% sebesar ${formatBpsToPercent(-remainingBps)}.`,
      };
    }

    const shares = calculateExpenseShares({
      method: "percentage",
      totalAmount,
      shares: parsedPctEntries,
    });
    const allocatedAmount = sumBigInts(shares.map((s) => s.shareAmount));
    const remainingAmount = totalAmount - allocatedAmount;

    return {
      isValid: true,
      totalAmount,
      totalAmountFormatted,
      allocatedAmount,
      allocatedAmountFormatted: formatRupiah(allocatedAmount),
      remainingAmount,
      remainingAmountFormatted: formatRupiah(remainingAmount),
      allocatedBps: TOTAL_PERCENTAGE_BPS,
      remainingBps: 0n,
      rows: shares.map((s) => ({
        userId: s.userId,
        fullName: nameMap.get(s.userId) ?? s.userId,
        shareAmount: s.shareAmount,
        shareAmountFormatted: formatRupiah(s.shareAmount),
        percentageBps: s.percentageBps,
        percentageLabel:
          s.percentageBps !== null ? formatBpsToPercent(s.percentageBps) : null,
      })),
      errorMessage: null,
    };
  } catch (err) {
    return {
      isValid: false,
      totalAmount,
      totalAmountFormatted,
      allocatedAmount: 0n,
      allocatedAmountFormatted: "Rp 0",
      remainingAmount: null,
      remainingAmountFormatted: null,
      allocatedBps: input.splitMethod === "percentage" ? 0n : null,
      remainingBps: input.splitMethod === "percentage" ? TOTAL_PERCENTAGE_BPS : null,
      rows: [],
      errorMessage:
        err instanceof DomainError
          ? err.message
          : "Periksa kembali format nominal atau persentase setiap peserta.",
    };
  }
}
