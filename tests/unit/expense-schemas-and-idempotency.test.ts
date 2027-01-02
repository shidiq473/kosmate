import { describe, expect, it } from "vitest";
import { DomainError } from "@/domain";
import {
  mapExpenseDbError,
  resolveScopedExpenseFormState,
  resolveScopedVoidExpenseState,
  INITIAL_EXPENSE_FORM_STATE,
  INITIAL_VOID_EXPENSE_STATE,
} from "@/features/expenses/errors";
import {
  resolveNextExpenseIdempotencyKey,
  serializeCanonicalExpenseDraftSignature,
} from "@/features/expenses/idempotency";
import {
  parseAndValidateExpenseMutationInput,
  parseExpenseListFilters,
  sanitizeExpenseSearchQuery,
  voidExpenseSchema,
} from "@/features/expenses/schemas";

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const EXP_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const KEY_1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY_2 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const USER_A = "00000000-0000-4000-8000-000000000001";
const USER_B = "00000000-0000-4000-8000-000000000002";
const USER_C = "00000000-0000-4000-8000-000000000003";
const USER_FOREIGN = "00000000-0000-4000-8000-000000000099";

const ACTIVE_IDS = new Set([USER_A, USER_B, USER_C]);
const FIXED_NOW = new Date("2027-01-02T05:00:00Z"); // 2027-01-02 WIB

describe("Phase 3A — Expense schemas, validation, idempotency & error mapping", () => {
  it("validates equal, custom, and percentage (Hamilton) splits accurately in bigint", () => {
    const equalRes = parseAndValidateExpenseMutationInput(
      {
        householdId: HH_A,
        idempotencyKey: KEY_1,
        title: "  Token Listrik  ",
        amount: "100.000",
        category: "utilities",
        paidBy: USER_A,
        expenseDate: "2027-01-02",
        splitMethod: "equal",
        notes: "Baris 1\r\nBaris 2",
        sharesPayload: JSON.stringify([
          { userId: USER_C, included: true },
          { userId: USER_A, included: true },
          { userId: USER_B, included: true },
        ]),
      },
      { mode: "create", householdTimezone: "Asia/Jakarta", activeMemberIds: ACTIVE_IDS, now: FIXED_NOW }
    );
    expect(equalRes.ok).toBe(true);
    if (!equalRes.ok) return;
    expect(equalRes.data.title).toBe("Token Listrik");
    expect(equalRes.data.amount).toBe(100_000n);
    expect(equalRes.data.notes).toBe("Baris 1\nBaris 2");
    expect(equalRes.data.shares).toEqual([
      { userId: USER_A, shareAmount: 33_334n, percentageBps: null },
      { userId: USER_B, shareAmount: 33_333n, percentageBps: null },
      { userId: USER_C, shareAmount: 33_333n, percentageBps: null },
    ]);

    const customRes = parseAndValidateExpenseMutationInput(
      {
        householdId: HH_A,
        idempotencyKey: KEY_1,
        title: "Belanja Pasar",
        amount: "Rp 50.000.000",
        category: "groceries",
        paidBy: USER_B,
        expenseDate: "2027-01-03", // H+1 allowed
        splitMethod: "custom",
        notes: "",
        sharesPayload: JSON.stringify([
          { userId: USER_A, included: true, customAmount: "30.000.000" },
          { userId: USER_B, included: true, customAmount: "20000000" },
          { userId: USER_C, included: false, customAmount: "999" },
        ]),
      },
      { mode: "create", householdTimezone: "Asia/Jakarta", activeMemberIds: ACTIVE_IDS, now: FIXED_NOW }
    );
    expect(customRes.ok).toBe(true);
    if (!customRes.ok) return;
    expect(customRes.data.amount).toBe(50_000_000n);
    expect(customRes.data.notes).toBeNull();
    expect(customRes.data.shares).toHaveLength(2);

    const pctRes = parseAndValidateExpenseMutationInput(
      {
        householdId: HH_A,
        idempotencyKey: KEY_1,
        title: "WiFi Kos",
        amount: "10000",
        category: "internet",
        paidBy: USER_A,
        expenseDate: "2027-01-02",
        splitMethod: "percentage",
        sharesPayload: JSON.stringify([
          { userId: USER_A, included: true, percentage: "33.33" },
          { userId: USER_B, included: true, percentage: "33,33" },
          { userId: USER_C, included: true, percentage: "33.34" },
        ]),
      },
      { mode: "create", householdTimezone: "Asia/Jakarta", activeMemberIds: ACTIVE_IDS, now: FIXED_NOW }
    );
    expect(pctRes.ok).toBe(true);
    if (!pctRes.ok) return;
    expect(pctRes.data.shares).toEqual([
      { userId: USER_A, shareAmount: 3333n, percentageBps: 3333n },
      { userId: USER_B, shareAmount: 3333n, percentageBps: 3333n },
      { userId: USER_C, shareAmount: 3334n, percentageBps: 3334n },
    ]);
  });

  it("rejects boundary violations, decimals, split mismatches, inactive/foreign members, and future dates", () => {
    const base = {
      householdId: HH_A,
      idempotencyKey: KEY_1,
      title: "Uji Validasi",
      amount: "10000",
      category: "other",
      paidBy: USER_A,
      expenseDate: "2027-01-02",
      splitMethod: "equal",
      sharesPayload: JSON.stringify([{ userId: USER_A, included: true }]),
    };
    const opts = {
      mode: "create" as const,
      householdTimezone: "Asia/Jakarta",
      activeMemberIds: ACTIVE_IDS,
      now: FIXED_NOW,
    };

    // Rp 0, negative, > Rp 50M, decimal
    for (const badAmount of ["0", "-1000", "50000001", "1000.50"]) {
      const res = parseAndValidateExpenseMutationInput({ ...base, amount: badAmount }, opts);
      expect(res.ok, `amount=${badAmount}`).toBe(false);
      if (!res.ok) expect(res.fieldErrors.amount).toBeTruthy();
    }

    // Rp 1 boundary passes
    expect(parseAndValidateExpenseMutationInput({ ...base, amount: "1" }, opts).ok).toBe(true);

    // Date > H+1 rejected
    const futureRes = parseAndValidateExpenseMutationInput(
      { ...base, expenseDate: "2027-01-04" },
      opts
    );
    expect(futureRes.ok).toBe(false);
    if (!futureRes.ok) expect(futureRes.fieldErrors.expenseDate).toBeTruthy();

    // Custom ±Rp 1 mismatch rejected
    const customMismatch = parseAndValidateExpenseMutationInput(
      {
        ...base,
        splitMethod: "custom",
        sharesPayload: JSON.stringify([
          { userId: USER_A, included: true, customAmount: "5000" },
          { userId: USER_B, included: true, customAmount: "4999" },
        ]),
      },
      opts
    );
    expect(customMismatch.ok).toBe(false);
    if (!customMismatch.ok) expect(customMismatch.fieldErrors.shares).toContain("1");

    // Percentage != 100.00% rejected
    const pctMismatch = parseAndValidateExpenseMutationInput(
      {
        ...base,
        splitMethod: "percentage",
        sharesPayload: JSON.stringify([
          { userId: USER_A, included: true, percentage: "50" },
          { userId: USER_B, included: true, percentage: "49.99" },
        ]),
      },
      opts
    );
    expect(pctMismatch.ok).toBe(false);
    if (!pctMismatch.ok) expect(pctMismatch.fieldErrors.shares).toContain("100");

    // Foreign / inactive payer & participant rejected
    const badPayer = parseAndValidateExpenseMutationInput({ ...base, paidBy: USER_FOREIGN }, opts);
    expect(badPayer.ok).toBe(false);
    if (!badPayer.ok) expect(badPayer.fieldErrors.paidBy).toBeTruthy();

    const badParticipant = parseAndValidateExpenseMutationInput(
      {
        ...base,
        sharesPayload: JSON.stringify([{ userId: USER_FOREIGN, included: true }]),
      },
      opts
    );
    expect(badParticipant.ok).toBe(false);
    if (!badParticipant.ok) expect(badParticipant.fieldErrors.shares).toBeTruthy();

    // Amend reason required 3..500 chars
    const badAmend = parseAndValidateExpenseMutationInput(
      { ...base, expenseId: EXP_ID, amendReason: "ab" },
      { ...opts, mode: "amend" }
    );
    expect(badAmend.ok).toBe(false);
    if (!badAmend.ok) expect(badAmend.fieldErrors.amendReason).toBeTruthy();

    // Void schema
    expect(voidExpenseSchema.safeParse({ householdId: HH_A, expenseId: EXP_ID, reason: "  " }).success).toBe(false);
    expect(voidExpenseSchema.safeParse({ householdId: HH_A, expenseId: EXP_ID, reason: "Salah catat" }).success).toBe(true);
  });

  it("manages idempotency key lifecycle: preserves on identical retry, rotates on change or conflict", () => {
    const baseDraft = {
      householdId: HH_A,
      title: "Galon Air",
      amount: "20.000",
      category: "gas_water",
      paidBy: USER_A,
      expenseDate: "2027-01-02",
      splitMethod: "equal",
      notes: "Warung\r\ndepan",
      participants: [
        { userId: USER_B, included: true },
        { userId: USER_A, included: true },
      ],
    };
    const sigBase = serializeCanonicalExpenseDraftSignature(baseDraft);
    const sigSameNormalized = serializeCanonicalExpenseDraftSignature({
      ...baseDraft,
      title: "  Galon Air  ",
      amount: "20000",
      notes: "Warung\ndepan",
      participants: [
        { userId: USER_A, included: true },
        { userId: USER_B, included: true },
      ],
    });
    expect(sigSameNormalized).toBe(sigBase);

    const sigChanged = serializeCanonicalExpenseDraftSignature({
      ...baseDraft,
      amount: "21000",
    });
    expect(sigChanged).not.toBe(sigBase);

    // Retry identical payload -> keep key
    expect(
      resolveNextExpenseIdempotencyKey({
        currentKey: KEY_1,
        lastSubmittedSignature: sigBase,
        nextDraftSignature: sigSameNormalized,
        lastErrorCode: "TIMEOUT",
        generateKey: () => KEY_2,
      })
    ).toEqual({ nextKey: KEY_1, resetLastSubmitted: false });

    // Modified payload after submit -> rotate key
    expect(
      resolveNextExpenseIdempotencyKey({
        currentKey: KEY_1,
        lastSubmittedSignature: sigBase,
        nextDraftSignature: sigChanged,
        lastErrorCode: null,
        generateKey: () => KEY_2,
      })
    ).toEqual({ nextKey: KEY_2, resetLastSubmitted: true });

    // IDEMPOTENCY_KEY_CONFLICT -> rotate key
    expect(
      resolveNextExpenseIdempotencyKey({
        currentKey: KEY_1,
        lastSubmittedSignature: sigBase,
        nextDraftSignature: sigBase,
        lastErrorCode: "IDEMPOTENCY_KEY_CONFLICT",
        generateKey: () => KEY_2,
      })
    ).toEqual({ nextKey: KEY_2, resetLastSubmitted: true });
  });

  it("maps database & domain errors safely without leaking SQL details and sanitizes list filters", () => {
    const conflict = mapExpenseDbError(
      { code: "P0001", message: "PENDING_SETTLEMENT_CONFLICT" },
      "amend"
    );
    expect(conflict.errorCode).toBe("PENDING_SETTLEMENT_CONFLICT");
    expect(conflict.message).toContain("tidak dibatalkan otomatis");

    const idem = mapExpenseDbError(
      { code: "P0001", message: "IDEMPOTENCY_KEY_CONFLICT" },
      "create"
    );
    expect(idem.errorCode).toBe("IDEMPOTENCY_KEY_CONFLICT");

    const unknown = mapExpenseDbError(
      { code: "XX000", message: "relation private.expense_creation_idempotency secret" },
      "load"
    );
    expect(unknown.errorCode).toBe("INTERNAL_ERROR");
    expect(unknown.message).not.toContain("private.");
    expect(unknown.message).not.toContain("expense_creation_idempotency");

    const domainErr = mapExpenseDbError(
      new DomainError("SHARE_SUM_MISMATCH", "Selisih 1 Rupiah"),
      "create"
    );
    expect(domainErr.errorCode).toBe("SHARE_SUM_MISMATCH");
    expect(domainErr.fieldErrors?.shares).toContain("Selisih 1");

    // Scoped action state isolation across households
    const scopedState = {
      status: "error" as const,
      householdId: HH_A,
      expenseId: EXP_ID,
      errorCode: "PENDING_SETTLEMENT_CONFLICT",
      message: "Konflik A",
      fieldErrors: {},
    };
    expect(resolveScopedExpenseFormState(scopedState, HH_A, EXP_ID)).toEqual(scopedState);
    expect(resolveScopedExpenseFormState(scopedState, HH_B, EXP_ID)).toEqual(
      INITIAL_EXPENSE_FORM_STATE
    );
    expect(resolveScopedVoidExpenseState(scopedState, HH_B, EXP_ID)).toEqual(
      INITIAL_VOID_EXPENSE_STATE
    );

    // Filter sanitization
    expect(sanitizeExpenseSearchQuery("Listrik %_\\ 100%")).toBe("Listrik  100");
    const parsed = parseExpenseListFilters({
      q: "  Air  ",
      category: "invalid_cat",
      payer: "not-a-uuid",
      status: "active",
      month: "2027-02",
      page: "9999",
    });
    expect(parsed).toEqual({
      q: "Air",
      category: "",
      payer: "",
      status: "active",
      from: "2027-02-01",
      to: "2027-02-28",
      page: 500,
      hasActiveFilters: true,
    });
  });
});
