import { parseUserRupiahInput } from "@/domain";

export interface SettlementDraftSignatureInput {
  householdId: string;
  payerId: string;
  payeeId: string;
  amount: string;
  paymentDate: string;
  paymentMethod: string;
  notes: string;
}

export interface ReversalDraftSignatureInput {
  householdId: string;
  settlementId: string;
  reason: string;
}

const ASCII_TRIM_REGEX = /^[\x20\t\n\r\f\v]+|[\x20\t\n\r\f\v]+$/g;

function asciiTrim(value: string): string {
  return value.replace(ASCII_TRIM_REGEX, "");
}

function normalizeDraftAmount(raw: string): string {
  try {
    return parseUserRupiahInput(raw, { allowZero: false });
  } catch {
    return `RAW:${asciiTrim(raw)}`;
  }
}

export function serializeCanonicalSettlementDraftSignature(
  input: SettlementDraftSignatureInput
): string {
  return JSON.stringify([
    input.householdId.toLowerCase(),
    asciiTrim(input.payerId).toLowerCase(),
    asciiTrim(input.payeeId).toLowerCase(),
    normalizeDraftAmount(input.amount),
    asciiTrim(input.paymentDate),
    asciiTrim(input.paymentMethod),
    asciiTrim(input.notes.replace(/\r\n?/g, "\n")),
  ]);
}

export function serializeCanonicalReversalDraftSignature(
  input: ReversalDraftSignatureInput
): string {
  return JSON.stringify([
    input.householdId.toLowerCase(),
    asciiTrim(input.settlementId).toLowerCase(),
    asciiTrim(input.reason.replace(/\r\n?/g, "\n")),
  ]);
}

export function resolveNextSettlementIdempotencyKey(input: {
  currentKey: string;
  lastSubmittedSignature: string | null;
  nextDraftSignature: string;
  lastErrorCode: string | null;
  generateKey: () => string;
}): { nextKey: string; resetLastSubmitted: boolean } {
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
