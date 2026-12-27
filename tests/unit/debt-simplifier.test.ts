import { describe, expect, it } from "vitest";
import {
  assertNoPendingSettlementConflict,
  computeHouseholdBalances,
  computeMaxSettleableAmount,
  hasPendingSettlementConflict,
  serializeSimplifiedTransfers,
  simplifyDebts,
  sumBigInts,
  validateSettlementRequest,
} from "@/domain";

describe("debt-simplifier & confirmed/pending ledger rules", () => {
  it("FIN-09: computes exact post-amendment balances while keeping completed settlement intact", () => {
    const balances = computeHouseholdBalances({
      memberIds: ["ani", "budi", "cici"],
      expenses: [
        {
          id: "exp-v1",
          paidBy: "ani",
          amount: 300_000n,
          status: "superseded", // diabaikan
          shares: [
            { userId: "ani", shareAmount: 100_000n },
            { userId: "budi", shareAmount: 100_000n },
            { userId: "cici", shareAmount: 100_000n },
          ],
        },
        {
          id: "exp-v2",
          paidBy: "ani",
          amount: 240_000n,
          status: "active",
          shares: [
            { userId: "ani", shareAmount: 80_000n },
            { userId: "budi", shareAmount: 80_000n },
            { userId: "cici", shareAmount: 80_000n },
          ],
        },
      ],
      settlements: [
        {
          id: "set-1",
          entryType: "payment",
          payerId: "budi",
          payeeId: "ani",
          amount: 100_000n,
          status: "completed",
        },
      ],
    });

    const byId = new Map(balances.map((b) => [b.userId, b]));
    expect(byId.get("ani")?.confirmedBalance).toBe(60_000n);
    expect(byId.get("budi")?.confirmedBalance).toBe(20_000n);
    expect(byId.get("cici")?.confirmedBalance).toBe(-80_000n);
    expect(sumBigInts(balances.map((b) => b.confirmedBalance))).toBe(0n);

    const transfers = simplifyDebts(
      balances.map((b) => ({ userId: b.userId, balance: b.projectedBalance }))
    );
    expect(transfers).toEqual([
      { fromUserId: "cici", toUserId: "ani", amount: 60_000n },
      { fromUserId: "cici", toUserId: "budi", amount: 20_000n },
    ]);
  });

  it("FIN-10: detects PENDING_SETTLEMENT_CONFLICT after voiding an expense with pending reservation", () => {
    const balances = computeHouseholdBalances({
      memberIds: ["ani", "budi"],
      expenses: [
        {
          id: "exp-1",
          paidBy: "ani",
          amount: 100_000n,
          status: "voided",
          shares: [
            { userId: "ani", shareAmount: 50_000n },
            { userId: "budi", shareAmount: 50_000n },
          ],
        },
      ],
      settlements: [
        {
          id: "set-pending",
          entryType: "payment",
          payerId: "budi",
          payeeId: "ani",
          amount: 50_000n,
          status: "pending",
        },
      ],
    });

    expect(hasPendingSettlementConflict(balances)).toBe(true);
    expect(() => assertNoPendingSettlementConflict(balances)).toThrowError(
      expect.objectContaining({ code: "PENDING_SETTLEMENT_CONFLICT" })
    );
  });

  it("FIN-11: reserves pending amounts and blocks duplicate/over-settlement", () => {
    const balances = computeHouseholdBalances({
      memberIds: ["ani", "budi"],
      expenses: [
        {
          id: "exp-1",
          paidBy: "ani",
          amount: 200_000n,
          status: "active",
          shares: [
            { userId: "ani", shareAmount: 100_000n },
            { userId: "budi", shareAmount: 100_000n },
          ],
        },
      ],
      settlements: [
        {
          id: "set-pending",
          entryType: "payment",
          payerId: "budi",
          payeeId: "ani",
          amount: 60_000n,
          status: "pending",
        },
      ],
    });

    const ani = balances.find((b) => b.userId === "ani")!;
    const budi = balances.find((b) => b.userId === "budi")!;

    expect(budi.confirmedBalance).toBe(-100_000n);
    expect(budi.pendingOut).toBe(60_000n);
    expect(budi.projectedBalance).toBe(-40_000n);
    expect(budi.availableDebtToSettle).toBe(40_000n);

    expect(ani.confirmedBalance).toBe(100_000n);
    expect(ani.pendingIn).toBe(60_000n);
    expect(ani.projectedBalance).toBe(40_000n);
    expect(ani.availableCreditToReceive).toBe(40_000n);

    expect(computeMaxSettleableAmount(budi, ani)).toBe(40_000n);
    expect(() =>
      validateSettlementRequest({ payer: budi, payee: ani, amount: 40_000n })
    ).not.toThrow();
    expect(() =>
      validateSettlementRequest({ payer: budi, payee: ani, amount: 40_001n })
    ).toThrowError(
      expect.objectContaining({ code: "INSUFFICIENT_SETTLEABLE_BALANCE" })
    );
  });

  it("FIN-12: restores original debt accurately via offsetting reversal row", () => {
    const balances = computeHouseholdBalances({
      memberIds: ["ani", "budi"],
      expenses: [
        {
          id: "exp-1",
          paidBy: "ani",
          amount: 100_000n,
          status: "active",
          shares: [
            { userId: "ani", shareAmount: 50_000n },
            { userId: "budi", shareAmount: 50_000n },
          ],
        },
      ],
      settlements: [
        {
          id: "set-orig",
          entryType: "payment",
          payerId: "budi",
          payeeId: "ani",
          amount: 50_000n,
          status: "completed",
        },
        {
          id: "set-rev",
          entryType: "reversal",
          payerId: "ani",
          payeeId: "budi",
          amount: 50_000n,
          status: "completed",
        },
      ],
    });

    expect(balances.find((b) => b.userId === "ani")?.confirmedBalance).toBe(
      50_000n
    );
    expect(balances.find((b) => b.userId === "budi")?.confirmedBalance).toBe(
      -50_000n
    );
  });

  it("simplifies transitive chains and produces 0 transfers when all balances are 0", () => {
    // Chain: A owes 50k, B is 0 (owed 50k by A and owes 50k to C), C is owed 50k
    const transfers = simplifyDebts([
      { userId: "a", balance: -50_000n },
      { userId: "b", balance: 0n },
      { userId: "c", balance: 50_000n },
    ]);
    expect(serializeSimplifiedTransfers(transfers)).toEqual([
      { fromUserId: "a", toUserId: "c", amount: "50000" },
    ]);

    expect(
      simplifyDebts([
        { userId: "a", balance: 0n },
        { userId: "b", balance: 0n },
      ])
    ).toEqual([]);

    expect(() =>
      simplifyDebts([
        { userId: "a", balance: 100n },
        { userId: "b", balance: -99n },
      ])
    ).toThrowError(expect.objectContaining({ code: "LEDGER_IMBALANCE" }));
  });
});
