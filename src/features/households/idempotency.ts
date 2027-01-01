import { createHash } from "node:crypto";
import {
  HOUSEHOLD_IDEMPOTENCY_MAX_ENTRIES,
  HOUSEHOLD_IDEMPOTENCY_TTL_MS,
} from "./constants";
import {
  serializeCanonicalHouseholdPayload,
  type HouseholdPayloadFields,
} from "./schemas";

interface CachedHouseholdCreation {
  householdId: string;
  payloadFingerprint: string;
  expiresAt: number;
}

const inFlightUserLocks = new Map<string, Promise<unknown>>();
const idempotencyCache = new Map<string, CachedHouseholdCreation>();

function cacheKey(userId: string, idempotencyKey: string): string {
  return `${userId}:${idempotencyKey}`;
}

function pruneExpiredEntries(nowMs: number): void {
  for (const [key, entry] of idempotencyCache.entries()) {
    if (entry.expiresAt <= nowMs) {
      idempotencyCache.delete(key);
    }
  }
  while (idempotencyCache.size >= HOUSEHOLD_IDEMPOTENCY_MAX_ENTRIES) {
    const oldestKey = idempotencyCache.keys().next().value;
    if (!oldestKey) break;
    idempotencyCache.delete(oldestKey);
  }
}

/**
 * Menghitung SHA-256 hex lowercase dari payload household yang dinormalisasi
 * secara deterministik (identik byte-for-byte dengan
 * `private.compute_household_payload_fingerprint` di PostgreSQL).
 */
export function computeHouseholdPayloadFingerprint(
  input: HouseholdPayloadFields
): string {
  const canonical = serializeCanonicalHouseholdPayload(input);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Optimasi serialisasi pembuatan household per userId di dalam proses yang sama.
 * BUKAN sumber kebenaran lintas-instance: sumber kebenaran adalah
 * `private.acquire_user_household_create_lock` di PostgreSQL.
 */
export async function withUserHouseholdCreateLock<T>(
  userId: string,
  operation: () => Promise<T>
): Promise<T> {
  const previous = inFlightUserLocks.get(userId) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const currentGate = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });

  const chained = previous.then(() => currentGate);
  inFlightUserLocks.set(userId, chained);

  await previous;
  try {
    return await operation();
  } finally {
    releaseCurrent();
    if (inFlightUserLocks.get(userId) === chained) {
      inFlightUserLocks.delete(userId);
    }
  }
}

export type CachedHouseholdLookup =
  | { kind: "miss" }
  | { kind: "hit"; householdId: string }
  | { kind: "conflict" };

/**
 * Optimasi cache lokal fingerprint-aware. Hanya mengembalikan hit bila
 * `payloadFingerprint` cocok persis; bila berbeda mengembalikan `conflict`.
 */
export function lookupCachedHouseholdCreation(
  userId: string,
  idempotencyKey: string | undefined,
  payloadFingerprint: string,
  nowMs: number = Date.now()
): CachedHouseholdLookup {
  if (!idempotencyKey) return { kind: "miss" };
  const key = cacheKey(userId, idempotencyKey);
  const entry = idempotencyCache.get(key);
  if (!entry) return { kind: "miss" };
  if (entry.expiresAt <= nowMs) {
    idempotencyCache.delete(key);
    return { kind: "miss" };
  }
  if (entry.payloadFingerprint !== payloadFingerprint) {
    return { kind: "conflict" };
  }
  return { kind: "hit", householdId: entry.householdId };
}

export function rememberHouseholdCreation(
  userId: string,
  idempotencyKey: string | undefined,
  payloadFingerprint: string,
  householdId: string,
  nowMs: number = Date.now()
): void {
  if (!idempotencyKey) return;
  pruneExpiredEntries(nowMs);
  idempotencyCache.set(cacheKey(userId, idempotencyKey), {
    householdId,
    payloadFingerprint,
    expiresAt: nowMs + HOUSEHOLD_IDEMPOTENCY_TTL_MS,
  });
}

export function resetHouseholdIdempotencyStateForTests(): void {
  inFlightUserLocks.clear();
  idempotencyCache.clear();
}
