import { describe, expect, it } from "vitest";
import {
  DomainError,
  MAX_TRANSACTION_AMOUNT_IDR,
  MAX_TRANSACTION_AMOUNT_STR,
  formatBpsToPercent,
  formatRupiah,
  parseNonNegativeShareAmount,
  parsePercentToBps,
  parsePositiveTransactionAmount,
  parseSignedLedgerMoney,
  parseUserRupiahInput,
  toMoneyString,
} from "@/domain";

describe("money utilities (bigint & MoneyString)", () => {
  it("uses Rp 50.000.000 as single-source maximum transaction amount", () => {
    expect(MAX_TRANSACTION_AMOUNT_IDR).toBe(50_000_000n);
    expect(MAX_TRANSACTION_AMOUNT_STR).toBe("50000000");
    expect(parsePositiveTransactionAmount(MAX_TRANSACTION_AMOUNT_STR)).toBe(
      50_000_000n
    );
  });

  it("FIN-06: rejects 0, negative, decimal, leading-zero, and > Rp 50.000.000", () => {
    const invalidInputs = [
      "",
      "0",
      "01",
      "-1",
      "100.5",
      "100,50",
      "50000001",
      "999999999",
      "abc",
    ];
    for (const raw of invalidInputs) {
      expect(() => parsePositiveTransactionAmount(raw)).toThrow(DomainError);
    }
    expect(parseNonNegativeShareAmount("0")).toBe(0n);
    expect(() => parseNonNegativeShareAmount("50000001")).toThrow(DomainError);
  });

  it("parses Indonesian user Rupiah inputs safely without merging decimals", () => {
    expect(parseUserRupiahInput("125000")).toBe("125000");
    expect(parseUserRupiahInput("125.000")).toBe("125000");
    expect(parseUserRupiahInput("Rp 50.000.000")).toBe("50000000");
    expect(parseUserRupiahInput("0", { allowZero: true })).toBe("0");

    expect(() => parseUserRupiahInput("0")).toThrow(DomainError);
    expect(() => parseUserRupiahInput("125.5")).toThrow(DomainError);
    expect(() => parseUserRupiahInput("125,50")).toThrow(DomainError);
    expect(() => parseUserRupiahInput("50.000.001")).toThrow(DomainError);
  });

  it("FIN-08: parses percentage strings to exact integer basis points without parseFloat", () => {
    // 19.99 * 100 in IEEE-754 float is 1998.9999999999998 — bigint string parsing gives exact 1999n
    expect(parsePercentToBps("19.99")).toBe(1999n);
    expect(parsePercentToBps("33.33")).toBe(3333n);
    expect(parsePercentToBps("33,34")).toBe(3334n);
    expect(parsePercentToBps("100")).toBe(10_000n);
    expect(parsePercentToBps("0")).toBe(0n);
    expect(parsePercentToBps("5.5")).toBe(550n);

    expect(formatBpsToPercent(3333n)).toBe("33.33%");
    expect(formatBpsToPercent(5000n, { trimTrailingZeros: true })).toBe("50%");

    for (const invalid of ["", "-1", "100.01", "12.345", "101", "abc"]) {
      expect(() => parsePercentToBps(invalid)).toThrow(DomainError);
    }
  });

  it("FIN-07 & FIN-08: formats Rupiah deterministically with ASCII space and no Number conversion", () => {
    expect(formatRupiah(0n)).toBe("Rp 0");
    expect(formatRupiah(1n)).toBe("Rp 1");
    expect(formatRupiah(125_000n)).toBe("Rp 125.000");
    expect(formatRupiah(-125_000n)).toBe("-Rp 125.000");
    expect(formatRupiah(50_000_000n)).toBe("Rp 50.000.000");
    expect(formatRupiah(60_000n, { showPlusSign: true })).toBe("+Rp 60.000");
    expect(formatRupiah("-33334")).toBe("-Rp 33.334");
    // Ensure plain ASCII space, not NBSP (\u00A0)
    expect(formatRupiah(100_000n).includes("\u00A0")).toBe(false);
  });

  it("round-trips cumulative ledger balances safely across JSON via MoneyString", () => {
    const bigBalance = 9_007_199_254_740_993n; // > Number.MAX_SAFE_INTEGER
    const encoded = JSON.stringify({ balance: toMoneyString(bigBalance) });
    const decoded = JSON.parse(encoded) as { balance: string };
    expect(parseSignedLedgerMoney(decoded.balance)).toBe(bigBalance);
    expect(formatRupiah(decoded.balance)).toBe("Rp 9.007.199.254.740.993");
  });
});
