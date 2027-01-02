import { parseUserRupiahInput } from "@/domain";

export interface ExpenseDraftParticipantSignature {
  userId: string;
  included: boolean;
  customAmount?: string;
  percentage?: string;
}

export interface ExpenseDraftSignatureInput {
  householdId: string;
  title: string;
  amount: string;
  category: string;
  paidBy: string;
  expenseDate: string;
  splitMethod: string;
  notes: string;
  participants: readonly ExpenseDraftParticipantSignature[];
}

const ASCII_TRIM_REGEX = /^[\x20\t\n\r\f\v]+|[\x20\t\n\r\f\v]+$/g;

function asciiTrim(value: string): string {
  return value.replace(ASCII_TRIM_REGEX, "");
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function normalizeDraftAmount(raw: string, allowZero = false): string {
  try {
    return parseUserRupiahInput(raw, { allowZero });
  } catch {
    return `RAW:${asciiTrim(raw)}`;
  }
}

/**
 * Menghasilkan tanda tangan kanonikal sisi-klien untuk memutuskan apakah
 * `idempotencyKey` saat ini harus dipertahankan (retry identik) atau dirotasi
 * (payload berubah setelah percobaan submit sebelumnya).
 *
 * CATATAN: Ini BUKAN fingerprint keamanan database. PostgreSQL tetap menghitung
 * SHA-256 deterministik mandiri di dalam `private.compute_expense_payload_fingerprint`.
 */
export function serializeCanonicalExpenseDraftSignature(
  input: ExpenseDraftSignatureInput
): string {
  const normalizedTitle = asciiTrim(input.title);
  const normalizedNotes = asciiTrim(input.notes.replace(/\r\n?/g, "\n"));
  const normalizedAmount = normalizeDraftAmount(input.amount, false);

  const includedParticipants = input.participants
    .filter((p) => p.included)
    .map((p) => {
      const uid = asciiTrim(p.userId).toLowerCase();
      if (input.splitMethod === "custom") {
        return `${uid}:A=${normalizeDraftAmount(p.customAmount ?? "0", true)}`;
      }
      if (input.splitMethod === "percentage") {
        return `${uid}:P=${asciiTrim(p.percentage ?? "0").replace(",", ".")}`;
      }
      return `${uid}:EQ`;
    })
    .sort(compareAscii);

  return JSON.stringify([
    input.householdId.toLowerCase(),
    normalizedTitle,
    input.category,
    normalizedAmount,
    asciiTrim(input.paidBy).toLowerCase(),
    input.splitMethod,
    asciiTrim(input.expenseDate),
    normalizedNotes,
    includedParticipants,
  ]);
}

export interface ResolveExpenseIdempotencyKeyInput {
  currentKey: string;
  lastSubmittedSignature: string | null;
  nextDraftSignature: string;
  lastErrorCode: string | null;
  generateKey: () => string;
}

export function resolveNextExpenseIdempotencyKey(
  input: ResolveExpenseIdempotencyKeyInput
): { nextKey: string; resetLastSubmitted: boolean } {
  if (input.lastErrorCode === "IDEMPOTENCY_KEY_CONFLICT") {
    return { nextKey: input.generateKey(), resetLastSubmitted: true };
  }
  if (
    input.lastSubmittedSignature !== null &&
    input.nextDraftSignature !== input.lastSubmittedSignature
  ) {
    return { nextKey: input.generateKey(), resetLastSubmitted: true };
  }
  return { nextKey: input.currentKey, resetLastSubmitted: false };
}
