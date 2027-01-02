import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalizeExpenseSharesFpTs,
  computeExpensePayloadFingerprintTs,
  encodeExpenseFpTextTs,
} from "../helpers/expense-fingerprint-reference";

const HH_ID = "11111111-1111-4111-8111-111111111111";
const USER_A = "22222222-2222-4222-8222-222222222222";
const USER_B = "33333333-3333-4333-8333-333333333333";

describe("Expense Idempotency Fingerprint Reference (DB-GAP-01)", () => {
  it("matches PostgreSQL code-point length and UTF-8 SHA-256 vector for emoji", () => {
    const encoded = encodeExpenseFpTextTs("Makan 🍜");
    expect(encoded).toBe("S7:Makan 🍜;");
    const digest = createHash("sha256")
      .update(`expense:v1|${encoded}`, "utf8")
      .digest("hex");
    expect(digest).toBe(
      "b988bf5890acae37963260c1374df62b50384d35ea4c54ff3086ff2196211b21"
    );
  });

  it("is invariant under non-semantic JSON/whitespace/UUID/integer variations", () => {
    const base = computeExpensePayloadFingerprintTs({
      householdId: HH_ID,
      title: "Galon & Token",
      category: "gas_water",
      amount: 100_000n,
      paidBy: USER_A,
      splitMethod: "equal",
      expenseDate: "2027-01-02",
      notes: "Baris 1\nBaris 2",
      shares: [
        { user_id: USER_A, share_amount: "50000" },
        { user_id: USER_B, share_amount: "50000" },
      ],
    });

    const variant = computeExpensePayloadFingerprintTs({
      householdId: HH_ID.toUpperCase(),
      title: " \t Galon & Token \r\n ",
      category: "gas_water",
      amount: 100_000,
      paidBy: USER_A.toUpperCase(),
      splitMethod: "equal",
      expenseDate: "2027-01-02",
      notes: "  Baris 1\r\nBaris 2 \t\r ",
      shares: [
        { share_amount: 50_000, user_id: `  ${USER_B.toUpperCase()} `, percentage_bps: null },
        { percentage_bps: null, share_amount: "00050000", user_id: USER_A },
      ],
    });

    expect(variant).toBe(base);
    expect(variant).toMatch(/^[a-f0-9]{64}$/);
  });

  it("distinguishes semantic differences including NBSP, delimiters, 0 vs null bps, and ±Rp 1", () => {
    const base = {
      householdId: HH_ID,
      title: "a;b:c|d",
      category: "groceries",
      amount: 100_000n,
      paidBy: USER_A,
      splitMethod: "percentage",
      expenseDate: "2027-01-02",
      notes: null,
      shares: [
        { user_id: USER_A, share_amount: "50000", percentage_bps: 5000 },
        { user_id: USER_B, share_amount: "50000", percentage_bps: 5000 },
      ],
    };

    const baseHash = computeExpensePayloadFingerprintTs(base);
    const diffAmount = computeExpensePayloadFingerprintTs({
      ...base,
      amount: 100_001n,
    });
    const diffNotes = computeExpensePayloadFingerprintTs({
      ...base,
      notes: "\u00A0",
    });
    const diffBps = computeExpensePayloadFingerprintTs({
      ...base,
      shares: [
        { user_id: USER_A, share_amount: "50000", percentage_bps: 0 },
        { user_id: USER_B, share_amount: "50000", percentage_bps: null },
      ],
    });
    const diffDelimiter = computeExpensePayloadFingerprintTs({
      ...base,
      title: "a;b:c",
      category: "|dgroceries",
    });

    expect(diffAmount).not.toBe(baseHash);
    expect(diffNotes).not.toBe(baseHash);
    expect(diffBps).not.toBe(baseHash);
    expect(diffDelimiter).not.toBe(baseHash);
  });

  it("canonicalizes malformed shares safely without throwing", () => {
    expect(canonicalizeExpenseSharesFpTs(null)).toBe("J_NULL;");
    expect(canonicalizeExpenseSharesFpTs([])).toBe("A0:[];");
    expect(canonicalizeExpenseSharesFpTs({})).toBe("J_object:S2:{};");
    expect(canonicalizeExpenseSharesFpTs([123])).toBe("A1:[E_number:S3:123;];");
    expect(
      canonicalizeExpenseSharesFpTs([{ user_id: "not-a-uuid", share_amount: "-5" }])
    ).toContain("U_ERR:string:");
  });
});
