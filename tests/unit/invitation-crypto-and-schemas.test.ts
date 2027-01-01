import { describe, expect, it } from "vitest";
import {
  generateInvitationSecrets,
  hashInvitationCode,
  hashInvitationToken,
  normalizeInvitationCodeInput,
} from "@/features/households/invitation-crypto";
import {
  deriveEffectiveInvitationStatus,
  mapInvitationDbError,
} from "@/features/households/invitation-errors";
import {
  acceptInvitationFormSchema,
  createInvitationSchema,
  invitationCodeSchema,
  invitationTokenSchema,
  revokeInvitationSchema,
} from "@/features/households/invitation-schemas";

describe("invitation crypto & hashing", () => {
  it("membangkitkan token CSPRNG 256-bit, kode KM-XXXX-XXXX-XXXX 60-bit, hint termask, dan hash SHA-256 konsisten", () => {
    const s1 = generateInvitationSecrets("https://kosmate.app/");
    const s2 = generateInvitationSecrets("https://kosmate.app");

    expect(s1.rawToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s1.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(s1.rawCode).toMatch(
      /^KM-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/
    );
    expect(s1.codeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(s1.codeHash).not.toBe(s1.tokenHash);
    expect(s1.codeHint).toMatch(/^KM-[A-Z2-9]{2}••-••••-••[A-Z2-9]{2}$/);
    expect(s1.codeHint.length).toBe(17);
    expect(s1.inviteLink).toBe(
      `https://kosmate.app/join?token=${encodeURIComponent(s1.rawToken)}`
    );

    // Distinct secrets across calls
    expect(s1.rawToken).not.toBe(s2.rawToken);
    expect(s1.rawCode).not.toBe(s2.rawCode);

    // Hash consistency across whitespace / case / hyphenless input
    expect(hashInvitationToken(`  ${s1.rawToken}  `)).toBe(s1.tokenHash);
    expect(hashInvitationCode(s1.rawCode.toLowerCase())).toBe(s1.codeHash);
    expect(hashInvitationCode(s1.rawCode.replaceAll("-", "").toLowerCase())).toBe(
      s1.codeHash
    );
    expect(normalizeInvitationCodeInput("  km ab23cd45 ef67  ")).toBe(
      "KM-AB23-CD45-EF67"
    );
  });
});

describe("invitation Zod validation schemas", () => {
  it("memvalidasi pembuatan undangan, menormalisasi email kosong menjadi null, dan menolak nilai di luar batas", () => {
    const ok = createInvitationSchema.safeParse({
      householdId: "11111111-1111-4111-8111-111111111111",
      role: "member",
      invitedEmail: "   ",
      expiresInHours: "168",
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.invitedEmail).toBeNull();
      expect(ok.data.expiresInHours).toBe(168);
    }

    const okEmail = createInvitationSchema.safeParse({
      householdId: "11111111-1111-4111-8111-111111111111",
      role: "admin",
      invitedEmail: "  Teman@KosMate.Test ",
      expiresInHours: 72,
    });
    expect(okEmail.success).toBe(true);
    if (okEmail.success) {
      expect(okEmail.data.invitedEmail).toBe("teman@kosmate.test");
    }

    const bad = createInvitationSchema.safeParse({
      householdId: "bukan-uuid",
      role: "superadmin",
      invitedEmail: "bukan-email",
      expiresInHours: 999,
    });
    expect(bad.success).toBe(false);

    expect(
      revokeInvitationSchema.safeParse({
        householdId: "11111111-1111-4111-8111-111111111111",
        invitationId: "22222222-2222-4222-8222-222222222222",
      }).success
    ).toBe(true);
  });

  it("memvalidasi format token & kode undangan serta payload penerimaan", () => {
    expect(invitationTokenSchema.safeParse("short").success).toBe(false);
    expect(
      invitationTokenSchema.safeParse("a".repeat(43)).success
    ).toBe(true);
    expect(invitationCodeSchema.safeParse("KM-AB23-CD45-EF67").success).toBe(true);
    expect(invitationCodeSchema.safeParse("kmab23cd45ef67").success).toBe(true);
    expect(invitationCodeSchema.safeParse("KM-0000-1111-IIII").success).toBe(false);
    expect(
      acceptInvitationFormSchema.safeParse({
        mode: "code",
        value: "km-ab23-cd45-ef67",
      }).success
    ).toBe(true);
  });
});

describe("invitation effective status & error scrubbing", () => {
  it("menghitung status efektif expired tanpa mengubah row database", () => {
    const now = Date.parse("2026-12-27T05:00:00Z");
    expect(
      deriveEffectiveInvitationStatus("pending", "2026-12-28T05:00:00Z", now)
    ).toBe("pending");
    expect(
      deriveEffectiveInvitationStatus("pending", "2026-12-27T04:59:59Z", now)
    ).toBe("expired");
    expect(
      deriveEffectiveInvitationStatus("accepted", "2026-12-20T00:00:00Z", now)
    ).toBe("accepted");
    expect(
      deriveEffectiveInvitationStatus("revoked", "2026-12-20T00:00:00Z", now)
    ).toBe("revoked");
  });

  it("memetakan seluruh kode domain dan menyaring detail internal serta token mentah", () => {
    expect(mapInvitationDbError({ message: "FORBIDDEN_ADMIN_ONLY" }, "create")).toMatch(
      /admin/i
    );
    expect(
      mapInvitationDbError({ message: "INVITEE_ALREADY_ACTIVE_MEMBER" }, "create")
    ).toMatch(/sudah terdaftar/i);
    expect(
      mapInvitationDbError({ message: "INVITATION_REVOKED (INVITATION_NOT_ACTIVE)" }, "accept")
    ).toMatch(/dicabut/i);
    expect(
      mapInvitationDbError({ message: "INVITATION_ALREADY_USED (INVITATION_NOT_ACTIVE)" }, "accept")
    ).toMatch(/sudah digunakan/i);
    expect(mapInvitationDbError({ message: "INVITATION_EXPIRED" }, "accept")).toMatch(
      /kedaluwarsa/i
    );
    expect(
      mapInvitationDbError({ message: "FORBIDDEN_EMAIL_MISMATCH" }, "accept")
    ).toMatch(/email lain/i);
    expect(
      mapInvitationDbError({ message: "ALREADY_HOUSEHOLD_MEMBER" }, "accept")
    ).toMatch(/sudah terdaftar/i);

    const scrubbed = mapInvitationDbError(
      {
        code: "XX000",
        message: "FATAL token_hash=deadbeef rawToken=SUPER_SECRET_RAW_TOKEN on household_invitations",
      },
      "accept"
    );
    expect(scrubbed).not.toMatch(/FATAL|deadbeef|SUPER_SECRET_RAW_TOKEN|household_invitations|XX000/i);
  });
});
