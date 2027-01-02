/**
 * TypeScript reference mirror of PostgreSQL `private.compute_expense_payload_fingerprint`
 * from `supabase/migrations/00011_phase3_expense_idempotency.sql`.
 *
 * Strictly for test parity verification (`EXP-IDEM-14`). Application code MUST NOT
 * send client-computed fingerprints to the database.
 */
import { createHash } from "node:crypto";

const ASCII_TRIM_REGEX = /^[\x20\t\n\r\f\v]+|[\x20\t\n\r\f\v]+$/g;
const UUID_LOWER_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGITS_ONLY_REGEX = /^[0-9]+$/;

export interface ExpenseFingerprintInput {
  householdId: string | null;
  title: string | null;
  category: string | null;
  amount: bigint | string | number | null;
  paidBy: string | null;
  splitMethod: string | null;
  expenseDate: string | null;
  notes: string | null;
  shares: unknown;
}

function asciiTrim(value: string): string {
  return value.replace(ASCII_TRIM_REGEX, "");
}

function codePointLength(value: string): number {
  return Array.from(value).length;
}

function compareCodePoints(a: string, b: string): number {
  const aPoints = Array.from(a);
  const bPoints = Array.from(b);
  const minLen = Math.min(aPoints.length, bPoints.length);
  for (let i = 0; i < minLen; i++) {
    const aCode = aPoints[i]!.codePointAt(0)!;
    const bCode = bPoints[i]!.codePointAt(0)!;
    if (aCode !== bCode) {
      return aCode < bCode ? -1 : 1;
    }
  }
  return aPoints.length - bPoints.length;
}

function stripLeadingZeros(digits: string): string {
  const stripped = digits.replace(/^0+/, "");
  return stripped.length > 0 ? stripped : "0";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pgJsonbTypeof(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "object") return "object";
  if (typeof value === "string") return "string";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "null";
}

export function encodeExpenseFpTextTs(val: string | null | undefined): string {
  if (val === null || val === undefined) {
    return "N;";
  }
  return `S${codePointLength(val)}:${val};`;
}

export function canonicalizeExpenseSharesFpTs(shares: unknown): string {
  if (shares === null || shares === undefined) {
    return "J_NULL;";
  }

  if (!Array.isArray(shares)) {
    const t = pgJsonbTypeof(shares);
    return `J_${t}:${encodeExpenseFpTextTs(JSON.stringify(shares))}`;
  }

  if (shares.length === 0) {
    return "A0:[];";
  }

  const tokens = shares.map((elem) => {
    const isObj = isPlainObject(elem);
    const hasUserId = isObj && Object.prototype.hasOwnProperty.call(elem, "user_id");
    const rawUserId = hasUserId ? elem.user_id : undefined;
    const normalizedUserId =
      typeof rawUserId === "string"
        ? asciiTrim(rawUserId).toLowerCase()
        : null;
    const validUuid =
      normalizedUserId !== null && UUID_LOWER_REGEX.test(normalizedUserId);

    const sortUid = isObj && validUuid ? normalizedUserId : "~NON_OBJ";

    let itemToken: string;
    if (!isObj) {
      itemToken = `E_${pgJsonbTypeof(elem)}:${encodeExpenseFpTextTs(JSON.stringify(elem))}`;
    } else {
      let userToken: string;
      if (!hasUserId) {
        userToken = "U_MISSING;";
      } else if (validUuid) {
        userToken = `U${normalizedUserId};`;
      } else {
        userToken = `U_ERR:${pgJsonbTypeof(rawUserId)}:${encodeExpenseFpTextTs(JSON.stringify(rawUserId))}`;
      }

      const hasShareAmount = Object.prototype.hasOwnProperty.call(elem, "share_amount");
      const rawShareAmount = hasShareAmount ? elem.share_amount : undefined;
      let amountToken: string;
      if (!hasShareAmount) {
        amountToken = "A_MISSING;";
      } else if (
        (typeof rawShareAmount === "string" || typeof rawShareAmount === "number") &&
        DIGITS_ONLY_REGEX.test(String(rawShareAmount))
      ) {
        amountToken = `I${stripLeadingZeros(String(rawShareAmount))};`;
      } else {
        amountToken = `A_ERR:${pgJsonbTypeof(rawShareAmount)}:${encodeExpenseFpTextTs(JSON.stringify(rawShareAmount))}`;
      }

      const hasBps = Object.prototype.hasOwnProperty.call(elem, "percentage_bps");
      const rawBps = hasBps ? elem.percentage_bps : undefined;
      let bpsToken: string;
      if (!hasBps || rawBps === null || rawBps === undefined) {
        bpsToken = "N;";
      } else if (
        (typeof rawBps === "string" || typeof rawBps === "number") &&
        DIGITS_ONLY_REGEX.test(String(rawBps))
      ) {
        bpsToken = `I${stripLeadingZeros(String(rawBps))};`;
      } else {
        bpsToken = `B_ERR:${pgJsonbTypeof(rawBps)}:${encodeExpenseFpTextTs(JSON.stringify(rawBps))}`;
      }

      itemToken = `{${userToken}${amountToken}${bpsToken}}`;
    }

    return { sortUid, itemToken };
  });

  tokens.sort((a, b) => {
    const uidCmp = compareCodePoints(a.sortUid, b.sortUid);
    if (uidCmp !== 0) return uidCmp;
    return compareCodePoints(a.itemToken, b.itemToken);
  });

  return `A${shares.length}:[${tokens.map((t) => t.itemToken).join("")}];`;
}

export function buildExpenseFingerprintPreimageTs(
  input: ExpenseFingerprintInput
): string {
  const householdId = input.householdId ? input.householdId.toLowerCase() : null;
  const normalizedTitle = asciiTrim(input.title ?? "");
  const amountToken =
    input.amount === null || input.amount === undefined
      ? "N;"
      : `I${BigInt(input.amount).toString()};`;
  const paidBy = input.paidBy ? input.paidBy.toLowerCase() : null;
  const dateToken =
    input.expenseDate === null || input.expenseDate === undefined
      ? "N;"
      : `D${input.expenseDate};`;

  const rawNotes = (input.notes ?? "").replace(/\r\n?/g, "\n");
  const trimmedNotes = asciiTrim(rawNotes);
  const normalizedNotes = trimmedNotes === "" ? null : trimmedNotes;

  return (
    "expense:v1|" +
    encodeExpenseFpTextTs(householdId) +
    encodeExpenseFpTextTs(normalizedTitle) +
    encodeExpenseFpTextTs(input.category) +
    amountToken +
    encodeExpenseFpTextTs(paidBy) +
    encodeExpenseFpTextTs(input.splitMethod) +
    dateToken +
    encodeExpenseFpTextTs(normalizedNotes) +
    canonicalizeExpenseSharesFpTs(input.shares)
  );
}

export function computeExpensePayloadFingerprintTs(
  input: ExpenseFingerprintInput
): string {
  const preimage = buildExpenseFingerprintPreimageTs(input);
  return createHash("sha256").update(preimage, "utf8").digest("hex");
}
