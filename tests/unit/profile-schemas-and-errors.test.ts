import { describe, expect, it } from "vitest";
import { mapProfileDbError } from "@/features/profile/errors";
import {
  extractProfileFieldErrors,
  updateProfileIdentitySchema,
  updateProfilePrivacySchema,
} from "@/features/profile/schemas";

describe("profile Zod validation schemas", () => {
  it("menormalisasi nama tampilan, menolak panjang tidak valid, dan mengabaikan field sistem yang disisipkan", () => {
    const ok = updateProfileIdentitySchema.safeParse({
      fullName: "  Anisa Putri  ",
      id: "00000000-0000-4000-8000-000000000099",
      created_at: "2000-01-01T00:00:00Z",
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data).toEqual({ fullName: "Anisa Putri" });
    }

    const tooShort = updateProfileIdentitySchema.safeParse({ fullName: " A " });
    expect(tooShort.success).toBe(false);
    if (!tooShort.success) {
      expect(extractProfileFieldErrors(tooShort.error.issues).fullName).toMatch(
        /minimal 2/i
      );
    }

    const tooLong = updateProfileIdentitySchema.safeParse({
      fullName: "A".repeat(101),
    });
    expect(tooLong.success).toBe(false);
  });

  it("memvalidasi nomor telepon, info pembayaran, dan enum visibilitas sesuai database", () => {
    const emptyAllowed = updateProfilePrivacySchema.safeParse({
      phone: "   ",
      paymentInfo: "",
      phoneVisibility: "private",
      paymentInfoVisibility: "household_active",
    });
    expect(emptyAllowed.success).toBe(true);
    if (emptyAllowed.success) {
      expect(emptyAllowed.data.phone).toBeNull();
      expect(emptyAllowed.data.paymentInfo).toBeNull();
    }

    const validIndonesian = updateProfilePrivacySchema.safeParse({
      phone: " +62 812-3456-7890 ",
      paymentInfo: " BCA 1234567890 a.n. Anisa Putri ",
      phoneVisibility: "household_active",
      paymentInfoVisibility: "counterparties_only",
    });
    expect(validIndonesian.success).toBe(true);
    if (validIndonesian.success) {
      expect(validIndonesian.data.phone).toBe("+62 812-3456-7890");
      expect(validIndonesian.data.paymentInfo).toBe(
        "BCA 1234567890 a.n. Anisa Putri"
      );
    }

    const badPhone = updateProfilePrivacySchema.safeParse({
      phone: "<script>12345678</script>",
      paymentInfo: "",
      phoneVisibility: "private",
      paymentInfoVisibility: "private",
    });
    expect(badPhone.success).toBe(false);

    const shortDigits = updateProfilePrivacySchema.safeParse({
      phone: "081-23",
      paymentInfo: "",
      phoneVisibility: "private",
      paymentInfoVisibility: "private",
    });
    expect(shortDigits.success).toBe(false);

    const tooLongPayment = updateProfilePrivacySchema.safeParse({
      phone: "",
      paymentInfo: "B".repeat(201),
      phoneVisibility: "private",
      paymentInfoVisibility: "private",
    });
    expect(tooLongPayment.success).toBe(false);

    const invalidEnum = updateProfilePrivacySchema.safeParse({
      phone: "",
      paymentInfo: "",
      phoneVisibility: "public_internet",
      paymentInfoVisibility: "everyone",
    });
    expect(invalidEnum.success).toBe(false);
    if (!invalidEnum.success) {
      const errors = extractProfileFieldErrors(invalidEnum.error.issues);
      expect(errors.phoneVisibility).toBeDefined();
      expect(errors.paymentInfoVisibility).toBeDefined();
    }
  });
});

describe("profile database error sanitization", () => {
  it("memetakan kode domain & privilege secara aman tanpa membocorkan detail SQL/tabel internal", () => {
    expect(
      mapProfileDbError({ message: "INVALID_PROFILE_NAME" }, "identity")
    ).toMatch(/2 hingga 100/);

    expect(
      mapProfileDbError({ message: "INVALID_PHONE_FORMAT" }, "privacy")
    ).toMatch(/nomor telepon/i);

    expect(
      mapProfileDbError({ message: "IMMUTABLE_PROFILE_SYSTEM_FIELDS" }, "identity")
    ).toMatch(/kolom sistem/i);

    expect(mapProfileDbError({ code: "42501", message: "permission denied for table profiles" }, "identity")).toMatch(
      /tidak memiliki izin/i
    );

    const scrubbed = mapProfileDbError(
      {
        code: "XX000",
        message:
          'ERROR: relation "public.profile_sensitive_details" crashed on host db.internal:5432',
        details: "secret-stack-trace",
      },
      "privacy"
    );
    expect(scrubbed).not.toMatch(/profile_sensitive_details|db\.internal|5432|XX000|stack/i);
    expect(scrubbed).toMatch(/gagal disimpan/i);
  });
});
