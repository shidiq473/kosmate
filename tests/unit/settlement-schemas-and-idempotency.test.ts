import { describe, expect, it } from "vitest";
import { DomainError } from "@/domain";
import {
  INITIAL_RECORD_SETTLEMENT_STATE,
  INITIAL_SETTLEMENT_MUTATION_STATE,
  mapSettlementDbError,
  resolveScopedRecordSettlementState,
  resolveScopedSettlementMutationState,
} from "@/features/settlements/errors";
import {
  resolveNextSettlementIdempotencyKey,
  serializeCanonicalReversalDraftSignature,
  serializeCanonicalSettlementDraftSignature,
} from "@/features/settlements/idempotency";
import {
  parseAndValidateRecordSettlementInput,
  parseSettlementHistoryFilters,
  previewSettlementPairValidation,
  reverseCompletedSettlementSchema,
  validateCancelPendingSettlementInput,
  validateRemindOrEscalateInput,
} from "@/features/settlements/schemas";

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const ST_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const KEY_1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY_2 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const USER_A = "00000000-0000-4000-8000-000000000001";
const USER_B = "00000000-0000-4000-8000-000000000002";
const USER_C = "00000000-0000-4000-8000-000000000003";
const USER_OUT = "00000000-0000-4000-8000-000000000099";

const ACTIVE_IDS = new Set([USER_A, USER_B, USER_C]);
const FIXED_NOW = new Date("2027-01-02T05:00:00Z");

describe("Phase 3B — Settlement schemas, idempotency lifecycle & error mapping", () => {
  it("validates record_settlement inputs, boundaries, self-settlement, actor, date, and text limits", () => {
    const ok = parseAndValidateRecordSettlementInput(
      {
        householdId: HH_A,
        idempotencyKey: KEY_1,
        payerId: USER_B,
        payeeId: USER_A,
        amount: "Rp 100.000",
        paymentDate: "2027-01-03", // H+1 allowed
        paymentMethod: " Transfer Bank ",
        notes: "Bukti\r\nTF",
      },
      {
        callerUserId: USER_B,
        householdTimezone: "Asia/Jakarta",
        activeMemberIds: ACTIVE_IDS,
        now: FIXED_NOW,
      }
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.data.amount).toBe(100_000n);
    expect(ok.data.paymentMethod).toBe("Transfer Bank");
    expect(ok.data.notes).toBe("Bukti\nTF");

    // Boundaries: Rp 1 & Rp 50M pass
    expect(
      parseAndValidateRecordSettlementInput(
        {
          householdId: HH_A,
          idempotencyKey: KEY_1,
          payerId: USER_B,
          payeeId: USER_A,
          amount: "1",
          paymentDate: "2027-01-02",
        },
        {
          callerUserId: USER_A,
          householdTimezone: "Asia/Jakarta",
          activeMemberIds: ACTIVE_IDS,
          now: FIXED_NOW,
        }
      ).ok
    ).toBe(true);

    // Invalid amounts
    for (const bad of ["0", "-500", "50000001", "100.50"]) {
      const r = parseAndValidateRecordSettlementInput(
        {
          householdId: HH_A,
          idempotencyKey: KEY_1,
          payerId: USER_B,
          payeeId: USER_A,
          amount: bad,
          paymentDate: "2027-01-02",
        },
        {
          callerUserId: USER_B,
          householdTimezone: "Asia/Jakarta",
          activeMemberIds: ACTIVE_IDS,
          now: FIXED_NOW,
        }
      );
      expect(r.ok, `amount=${bad}`).toBe(false);
    }

    // Self-settlement rejected
    const selfRes = parseAndValidateRecordSettlementInput(
      {
        householdId: HH_A,
        idempotencyKey: KEY_1,
        payerId: USER_A,
        payeeId: USER_A,
        amount: "10000",
        paymentDate: "2027-01-02",
      },
      {
        callerUserId: USER_A,
        householdTimezone: "Asia/Jakarta",
        activeMemberIds: ACTIVE_IDS,
        now: FIXED_NOW,
      }
    );
    expect(selfRes.ok).toBe(false);
    if (!selfRes.ok) expect(selfRes.errorCode).toBe("INVALID_SETTLEMENT_PARTIES");

    // 3rd-party caller rejected
    const thirdRes = parseAndValidateRecordSettlementInput(
      {
        householdId: HH_A,
        idempotencyKey: KEY_1,
        payerId: USER_B,
        payeeId: USER_A,
        amount: "10000",
        paymentDate: "2027-01-02",
      },
      {
        callerUserId: USER_C,
        householdTimezone: "Asia/Jakarta",
        activeMemberIds: ACTIVE_IDS,
        now: FIXED_NOW,
      }
    );
    expect(thirdRes.ok).toBe(false);
    if (!thirdRes.ok) expect(thirdRes.errorCode).toBe("FORBIDDEN_ACTOR");

    // Inactive/foreign party rejected
    const inactiveRes = parseAndValidateRecordSettlementInput(
      {
        householdId: HH_A,
        idempotencyKey: KEY_1,
        payerId: USER_OUT,
        payeeId: USER_A,
        amount: "10000",
        paymentDate: "2027-01-02",
      },
      {
        callerUserId: USER_A,
        householdTimezone: "Asia/Jakarta",
        activeMemberIds: ACTIVE_IDS,
        now: FIXED_NOW,
      }
    );
    expect(inactiveRes.ok).toBe(false);
    if (!inactiveRes.ok) expect(inactiveRes.errorCode).toBe("INVALID_SETTLEMENT_PARTIES");

    // Date > H+1, notes > 500, paymentMethod > 50 rejected
    const dateRes = parseAndValidateRecordSettlementInput(
      {
        householdId: HH_A,
        idempotencyKey: KEY_1,
        payerId: USER_B,
        payeeId: USER_A,
        amount: "10000",
        paymentDate: "2027-01-04",
        paymentMethod: "x".repeat(51),
        notes: "n".repeat(501),
      },
      {
        callerUserId: USER_B,
        householdTimezone: "Asia/Jakarta",
        activeMemberIds: ACTIVE_IDS,
        now: FIXED_NOW,
      }
    );
    expect(dateRes.ok).toBe(false);
    if (!dateRes.ok) {
      expect(dateRes.fieldErrors.paymentDate).toBeTruthy();
      expect(dateRes.fieldErrors.paymentMethod).toBeTruthy();
      expect(dateRes.fieldErrors.notes).toBeTruthy();
    }
  });

  it("enforces cancel, reverse, and remind/escalate reason rules accurately", () => {
    // Cancel: payer optional, empty ok; short non-empty rejected
    expect(
      validateCancelPendingSettlementInput(
        { householdId: HH_A, settlementId: ST_1, reason: "" },
        { isCallerPayer: true }
      ).ok
    ).toBe(true);
    expect(
      validateCancelPendingSettlementInput(
        { householdId: HH_A, settlementId: ST_1, reason: "ab" },
        { isCallerPayer: true }
      ).ok
    ).toBe(false);
    // Cancel: payee/admin required
    expect(
      validateCancelPendingSettlementInput(
        { householdId: HH_A, settlementId: ST_1, reason: "" },
        { isCallerPayer: false }
      ).ok
    ).toBe(false);
    expect(
      validateCancelPendingSettlementInput(
        { householdId: HH_A, settlementId: ST_1, reason: "Dana belum masuk" },
        { isCallerPayer: false }
      ).ok
    ).toBe(true);

    // Reverse requires UUID + reason 3..500
    expect(
      reverseCompletedSettlementSchema.safeParse({
        householdId: HH_A,
        settlementId: ST_1,
        idempotencyKey: KEY_1,
        reason: "ok",
      }).success
    ).toBe(false);
    expect(
      reverseCompletedSettlementSchema.safeParse({
        householdId: HH_A,
        settlementId: ST_1,
        idempotencyKey: KEY_1,
        reason: "Transfer dibatalkan bank",
      }).success
    ).toBe(true);

    // Remind vs escalate
    expect(
      validateRemindOrEscalateInput({
        householdId: HH_A,
        settlementId: ST_1,
        action: "remind",
      }).ok
    ).toBe(true);
    expect(
      validateRemindOrEscalateInput({
        householdId: HH_A,
        settlementId: ST_1,
        action: "escalate",
        note: "  ",
      }).ok
    ).toBe(false);
    expect(
      validateRemindOrEscalateInput({
        householdId: HH_A,
        settlementId: ST_1,
        action: "escalate",
        note: "Belum ada konfirmasi",
      }).ok
    ).toBe(true);
    expect(
      validateRemindOrEscalateInput({
        householdId: HH_A,
        settlementId: ST_1,
        action: "unknown",
      }).ok
    ).toBe(false);
  });

  it("handles previewSettlementPairValidation via src/domain engine", () => {
    const payer = {
      userId: USER_B,
      totalPaid: 0n,
      totalShare: 100_000n,
      totalCompletedOut: 0n,
      totalCompletedIn: 0n,
      confirmedBalance: -100_000n,
      pendingOut: 20_000n,
      pendingIn: 0n,
      projectedBalance: -80_000n,
      availableDebtToSettle: 80_000n,
      availableCreditToReceive: 0n,
      outstandingObligation: 80_000n,
    };
    const payee = {
      userId: USER_A,
      totalPaid: 100_000n,
      totalShare: 0n,
      totalCompletedOut: 0n,
      totalCompletedIn: 0n,
      confirmedBalance: 100_000n,
      pendingOut: 0n,
      pendingIn: 20_000n,
      projectedBalance: 80_000n,
      availableDebtToSettle: 0n,
      availableCreditToReceive: 80_000n,
      outstandingObligation: 0n,
    };
    expect(
      previewSettlementPairValidation({ payer, payee, rawAmount: "80.000" }).isValid
    ).toBe(true);
    const over = previewSettlementPairValidation({
      payer,
      payee,
      rawAmount: "80.001",
    });
    expect(over.isValid).toBe(false);
    expect(over.maxCap).toBe(80_000n);
  });

  it("manages settlement & reversal idempotency keys, error mapping, scoped states, and filters", () => {
    const base = {
      householdId: HH_A,
      payerId: USER_B,
      payeeId: USER_A,
      amount: "100.000",
      paymentDate: "2027-01-02",
      paymentMethod: "Transfer Bank",
      notes: "TF\r\nBCA",
    };
    const sig1 = serializeCanonicalSettlementDraftSignature(base);
    const sigSame = serializeCanonicalSettlementDraftSignature({
      ...base,
      amount: "100000",
      notes: "TF\nBCA",
    });
    expect(sigSame).toBe(sig1);
    const sigDiff = serializeCanonicalSettlementDraftSignature({
      ...base,
      amount: "90000",
    });
    expect(sigDiff).not.toBe(sig1);

    expect(
      resolveNextSettlementIdempotencyKey({
        currentKey: KEY_1,
        lastSubmittedSignature: sig1,
        nextDraftSignature: sigSame,
        lastErrorCode: "TIMEOUT",
        generateKey: () => KEY_2,
      })
    ).toEqual({ nextKey: KEY_1, resetLastSubmitted: false });

    expect(
      resolveNextSettlementIdempotencyKey({
        currentKey: KEY_1,
        lastSubmittedSignature: sig1,
        nextDraftSignature: sigDiff,
        lastErrorCode: null,
        generateKey: () => KEY_2,
      })
    ).toEqual({ nextKey: KEY_2, resetLastSubmitted: true });

    expect(
      resolveNextSettlementIdempotencyKey({
        currentKey: KEY_1,
        lastSubmittedSignature: sig1,
        nextDraftSignature: sig1,
        lastErrorCode: "IDEMPOTENCY_KEY_CONFLICT",
        generateKey: () => KEY_2,
      })
    ).toEqual({ nextKey: KEY_2, resetLastSubmitted: true });

    expect(
      serializeCanonicalReversalDraftSignature({
        householdId: HH_A,
        settlementId: ST_1,
        reason: "  Salah\r\nkonfirmasi  ",
      })
    ).toBe(
      serializeCanonicalReversalDraftSignature({
        householdId: HH_A,
        settlementId: ST_1,
        reason: "Salah\nkonfirmasi",
      })
    );

    // Error mapping (zero SQL leak)
    expect(
      mapSettlementDbError(
        { code: "P0001", message: "REMIND_RATE_LIMITED" },
        "remind"
      ).message
    ).toContain("24 jam");
    expect(
      mapSettlementDbError(
        { code: "P0001", message: "PENDING_SETTLEMENT_CONFLICT" },
        "reverse"
      ).message
    ).toContain("tidak dibatalkan otomatis");
    expect(
      mapSettlementDbError(
        new DomainError("INSUFFICIENT_SETTLEABLE_BALANCE", "Melebihi batas"),
        "record"
      ).errorCode
    ).toBe("INSUFFICIENT_SETTLEABLE_BALANCE");
    const safeUnknown = mapSettlementDbError(
      { code: "XX000", message: "internal relation public.settlements secret" },
      "load"
    );
    expect(safeUnknown.message).not.toContain("public.settlements");

    // Scoped states
    const recState = {
      status: "error" as const,
      householdId: HH_A,
      settlementId: ST_1,
      settlementStatus: null,
      replayed: false,
      errorCode: "INTERNAL_ERROR",
      message: "Err",
      fieldErrors: {},
    };
    expect(resolveScopedRecordSettlementState(recState, HH_B)).toEqual(
      INITIAL_RECORD_SETTLEMENT_STATE
    );
    const mutState = {
      status: "error" as const,
      householdId: HH_A,
      settlementId: ST_1,
      action: "confirm" as const,
      errorCode: "INTERNAL_ERROR",
      message: "Err",
      fieldErrors: {},
    };
    expect(resolveScopedSettlementMutationState(mutState, HH_B, ST_1)).toEqual(
      INITIAL_SETTLEMENT_MUTATION_STATE
    );

    // Filter sanitization
    expect(
      parseSettlementHistoryFilters({
        status: "reversed",
        member: "bad-uuid",
        month: "2027-02",
        page: "0",
      })
    ).toEqual({
      status: "reversed",
      member: "",
      from: "2027-02-01",
      to: "2027-02-28",
      page: 1,
      hasActiveFilters: true,
    });
  });
});
