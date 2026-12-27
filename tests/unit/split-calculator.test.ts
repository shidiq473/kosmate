import { describe, expect, it } from "vitest";
import {
  DomainError,
  calculateExpenseShares,
  calculateExpenseSharesTransport,
  sumBigInts,
} from "@/domain";

describe("split-calculator (bigint & Largest Remainder)", () => {
  it("FIN-01: splits Rp 100.000 equally among 3 participants deterministically", () => {
    // Deliberately unsorted input to verify deterministic userId ASC tie-breaking
    const shares = calculateExpenseShares({
      method: "equal",
      totalAmount: 100_000n,
      participantIds: ["user-c", "user-a", "user-b"],
    });

    expect(shares).toEqual([
      { userId: "user-a", shareAmount: 33_334n, percentageBps: null },
      { userId: "user-b", shareAmount: 33_333n, percentageBps: null },
      { userId: "user-c", shareAmount: 33_333n, percentageBps: null },
    ]);
    expect(sumBigInts(shares.map((s) => s.shareAmount))).toBe(100_000n);
  });

  it("FIN-02: splits Rp 1 equally among 3 participants", () => {
    const shares = calculateExpenseShares({
      method: "equal",
      totalAmount: 1n,
      participantIds: ["b", "c", "a"],
    });

    expect(shares).toEqual([
      { userId: "a", shareAmount: 1n, percentageBps: null },
      { userId: "b", shareAmount: 0n, percentageBps: null },
      { userId: "c", shareAmount: 0n, percentageBps: null },
    ]);
  });

  it("FIN-03: splits Rp 10.000 with 33.33% / 33.33% / 33.34% using Hamilton's Largest Remainder", () => {
    const shares = calculateExpenseShares({
      method: "percentage",
      totalAmount: 10_000n,
      shares: [
        { userId: "u1", percentageBps: 3333n },
        { userId: "u2", percentageBps: 3333n },
        { userId: "u3", percentageBps: 3334n },
      ],
    });

    expect(shares).toEqual([
      { userId: "u1", shareAmount: 3333n, percentageBps: 3333n },
      { userId: "u2", shareAmount: 3333n, percentageBps: 3333n },
      { userId: "u3", shareAmount: 3334n, percentageBps: 3334n },
    ]);
    expect(sumBigInts(shares.map((s) => s.shareAmount))).toBe(10_000n);
  });

  it("handles tied percentage remainders deterministically by userId ASC", () => {
    const shares = calculateExpenseShares({
      method: "percentage",
      totalAmount: 1n,
      shares: [
        { userId: "z", percentageBps: 5000n },
        { userId: "a", percentageBps: 5000n },
      ],
    });

    expect(shares).toEqual([
      { userId: "a", shareAmount: 1n, percentageBps: 5000n },
      { userId: "z", shareAmount: 0n, percentageBps: 5000n },
    ]);
  });

  it("FIN-04: rejects percentage sums not equal to 100.00%", () => {
    expect(() =>
      calculateExpenseShares({
        method: "percentage",
        totalAmount: 100_000n,
        shares: [
          { userId: "a", percentageBps: 3333n },
          { userId: "b", percentageBps: 3333n },
          { userId: "c", percentageBps: 3333n }, // 99.99%
        ],
      })
    ).toThrowError(expect.objectContaining({ code: "PERCENTAGE_SUM_INVALID" }));

    expect(() =>
      calculateExpenseShares({
        method: "percentage",
        totalAmount: 100_000n,
        shares: [
          { userId: "a", percentageBps: 5000n },
          { userId: "b", percentageBps: 5001n }, // 100.01%
        ],
      })
    ).toThrowError(expect.objectContaining({ code: "PERCENTAGE_SUM_INVALID" }));
  });

  it("FIN-05: rejects custom splits off by +1 or -1 Rupiah", () => {
    expect(() =>
      calculateExpenseShares({
        method: "custom",
        totalAmount: 75_000n,
        shares: [
          { userId: "a", shareAmount: 25_000n },
          { userId: "b", shareAmount: 50_001n },
        ],
      })
    ).toThrowError(expect.objectContaining({ code: "SHARE_SUM_MISMATCH" }));

    expect(() =>
      calculateExpenseShares({
        method: "custom",
        totalAmount: 75_000n,
        shares: [
          { userId: "a", shareAmount: 25_000n },
          { userId: "b", shareAmount: 49_999n },
        ],
      })
    ).toThrowError(expect.objectContaining({ code: "SHARE_SUM_MISMATCH" }));
  });

  it("rejects duplicate or empty participants", () => {
    expect(() =>
      calculateExpenseShares({
        method: "equal",
        totalAmount: 10_000n,
        participantIds: [],
      })
    ).toThrow(DomainError);

    expect(() =>
      calculateExpenseShares({
        method: "equal",
        totalAmount: 10_000n,
        participantIds: ["a", "a"],
      })
    ).toThrowError(expect.objectContaining({ code: "DUPLICATE_PARTICIPANT" }));
  });

  it("preserves exact Rp 1 sum invariant across 50 prime/odd totals", () => {
    const participants = ["m1", "m2", "m3", "m4", "m5", "m6", "m7"];
    for (let i = 1; i <= 50; i += 1) {
      const amount = BigInt(i * 19_997 + 3);
      const equal = calculateExpenseShares({
        method: "equal",
        totalAmount: amount,
        participantIds: participants,
      });
      expect(sumBigInts(equal.map((s) => s.shareAmount))).toBe(amount);

      const pct = calculateExpenseShares({
        method: "percentage",
        totalAmount: amount,
        shares: [
          { userId: "m1", percentageBps: 1429n },
          { userId: "m2", percentageBps: 1429n },
          { userId: "m3", percentageBps: 1429n },
          { userId: "m4", percentageBps: 1429n },
          { userId: "m5", percentageBps: 1428n },
          { userId: "m6", percentageBps: 1428n },
          { userId: "m7", percentageBps: 1428n },
        ],
      });
      expect(sumBigInts(pct.map((s) => s.shareAmount))).toBe(amount);
    }
  });

  it("serializes MoneyString JSON transport payload cleanly", () => {
    const result = calculateExpenseSharesTransport({
      method: "percentage",
      totalAmount: "250000",
      shares: [
        { userId: "ani", percentage: "40" },
        { userId: "budi", percentage: "30" },
        { userId: "cici", percentage: "30" },
      ],
    });
    expect(result).toEqual([
      { userId: "ani", shareAmount: "100000", percentageBps: "4000" },
      { userId: "budi", shareAmount: "75000", percentageBps: "3000" },
      { userId: "cici", shareAmount: "75000", percentageBps: "3000" },
    ]);
    expect(() => JSON.stringify(result)).not.toThrow();
  });
});
