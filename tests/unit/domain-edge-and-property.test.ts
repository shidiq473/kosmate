import { describe, expect, it } from "vitest";
import {
  DomainError,
  MAX_TRANSACTION_AMOUNT_IDR,
  type LedgerExpenseRecord,
  type LedgerSettlementRecord,
  assertNoPendingSettlementConflict,
  assertValidAccountingDate,
  calculateExpenseShares,
  computeHouseholdBalances,
  computeMaxSettleableAmount,
  computeSingleTransactionSettleableCap,
  hasOpposingPendingSettlement,
  hasPendingSettlementConflict,
  parseNonNegativeShareAmount,
  parsePositiveTransactionAmount,
  parseUserRupiahInput,
  simplifyDebts,
  sumBigInts,
  validateLedgerMutationAgainstPending,
  validateSettlementRequest,
} from "@/domain";

/**
 * Deterministic PRNG (Mulberry32) untuk property-based testing tanpa dependensi eksternal.
 */
function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(rand: () => number, min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1));
}

function randomBigIntInRange(
  rand: () => number,
  min: bigint,
  max: bigint
): bigint {
  const span = max - min + 1n;
  const hi = BigInt(Math.floor(rand() * 1_000_000_000));
  const lo = BigInt(Math.floor(rand() * 1_000_000_000));
  const combined = hi * 1_000_000_000n + lo;
  return min + (combined % span);
}

describe("Phase 0.1 — Edge-case & property-based domain verification", () => {
  it("1. Hamilton Largest Remainder handles very small amounts including Rp 1", () => {
    // Rp 1 with 33.33% / 33.33% / 33.34% -> only 33.34% gets Rp 1
    const oneRupiahThreeWay = calculateExpenseShares({
      method: "percentage",
      totalAmount: 1n,
      shares: [
        { userId: "a", percentageBps: 3333n },
        { userId: "b", percentageBps: 3333n },
        { userId: "c", percentageBps: 3334n },
      ],
    });
    expect(oneRupiahThreeWay).toEqual([
      { userId: "a", shareAmount: 0n, percentageBps: 3333n },
      { userId: "b", shareAmount: 0n, percentageBps: 3333n },
      { userId: "c", shareAmount: 1n, percentageBps: 3334n },
    ]);

    // Rp 1 across 10 equal 10.00% shares -> all remainders tied at 1000n, lexicographically first gets Rp 1
    const tenIds = ["u10", "u05", "u01", "u09", "u03", "u07", "u02", "u08", "u04", "u06"];
    const oneRupiahTenWay = calculateExpenseShares({
      method: "percentage",
      totalAmount: 1n,
      shares: tenIds.map((userId) => ({ userId, percentageBps: 1000n })),
    });
    expect(oneRupiahTenWay[0]).toEqual({
      userId: "u01",
      shareAmount: 1n,
      percentageBps: 1000n,
    });
    expect(sumBigInts(oneRupiahTenWay.map((s) => s.shareAmount))).toBe(1n);

    // 0.00% participant must NEVER receive Rp 1 even when totalAmount = 1n or 3n
    for (const total of [1n, 2n, 3n, 7n]) {
      const zeroPctShares = calculateExpenseShares({
        method: "percentage",
        totalAmount: total,
        shares: [
          { userId: "aaa", percentageBps: 0n },
          { userId: "bbb", percentageBps: 1n },
          { userId: "ccc", percentageBps: 9999n },
        ],
      });
      expect(zeroPctShares.find((s) => s.userId === "aaa")?.shareAmount).toBe(0n);
      expect(sumBigInts(zeroPctShares.map((s) => s.shareAmount))).toBe(total);
    }

    // Rp 2 across 33.34% / 33.33% / 33.33% -> u3 (rem 6668) + tied u1 (rem 6666, userId ASC)
    const twoRupiah = calculateExpenseShares({
      method: "percentage",
      totalAmount: 2n,
      shares: [
        { userId: "u1", percentageBps: 3333n },
        { userId: "u2", percentageBps: 3333n },
        { userId: "u3", percentageBps: 3334n },
      ],
    });
    expect(twoRupiah).toEqual([
      { userId: "u1", shareAmount: 1n, percentageBps: 3333n },
      { userId: "u2", shareAmount: 0n, percentageBps: 3333n },
      { userId: "u3", shareAmount: 1n, percentageBps: 3334n },
    ]);
  });

  it("2. Property-based: split sum strictly equals expense amount across 300 random cases", () => {
    const rand = createPrng(20261226);

    for (let trial = 0; trial < 300; trial += 1) {
      const count = randomInt(rand, 1, 12);
      const userIds = Array.from({ length: count }, (_, idx) =>
        `m-${String(idx).padStart(2, "0")}`
      );
      const totalAmount =
        trial < 30
          ? BigInt(trial + 1) // Fokus pada nominal sangat kecil Rp 1..Rp 30
          : randomBigIntInRange(rand, 1n, MAX_TRANSACTION_AMOUNT_IDR);

      const methodPick = trial % 3;

      if (methodPick === 0) {
        const shares = calculateExpenseShares({
          method: "equal",
          totalAmount,
          participantIds: userIds,
        });
        expect(sumBigInts(shares.map((s) => s.shareAmount))).toBe(totalAmount);
        let min = shares[0]!.shareAmount;
        let max = shares[0]!.shareAmount;
        for (const s of shares) {
          expect(s.shareAmount >= 0n).toBe(true);
          if (s.shareAmount < min) min = s.shareAmount;
          if (s.shareAmount > max) max = s.shareAmount;
        }
        expect(max - min <= 1n).toBe(true);
      } else if (methodPick === 1) {
        // Custom partition summing to totalAmount
        let remaining = totalAmount;
        const customShares = userIds.map((userId, idx) => {
          if (idx === userIds.length - 1) {
            return { userId, shareAmount: remaining };
          }
          const part = randomBigIntInRange(rand, 0n, remaining);
          remaining -= part;
          return { userId, shareAmount: part };
        });
        const shares = calculateExpenseShares({
          method: "custom",
          totalAmount,
          shares: customShares,
        });
        expect(sumBigInts(shares.map((s) => s.shareAmount))).toBe(totalAmount);
      } else {
        // Random basis points summing to 10000n (including 0n bps entries)
        let remainingBps = 10_000n;
        const pctShares = userIds.map((userId, idx) => {
          if (idx === userIds.length - 1) {
            return { userId, percentageBps: remainingBps };
          }
          const allowZero = rand() < 0.2;
          const bps = allowZero ? 0n : randomBigIntInRange(rand, 0n, remainingBps);
          remainingBps -= bps;
          return { userId, percentageBps: bps };
        });
        const shares = calculateExpenseShares({
          method: "percentage",
          totalAmount,
          shares: pctShares,
        });
        expect(sumBigInts(shares.map((s) => s.shareAmount))).toBe(totalAmount);
        for (const s of shares) {
          expect(s.shareAmount >= 0n).toBe(true);
          if (s.percentageBps === 0n) {
            expect(s.shareAmount).toBe(0n);
          }
        }
      }
    }
  });

  it("3. Handles sequential and opposing pending two-way settlements between the same pair", () => {
    // Cycle 1: Ani pays 100k (50k/50k), Budi pays Ani 50k completed -> net 0
    // Cycle 2: Budi pays 200k (100k/100k) -> Budi +100k, Ani -100k
    // Ani creates pending 100k -> Budi; opposing Budi -> Ani must be rejected
    const baseSettlements: LedgerSettlementRecord[] = [
      {
        id: "s-cycle-1",
        entryType: "payment",
        payerId: "budi",
        payeeId: "ani",
        amount: 50_000n,
        status: "completed",
      },
      {
        id: "s-cycle-2-pending",
        entryType: "payment",
        payerId: "ani",
        payeeId: "budi",
        amount: 100_000n,
        status: "pending",
      },
    ];

    const balances = computeHouseholdBalances({
      memberIds: ["ani", "budi"],
      expenses: [
        {
          id: "e1",
          paidBy: "ani",
          amount: 100_000n,
          status: "active",
          shares: [
            { userId: "ani", shareAmount: 50_000n },
            { userId: "budi", shareAmount: 50_000n },
          ],
        },
        {
          id: "e2",
          paidBy: "budi",
          amount: 200_000n,
          status: "active",
          shares: [
            { userId: "ani", shareAmount: 100_000n },
            { userId: "budi", shareAmount: 100_000n },
          ],
        },
      ],
      settlements: baseSettlements,
    });

    const ani = balances.find((b) => b.userId === "ani")!;
    const budi = balances.find((b) => b.userId === "budi")!;

    expect(ani.confirmedBalance).toBe(-100_000n);
    expect(budi.confirmedBalance).toBe(100_000n);
    expect(hasOpposingPendingSettlement(baseSettlements, "budi", "ani")).toBe(true);
    expect(() =>
      validateSettlementRequest({
        payer: budi,
        payee: ani,
        amount: 10_000n,
        existingSettlements: baseSettlements,
      })
    ).toThrowError(expect.objectContaining({ code: "PENDING_SETTLEMENT_CONFLICT" }));

    // When Cycle 2 pending is confirmed, both net to exact 0n
    const settled = computeHouseholdBalances({
      memberIds: ["ani", "budi"],
      expenses: [
        {
          id: "e1",
          paidBy: "ani",
          amount: 100_000n,
          status: "active",
          shares: [
            { userId: "ani", shareAmount: 50_000n },
            { userId: "budi", shareAmount: 50_000n },
          ],
        },
        {
          id: "e2",
          paidBy: "budi",
          amount: 200_000n,
          status: "active",
          shares: [
            { userId: "ani", shareAmount: 100_000n },
            { userId: "budi", shareAmount: 100_000n },
          ],
        },
      ],
      settlements: [
        baseSettlements[0]!,
        { ...baseSettlements[1]!, status: "completed" },
      ],
    });
    expect(settled.every((m) => m.confirmedBalance === 0n)).toBe(true);
  });

  it("4. Tracks interacting pending settlements across multiple debtors and creditors", () => {
    // D1 owes 100k, D2 owes 60k; C1 is owed 60k, C2 is owed 100k
    const expenses: LedgerExpenseRecord[] = [
      {
        id: "e1",
        paidBy: "c1",
        amount: 60_000n,
        status: "active",
        shares: [{ userId: "d1", shareAmount: 60_000n }],
      },
      {
        id: "e2",
        paidBy: "c2",
        amount: 100_000n,
        status: "active",
        shares: [
          { userId: "d1", shareAmount: 40_000n },
          { userId: "d2", shareAmount: 60_000n },
        ],
      },
    ];

    const pendingD1ToC1: LedgerSettlementRecord = {
      id: "p1",
      entryType: "payment",
      payerId: "d1",
      payeeId: "c1",
      amount: 60_000n,
      status: "pending",
    };

    const balances = computeHouseholdBalances({
      memberIds: ["c1", "c2", "d1", "d2"],
      expenses,
      settlements: [pendingD1ToC1],
    });
    const byId = new Map(balances.map((b) => [b.userId, b]));

    // C1 credit is fully reserved by D1 -> D2 cannot pay C1 anymore
    expect(byId.get("c1")!.availableCreditToReceive).toBe(0n);
    expect(computeMaxSettleableAmount(byId.get("d2")!, byId.get("c1")!)).toBe(0n);
    // D1 still has 40k available to pay C2
    expect(byId.get("d1")!.availableDebtToSettle).toBe(40_000n);
    expect(() =>
      validateSettlementRequest({
        payer: byId.get("d1")!,
        payee: byId.get("c2")!,
        amount: 40_000n,
        existingSettlements: [pendingD1ToC1],
      })
    ).not.toThrow();
    expect(() =>
      validateSettlementRequest({
        payer: byId.get("d1")!,
        payee: byId.get("c2")!,
        amount: 40_001n,
        existingSettlements: [pendingD1ToC1],
      })
    ).toThrowError(
      expect.objectContaining({ code: "INSUFFICIENT_SETTLEABLE_BALANCE" })
    );

    // Cancelling p1 releases C1's credit & D1's debt capacity
    const afterCancel = computeHouseholdBalances({
      memberIds: ["c1", "c2", "d1", "d2"],
      expenses,
      settlements: [{ ...pendingD1ToC1, status: "cancelled" }],
    });
    const afterById = new Map(afterCancel.map((b) => [b.userId, b]));
    expect(afterById.get("c1")!.availableCreditToReceive).toBe(60_000n);
    expect(afterById.get("d1")!.availableDebtToSettle).toBe(100_000n);
  });

  it("5. Guards completed settlement reversal against conflicting pending reservations", () => {
    // Sub-case A: Conflict when reversal flips polarity beneath existing pending
    const expensesA: LedgerExpenseRecord[] = [
      {
        id: "e1",
        paidBy: "ani",
        amount: 200_000n,
        status: "active",
        shares: [
          { userId: "ani", shareAmount: 100_000n },
          { userId: "budi", shareAmount: 100_000n },
        ],
      },
      {
        id: "e2",
        paidBy: "budi",
        amount: 120_000n,
        status: "active",
        shares: [
          { userId: "ani", shareAmount: 60_000n },
          { userId: "budi", shareAmount: 60_000n },
        ],
      },
    ];
    // After e1 & e2: Ani +40k, Budi -40k. Budi -> Ani 100k completed => Ani -60k, Budi +60k.
    // Ani -> Budi 60k pending reserves Ani's debt & Budi's credit.
    const postReversalConflict = computeHouseholdBalances({
      memberIds: ["ani", "budi"],
      expenses: expensesA,
      settlements: [
        {
          id: "orig",
          entryType: "payment",
          payerId: "budi",
          payeeId: "ani",
          amount: 100_000n,
          status: "completed",
        },
        {
          id: "rev",
          entryType: "reversal",
          payerId: "ani",
          payeeId: "budi",
          amount: 100_000n,
          status: "completed",
        },
        {
          id: "pend",
          entryType: "payment",
          payerId: "ani",
          payeeId: "budi",
          amount: 60_000n,
          status: "pending",
        },
      ],
    });
    expect(hasPendingSettlementConflict(postReversalConflict)).toBe(true);
    expect(() => assertNoPendingSettlementConflict(postReversalConflict)).toThrowError(
      expect.objectContaining({ code: "PENDING_SETTLEMENT_CONFLICT" })
    );

    // Sub-case B: Non-conflicting reversal on partial debt (200k debt, 50k completed reversed, 100k pending remains valid)
    const postReversalSafe = computeHouseholdBalances({
      memberIds: ["ani", "budi"],
      expenses: [
        {
          id: "e-large",
          paidBy: "ani",
          amount: 400_000n,
          status: "active",
          shares: [
            { userId: "ani", shareAmount: 200_000n },
            { userId: "budi", shareAmount: 200_000n },
          ],
        },
      ],
      settlements: [
        {
          id: "orig",
          entryType: "payment",
          payerId: "budi",
          payeeId: "ani",
          amount: 50_000n,
          status: "completed",
        },
        {
          id: "rev",
          entryType: "reversal",
          payerId: "ani",
          payeeId: "budi",
          amount: 50_000n,
          status: "completed",
        },
        {
          id: "pend",
          entryType: "payment",
          payerId: "budi",
          payeeId: "ani",
          amount: 100_000n,
          status: "pending",
        },
      ],
    });
    expect(hasPendingSettlementConflict(postReversalSafe)).toBe(false);
    expect(
      postReversalSafe.find((b) => b.userId === "budi")!.availableDebtToSettle
    ).toBe(100_000n);
  });

  it("6. Enforces Rp 50.000.000 single-transaction cap across money, split, and settlement", () => {
    expect(parsePositiveTransactionAmount("49999999")).toBe(49_999_999n);
    expect(parsePositiveTransactionAmount("50000000")).toBe(50_000_000n);
    expect(() => parsePositiveTransactionAmount("50000001")).toThrow(DomainError);
    expect(() => parseNonNegativeShareAmount("50000001")).toThrow(DomainError);
    expect(() => parseUserRupiahInput("50.000.001")).toThrow(DomainError);

    expect(() =>
      calculateExpenseShares({
        method: "equal",
        totalAmount: 50_000_001n,
        participantIds: ["a", "b"],
      })
    ).toThrowError(expect.objectContaining({ code: "AMOUNT_OUT_OF_RANGE" }));

    // Cumulative debt of Rp 60.000.000 from two Rp 30.000.000 expenses
    const balances = computeHouseholdBalances({
      memberIds: ["ani", "budi"],
      expenses: [
        {
          id: "e1",
          paidBy: "ani",
          amount: 30_000_000n,
          status: "active",
          shares: [{ userId: "budi", shareAmount: 30_000_000n }],
        },
        {
          id: "e2",
          paidBy: "ani",
          amount: 30_000_000n,
          status: "active",
          shares: [{ userId: "budi", shareAmount: 30_000_000n }],
        },
      ],
      settlements: [],
    });
    const ani = balances.find((b) => b.userId === "ani")!;
    const budi = balances.find((b) => b.userId === "budi")!;

    expect(computeMaxSettleableAmount(budi, ani)).toBe(60_000_000n);
    expect(computeSingleTransactionSettleableCap(budi, ani)).toBe(50_000_000n);
    expect(() =>
      validateSettlementRequest({ payer: budi, payee: ani, amount: 60_000_000n })
    ).toThrowError(expect.objectContaining({ code: "AMOUNT_OUT_OF_RANGE" }));
    expect(() =>
      validateSettlementRequest({ payer: budi, payee: ani, amount: 50_000_000n })
    ).not.toThrow();
  });

  it("7. Validates today + 1 day boundary accurately across distinct household timezones", () => {
    // 2026-12-26T16:30:00Z =>
    // - UTC:           2026-12-26 16:30 (max 2026-12-27)
    // - Asia/Jakarta:  2026-12-26 23:30 (max 2026-12-27)
    // - Asia/Makassar: 2026-12-27 00:30 (max 2026-12-28)
    // - Asia/Jayapura: 2026-12-27 01:30 (max 2026-12-28)
    const instant = new Date("2026-12-26T16:30:00.000Z");

    expect(() => assertValidAccountingDate("2026-12-27", "UTC", instant)).not.toThrow();
    expect(() => assertValidAccountingDate("2026-12-28", "UTC", instant)).toThrowError(
      expect.objectContaining({ code: "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE" })
    );

    expect(() =>
      assertValidAccountingDate("2026-12-27", "Asia/Jakarta", instant)
    ).not.toThrow();
    expect(() =>
      assertValidAccountingDate("2026-12-28", "Asia/Jakarta", instant)
    ).toThrowError(
      expect.objectContaining({ code: "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE" })
    );

    expect(() =>
      assertValidAccountingDate("2026-12-28", "Asia/Makassar", instant)
    ).not.toThrow();
    expect(() =>
      assertValidAccountingDate("2026-12-29", "Asia/Makassar", instant)
    ).toThrowError(
      expect.objectContaining({ code: "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE" })
    );

    expect(() =>
      assertValidAccountingDate("2026-12-28", "Asia/Jayapura", instant)
    ).not.toThrow();
    expect(() =>
      assertValidAccountingDate("2026-12-29", "Asia/Jayapura", instant)
    ).toThrowError(
      expect.objectContaining({ code: "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE" })
    );

    // Year-end & leap-year rollovers
    expect(() =>
      assertValidAccountingDate("2027-01-01", "Asia/Jakarta", new Date("2026-12-31T10:00:00.000Z"))
    ).not.toThrow();
    expect(() =>
      assertValidAccountingDate("2028-02-29", "Asia/Jakarta", new Date("2028-02-28T10:00:00.000Z"))
    ).not.toThrow();
    expect(() =>
      assertValidAccountingDate("2026-03-01", "Asia/Jakarta", new Date("2026-02-28T10:00:00.000Z"))
    ).not.toThrow();
  });

  it("8. Property-based state machine: preserves zero-sum & non-conflicting invariants over 1,000 ledger ops", () => {
    const rand = createPrng(987654321);
    let totalOpsVerified = 0;

    for (let lifecycle = 0; lifecycle < 40; lifecycle += 1) {
      const memberCount = randomInt(rand, 3, 7);
      const memberIds = Array.from(
        { length: memberCount },
        (_, i) => `u${i + 1}`
      );
      const expenses: LedgerExpenseRecord[] = [];
      const settlements: LedgerSettlementRecord[] = [];
      const reversedIds = new Set<string>();
      let seq = 0;

      const assertInvariants = (allowConflictFromNewExpense = false) => {
        const balances = computeHouseholdBalances({
          memberIds,
          expenses,
          settlements,
        });
        expect(sumBigInts(balances.map((b) => b.confirmedBalance))).toBe(0n);
        expect(sumBigInts(balances.map((b) => b.projectedBalance))).toBe(0n);
        if (!allowConflictFromNewExpense) {
          expect(hasPendingSettlementConflict(balances)).toBe(false);
        }

        for (const mode of ["confirmedBalance", "projectedBalance"] as const) {
          const positions = balances.map((b) => ({
            userId: b.userId,
            balance: b[mode],
          }));
          const transfers = simplifyDebts(positions);
          expect(transfers.length).toBeLessThanOrEqual(memberCount - 1);

          const applied = new Map(positions.map((p) => [p.userId, p.balance]));
          for (const t of transfers) {
            expect(t.amount > 0n).toBe(true);
            applied.set(t.fromUserId, applied.get(t.fromUserId)! + t.amount);
            applied.set(t.toUserId, applied.get(t.toUserId)! - t.amount);
          }
          for (const val of applied.values()) {
            expect(val).toBe(0n);
          }
        }
        return balances;
      };

      for (let step = 0; step < 25; step += 1) {
        seq += 1;
        const op = randomInt(rand, 1, 7);
        const currentBalances = assertInvariants();

        if (op <= 2) {
          // Create active expense (simulating atomic RPC check when pending reservations exist)
          const paidBy = memberIds[randomInt(rand, 0, memberIds.length - 1)]!;
          const amount = randomBigIntInRange(rand, 1n, 2_000_000n);
          const shares = calculateExpenseShares({
            method: "equal",
            totalAmount: amount,
            participantIds: memberIds,
          }).map((s) => ({ userId: s.userId, shareAmount: s.shareAmount }));
          expenses.push({
            id: `e-${seq}`,
            paidBy,
            amount,
            status: "active",
            shares,
          });
          // Enforce Conditional Blocking identically to PostgreSQL create_expense_with_shares RPC
          const postExpense = assertInvariants(true);
          if (hasPendingSettlementConflict(postExpense)) {
            expenses.pop();
          }
        } else if (op === 3) {
          // Amend or void an active expense ONLY if post-change passes PENDING_SETTLEMENT_CONFLICT guard
          const active = expenses.filter((e) => e.status === "active");
          if (active.length > 0) {
            const target = active[randomInt(rand, 0, active.length - 1)]!;
            const isVoid = rand() < 0.5;
            const prevStatus = target.status;
            target.status = isVoid ? "voided" : "superseded";
            const candidateNew: LedgerExpenseRecord | null = isVoid
              ? null
              : {
                  id: `e-${seq}`,
                  paidBy: memberIds[randomInt(rand, 0, memberIds.length - 1)]!,
                  amount: randomBigIntInRange(rand, 1n, 1_500_000n),
                  status: "active",
                  shares: [],
                };
            if (candidateNew) {
              candidateNew.shares = calculateExpenseShares({
                method: "equal",
                totalAmount: candidateNew.amount,
                participantIds: memberIds,
              }).map((s) => ({ userId: s.userId, shareAmount: s.shareAmount }));
              expenses.push(candidateNew);
            }

            const trialBalances = computeHouseholdBalances({
              memberIds,
              expenses,
              settlements,
            });
            if (hasPendingSettlementConflict(trialBalances)) {
              // Rollback seperti transaksi PostgreSQL
              target.status = prevStatus;
              if (candidateNew) expenses.pop();
            }
          }
        } else if (op === 4) {
          // Record settlement (pending or direct completed)
          const debtors = currentBalances.filter((b) => b.availableDebtToSettle > 0n);
          const creditors = currentBalances.filter((b) => b.availableCreditToReceive > 0n);
          if (debtors.length > 0 && creditors.length > 0) {
            const payer = debtors[randomInt(rand, 0, debtors.length - 1)]!;
            const payee = creditors[randomInt(rand, 0, creditors.length - 1)]!;
            const cap = computeSingleTransactionSettleableCap(payer, payee);
            if (
              cap > 0n &&
              !hasOpposingPendingSettlement(settlements, payer.userId, payee.userId)
            ) {
              const amount = randomBigIntInRange(rand, 1n, cap);
              settlements.push({
                id: `s-${seq}`,
                entryType: "payment",
                payerId: payer.userId,
                payeeId: payee.userId,
                amount,
                status: rand() < 0.6 ? "pending" : "completed",
              });
            }
          }
        } else if (op === 5) {
          // Confirm or cancel a pending settlement
          const pendings = settlements.filter((s) => s.status === "pending");
          if (pendings.length > 0) {
            const target = pendings[randomInt(rand, 0, pendings.length - 1)]!;
            if (rand() < 0.5) {
              target.status = "cancelled";
            } else {
              const payer = currentBalances.find((b) => b.userId === target.payerId)!;
              const payee = currentBalances.find((b) => b.userId === target.payeeId)!;
              if (-payer.confirmedBalance >= target.amount && payee.confirmedBalance >= target.amount) {
                target.status = "completed";
              }
            }
          }
        } else if (op === 6 || op === 7) {
          // Reverse a completed payment settlement ONLY if no pending conflict results
          const reversible = settlements.filter(
            (s) =>
              s.status === "completed" &&
              s.entryType === "payment" &&
              !reversedIds.has(s.id)
          );
          if (reversible.length > 0) {
            const orig = reversible[randomInt(rand, 0, reversible.length - 1)]!;
            const rev: LedgerSettlementRecord = {
              id: `r-${seq}`,
              entryType: "reversal",
              payerId: orig.payeeId,
              payeeId: orig.payerId,
              amount: orig.amount,
              status: "completed",
            };
            settlements.push(rev);
            const trial = computeHouseholdBalances({
              memberIds,
              expenses,
              settlements,
            });
            if (hasPendingSettlementConflict(trial)) {
              settlements.pop();
            } else {
              reversedIds.add(orig.id);
            }
          }
        }

        assertInvariants();
        totalOpsVerified += 1;
      }
    }

    expect(totalOpsVerified).toBe(1000);
  });

  it("9. FIN-15..FIN-17: Conditional Blocking for create_expense_with_shares vs pending settlements", () => {
    const memberIds = ["ani", "budi", "cici", "dodi"];
    const baseExpense: LedgerExpenseRecord = {
      id: "e-base",
      paidBy: "ani",
      amount: 200_000n,
      status: "active",
      shares: [
        { userId: "ani", shareAmount: 100_000n },
        { userId: "budi", shareAmount: 100_000n },
      ],
    };
    // Budi owes Ani Rp 100.000; pending reservation Budi -> Ani Rp 60.000 (available debt Rp 40.000)
    const pendingSettlement: LedgerSettlementRecord = {
      id: "s-pend",
      entryType: "payment",
      payerId: "budi",
      payeeId: "ani",
      amount: 60_000n,
      status: "pending",
    };

    // FIN-15: New expense unrelated to Ani/Budi pending reservation succeeds
    const unrelatedExpense: LedgerExpenseRecord = {
      id: "e-unrelated",
      paidBy: "cici",
      amount: 120_000n,
      status: "active",
      shares: [
        { userId: "cici", shareAmount: 60_000n },
        { userId: "dodi", shareAmount: 60_000n },
      ],
    };
    const fin15 = validateLedgerMutationAgainstPending({
      memberIds,
      expenses: [baseExpense, unrelatedExpense],
      settlements: [pendingSettlement],
    });
    expect(fin15.find((m) => m.userId === "budi")!.availableDebtToSettle).toBe(40_000n);
    expect(fin15.find((m) => m.userId === "cici")!.confirmedBalance).toBe(60_000n);
    expect(fin15.find((m) => m.userId === "dodi")!.confirmedBalance).toBe(-60_000n);

    // FIN-16: New expense reducing Budi's debt to Rp 60.000 (still >= Rp 60.000 pending) succeeds
    const reducingExpenseWithinBounds: LedgerExpenseRecord = {
      id: "e-reduce-ok",
      paidBy: "budi",
      amount: 80_000n,
      status: "active",
      shares: [
        { userId: "ani", shareAmount: 40_000n },
        { userId: "budi", shareAmount: 40_000n },
      ],
    };
    const fin16 = validateLedgerMutationAgainstPending({
      memberIds,
      expenses: [baseExpense, reducingExpenseWithinBounds],
      settlements: [pendingSettlement],
    });
    expect(fin16.find((m) => m.userId === "budi")!.confirmedBalance).toBe(-60_000n);
    expect(fin16.find((m) => m.userId === "budi")!.availableDebtToSettle).toBe(0n);
    expect(fin16.find((m) => m.userId === "ani")!.availableCreditToReceive).toBe(0n);

    // FIN-17a: New expense exceeding pending capacity by Rp 1 fails PENDING_SETTLEMENT_CONFLICT
    const exceedingByOneRupiah: LedgerExpenseRecord = {
      id: "e-exceed-1",
      paidBy: "budi",
      amount: 1n,
      status: "active",
      shares: [{ userId: "ani", shareAmount: 1n }],
    };
    expect(() =>
      validateLedgerMutationAgainstPending({
        memberIds,
        expenses: [baseExpense, reducingExpenseWithinBounds, exceedingByOneRupiah],
        settlements: [pendingSettlement],
      })
    ).toThrowError(expect.objectContaining({ code: "PENDING_SETTLEMENT_CONFLICT" }));

    // FIN-17b: New expense flipping balance polarity fails PENDING_SETTLEMENT_CONFLICT
    const polarityFlipExpense: LedgerExpenseRecord = {
      id: "e-flip",
      paidBy: "budi",
      amount: 280_000n,
      status: "active",
      shares: [
        { userId: "ani", shareAmount: 140_000n },
        { userId: "budi", shareAmount: 140_000n },
      ],
    };
    expect(() =>
      validateLedgerMutationAgainstPending({
        memberIds,
        expenses: [baseExpense, polarityFlipExpense],
        settlements: [pendingSettlement],
      })
    ).toThrowError(expect.objectContaining({ code: "PENDING_SETTLEMENT_CONFLICT" }));
  });
});
