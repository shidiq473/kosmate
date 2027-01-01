import { beforeEach, describe, expect, it } from "vitest";
import {
  extractHouseholdErrorCode,
  mapHouseholdDbError,
  mapOnboardingQueryError,
} from "@/features/households/errors";
import {
  computeHouseholdPayloadFingerprint,
  lookupCachedHouseholdCreation,
  rememberHouseholdCreation,
  resetHouseholdIdempotencyStateForTests,
  withUserHouseholdCreateLock,
} from "@/features/households/idempotency";
import {
  canonicalizeHouseholdPayload,
  createHouseholdActionSchema,
  createHouseholdSchema,
  extractHouseholdFieldErrors,
  householdIdParamSchema,
  serializeCanonicalHouseholdPayload,
} from "@/features/households/schemas";

beforeEach(() => {
  resetHouseholdIdempotencyStateForTests();
});

describe("household Zod validation schemas", () => {
  it("menormalisasi input, mengubah field opsional kosong menjadi null, dan mengabaikan field sistem/role", () => {
    const ok = createHouseholdSchema.safeParse({
      name: "  Kos Melati Putra  ",
      timezone: "Asia/Makassar",
      address: "   ",
      description: "",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      created_by: "attacker-user-id",
      role: "admin",
      status: "active",
    });

    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data).toEqual({
        name: "Kos Melati Putra",
        timezone: "Asia/Makassar",
        address: null,
        description: null,
        idempotencyKey: "11111111-1111-4111-8111-111111111111",
      });
    }
  });

  it("mewajibkan UUID idempotencyKey pada createHouseholdActionSchema", () => {
    const missing = createHouseholdActionSchema.safeParse({
      name: "Kos Melati",
      timezone: "Asia/Jakarta",
      address: "",
      description: "",
      idempotencyKey: "",
    });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      const errors = extractHouseholdFieldErrors(missing.error.issues);
      expect(errors.idempotencyKey).toBeDefined();
    }

    const ok = createHouseholdActionSchema.safeParse({
      name: "Kos Melati",
      timezone: "Asia/Jakarta",
      address: "",
      description: "",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
    });
    expect(ok.success).toBe(true);
  });

  it("menolak nama terlalu pendek/panjang, timezone non-IANA, dan field terlalu panjang", () => {
    const bad = createHouseholdSchema.safeParse({
      name: "K",
      timezone: "Mars/Olympus",
      address: "A".repeat(301),
      description: "D".repeat(501),
    });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      const errors = extractHouseholdFieldErrors(bad.error.issues);
      expect(errors.name).toBeDefined();
      expect(errors.timezone).toBeDefined();
      expect(errors.address).toBeDefined();
      expect(errors.description).toBeDefined();
    }

    expect(householdIdParamSchema.safeParse("not-a-uuid").success).toBe(false);
    expect(
      householdIdParamSchema.safeParse("11111111-1111-4111-8111-111111111111")
        .success
    ).toBe(true);
  });
});

describe("household canonical fingerprint & cache optimization", () => {
  it("menghasilkan SHA-256 hex yang identik persis dengan fungsi PostgreSQL 00009 (termasuk Unicode & newline)", () => {
    // Vektor diverifikasi langsung terhadap private.compute_household_payload_fingerprint di Postgres
    expect(
      computeHouseholdPayloadFingerprint({
        name: "  Kos   Melati  ",
        description: null,
        address: "",
        timezone: "Asia/Jakarta",
      })
    ).toBe("ced60c2322e68cf7fa2aa80320a5abc18cdca0ec68bf111ebf8f473af17ec7ea");

    expect(
      computeHouseholdPayloadFingerprint({
        name: "Kos Melati",
        description: null,
        address: null,
        timezone: "Asia/Jakarta",
      })
    ).toBe("ced60c2322e68cf7fa2aa80320a5abc18cdca0ec68bf111ebf8f473af17ec7ea");

    // Case-preserving: "kos melati" berbeda dari "Kos Melati"
    expect(
      computeHouseholdPayloadFingerprint({
        name: "kos melati",
        description: null,
        address: null,
        timezone: "Asia/Jakarta",
      })
    ).toBe("ebb500b100c513e8c8a7d45572db6a29c32a82392bd16a8e9a93c85b4ec2e6b7");

    // Emoji (code point 1 vs UTF-16 length 2) + real newline (E'Catatan\nBaris' di Postgres)
    expect(
      computeHouseholdPayloadFingerprint({
        name: "Kos 🌸",
        description: "Catatan\nBaris",
        address: "Jl. Merdeka",
        timezone: "Asia/Makassar",
      })
    ).toBe("fbca0fe6ace14a9ee15b5bb93204f6ec2b2bcb7d5eec69d48ae3982924ddb17a");

    expect(
      canonicalizeHouseholdPayload({
        name: "  Kos\tMelati ",
        timezone: "   ",
        address: "  ",
        description: "A\n\nB",
      })
    ).toEqual({
      name: "Kos Melati",
      timezone: "Asia/Jakarta",
      address: null,
      description: "A B",
    });

    expect(
      serializeCanonicalHouseholdPayload({
        name: "Kos Melati",
        timezone: "Asia/Jakarta",
      })
    ).toBe("v1|S10:Kos Melati;S12:Asia/Jakarta;N;N;");
  });

  it("menyerialkan eksekusi paralel per userId dan mendeteksi payload mismatch pada cache lokal", async () => {
    const order: string[] = [];
    const run = (label: string, delayMs: number) =>
      withUserHouseholdCreateLock("user-1", async () => {
        order.push(`start-${label}`);
        await new Promise((r) => setTimeout(r, delayMs));
        order.push(`end-${label}`);
        return label;
      });

    await Promise.all([run("A", 30), run("B", 5)]);
    expect(order).toEqual(["start-A", "end-A", "start-B", "end-B"]);

    const now = Date.now();
    const fp1 = computeHouseholdPayloadFingerprint({
      name: "Kos Melati",
      timezone: "Asia/Jakarta",
    });
    const fp2 = computeHouseholdPayloadFingerprint({
      name: "Kos Anggrek",
      timezone: "Asia/Jakarta",
    });

    rememberHouseholdCreation("user-1", "key-1", fp1, "hh-1", now);

    expect(lookupCachedHouseholdCreation("user-1", "key-1", fp1, now + 1000)).toEqual({
      kind: "hit",
      householdId: "hh-1",
    });
    expect(lookupCachedHouseholdCreation("user-1", "key-1", fp2, now + 1000)).toEqual({
      kind: "conflict",
    });
    expect(lookupCachedHouseholdCreation("user-2", "key-1", fp1, now + 1000)).toEqual({
      kind: "miss",
    });
    expect(
      lookupCachedHouseholdCreation("user-1", "key-1", fp1, now + 11 * 60_000)
    ).toEqual({ kind: "miss" });
  });
});

describe("household error mapping & sanitization", () => {
  it("memetakan error domain termasuk IDEMPOTENCY_KEY_CONFLICT & DUPLICATE_HOUSEHOLD_REQUEST", () => {
    expect(mapHouseholdDbError({ message: "INVALID_HOUSEHOLD_NAME" }, "create")).toMatch(
      /2 hingga 100/
    );
    expect(mapHouseholdDbError({ message: "INVALID_TIMEZONE" }, "create")).toMatch(
      /zona waktu/i
    );
    expect(mapHouseholdDbError({ message: "UNAUTHENTICATED" }, "create")).toMatch(
      /sesi/i
    );
    expect(
      mapHouseholdDbError({ message: "IDEMPOTENCY_KEY_CONFLICT" }, "create")
    ).toMatch(/berbeda/i);
    expect(
      extractHouseholdErrorCode({ message: "IDEMPOTENCY_KEY_CONFLICT" })
    ).toBe("IDEMPOTENCY_KEY_CONFLICT");
    expect(
      mapHouseholdDbError({ message: "DUPLICATE_HOUSEHOLD_REQUEST" }, "create")
    ).toMatch(/60 detik/i);
    expect(
      extractHouseholdErrorCode({ message: "DUPLICATE_HOUSEHOLD_REQUEST" })
    ).toBe("DUPLICATE_HOUSEHOLD_REQUEST");
    expect(mapHouseholdDbError({ code: "42501" }, "create")).toMatch(/izin/i);

    const scrubbed = mapHouseholdDbError(
      {
        code: "XX000",
        message: 'relation "public.households" crashed on host internal.db:5432',
        details: "stack-trace-secret",
      },
      "create"
    );
    expect(scrubbed).not.toMatch(/public\.households|internal\.db|5432|XX000|stack/i);

    expect(mapOnboardingQueryError("household_access_denied")).toMatch(
      /tidak terdaftar/i
    );
    expect(mapOnboardingQueryError("unknown")).toBeNull();
  });
});
