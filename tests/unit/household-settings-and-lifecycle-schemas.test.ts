import { describe, expect, it } from "vitest";
import {
  INITIAL_MEMBER_LIFECYCLE_STATE,
  INITIAL_UPDATE_HOUSEHOLD_SETTINGS_STATE,
  mapHouseholdLifecycleDbError,
  resolveScopedMemberLifecycleState,
  resolveScopedUpdateHouseholdSettingsState,
} from "@/features/households/lifecycle-errors";
import {
  deactivateOrLeaveMemberSchema,
  extractHouseholdSettingsFieldErrors,
  updateHouseholdSettingsSchema,
  updateMemberRoleSchema,
} from "@/features/households/lifecycle-schemas";

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "00000000-0000-4000-8000-000000000001";
const USER_B = "00000000-0000-4000-8000-000000000002";

describe("Phase 3C — Household settings & member lifecycle schemas and error mapping", () => {
  it("validates updateHouseholdSettingsSchema boundaries, timezones, empty->null transforms, and strips system fields", () => {
    const ok = updateHouseholdSettingsSchema.safeParse({
      householdId: HH_A,
      name: "  Kos Melati Baru  ",
      timezone: "Asia/Makassar",
      address: "   ",
      description: "  Catatan bersama  ",
      id: "forged-id",
      created_by: "forged-creator",
      created_at: "2020-01-01T00:00:00Z",
    });
    expect(ok.success).toBe(true);
    if (!ok.success) return;
    expect(ok.data).toEqual({
      householdId: HH_A,
      name: "Kos Melati Baru",
      timezone: "Asia/Makassar",
      address: null,
      description: "Catatan bersama",
    });
    expect("id" in ok.data).toBe(false);
    expect("created_by" in ok.data).toBe(false);
    expect("created_at" in ok.data).toBe(false);

    // Indonesian & general IANA timezones pass
    for (const tz of ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "UTC"]) {
      const r = updateHouseholdSettingsSchema.safeParse({
        householdId: HH_A,
        name: "Kos Test",
        timezone: tz,
        address: "",
        description: "",
      });
      expect(r.success, `tz=${tz}`).toBe(true);
    }

    // Invalid name, timezone, address length, description length
    const bad = updateHouseholdSettingsSchema.safeParse({
      householdId: HH_A,
      name: "A",
      timezone: "Mars/Olympus",
      address: "x".repeat(301),
      description: "d".repeat(501),
    });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      const fe = extractHouseholdSettingsFieldErrors(bad.error.issues);
      expect(fe.name).toBeTruthy();
      expect(fe.timezone).toBeTruthy();
      expect(fe.address).toBeTruthy();
      expect(fe.description).toBeTruthy();
    }

    // Over-max name rejected
    const longName = updateHouseholdSettingsSchema.safeParse({
      householdId: HH_A,
      name: "N".repeat(101),
      timezone: "Asia/Jakarta",
      address: "",
      description: "",
    });
    expect(longName.success).toBe(false);
  });

  it("validates updateMemberRoleSchema and deactivateOrLeaveMemberSchema", () => {
    expect(
      updateMemberRoleSchema.safeParse({
        householdId: HH_A,
        targetUserId: USER_B,
        newRole: "admin",
      }).success
    ).toBe(true);
    expect(
      updateMemberRoleSchema.safeParse({
        householdId: HH_A,
        targetUserId: USER_B,
        newRole: "owner",
      }).success
    ).toBe(false);
    expect(
      updateMemberRoleSchema.safeParse({
        householdId: "bad-id",
        targetUserId: USER_B,
        newRole: "member",
      }).success
    ).toBe(false);

    expect(
      deactivateOrLeaveMemberSchema.safeParse({
        householdId: HH_A,
        targetUserId: USER_A,
      }).success
    ).toBe(true);
    expect(
      deactivateOrLeaveMemberSchema.safeParse({
        householdId: HH_A,
        targetUserId: "not-a-uuid",
      }).success
    ).toBe(false);
  });

  it("maps all lifecycle DB errors to safe Indonesian messages without leaking SQL internals", () => {
    expect(
      mapHouseholdLifecycleDbError(
        { code: "P0001", message: "LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE" },
        "update_role"
      ).message
    ).toContain("Angkat anggota aktif lain");

    expect(
      mapHouseholdLifecycleDbError(
        { code: "P0001", message: "LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE" },
        "leave"
      ).message
    ).toContain("Admin terakhir tidak dapat keluar");

    expect(
      mapHouseholdLifecycleDbError(
        { code: "P0001", message: "NON_ZERO_BALANCE_OR_PENDING" },
        "deactivate"
      ).message
    ).toContain("Rp 0");

    expect(
      mapHouseholdLifecycleDbError(
        { code: "P0001", message: "FORBIDDEN_NOT_ADMIN" },
        "update_settings"
      ).message
    ).toContain("Hanya Admin aktif");

    expect(
      mapHouseholdLifecycleDbError(
        { code: "P0001", message: "INVALID_TIMEZONE" },
        "update_settings"
      ).fieldErrors?.timezone
    ).toBeTruthy();

    expect(
      mapHouseholdLifecycleDbError(
        { code: "42501", message: "permission denied for table households" },
        "update_settings"
      ).errorCode
    ).toBe("FORBIDDEN_NOT_ADMIN");

    const unknown = mapHouseholdLifecycleDbError(
      { code: "XX000", message: "ERROR: secret public.household_members stack" },
      "deactivate"
    );
    expect(unknown.errorCode).toBe("INTERNAL_ERROR");
    expect(unknown.message).not.toContain("public.household_members");
    expect(unknown.message).not.toContain("XX000");
  });

  it("scopes settings and member lifecycle action states to householdId and targetUserId", () => {
    const settingsState = {
      status: "success" as const,
      householdId: HH_A,
      errorCode: null,
      message: "Tersimpan",
      fieldErrors: {},
      updatedAt: "2027-01-02T00:00:00Z",
    };
    expect(
      resolveScopedUpdateHouseholdSettingsState(settingsState, HH_A)
    ).toEqual(settingsState);
    expect(
      resolveScopedUpdateHouseholdSettingsState(settingsState, HH_B)
    ).toEqual(INITIAL_UPDATE_HOUSEHOLD_SETTINGS_STATE);

    const memberState = {
      status: "error" as const,
      householdId: HH_A,
      targetUserId: USER_A,
      operation: "leave" as const,
      errorCode: "NON_ZERO_BALANCE_OR_PENDING",
      message: "Saldo belum Rp 0",
    };
    expect(
      resolveScopedMemberLifecycleState(memberState, HH_A, USER_A)
    ).toEqual(memberState);
    expect(
      resolveScopedMemberLifecycleState(memberState, HH_B, USER_A)
    ).toEqual(INITIAL_MEMBER_LIFECYCLE_STATE);
    expect(
      resolveScopedMemberLifecycleState(memberState, HH_A, USER_B)
    ).toEqual(INITIAL_MEMBER_LIFECYCLE_STATE);
  });
});
