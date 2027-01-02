import { z } from "zod";
import { isValidIanaTimezone } from "@/domain";
import {
  HOUSEHOLD_ADDRESS_MAX,
  HOUSEHOLD_DESCRIPTION_MAX,
  HOUSEHOLD_NAME_MAX,
  HOUSEHOLD_NAME_MIN,
  HOUSEHOLD_TIMEZONE_MAX,
  HOUSEHOLD_TIMEZONE_MIN,
} from "./constants";
import type { HouseholdSettingsFieldErrors } from "./lifecycle-errors";
import { householdIdParamSchema } from "./schemas";

const userIdParamSchema = z.uuid({
  error: "Identitas anggota tidak valid.",
});

export const updateHouseholdSettingsSchema = z.object({
  householdId: householdIdParamSchema,
  name: z
    .string()
    .trim()
    .min(
      HOUSEHOLD_NAME_MIN,
      `Nama kelompok kos minimal ${HOUSEHOLD_NAME_MIN} karakter.`
    )
    .max(
      HOUSEHOLD_NAME_MAX,
      `Nama kelompok kos maksimal ${HOUSEHOLD_NAME_MAX} karakter.`
    ),
  timezone: z
    .string()
    .trim()
    .min(HOUSEHOLD_TIMEZONE_MIN, "Zona waktu tidak valid.")
    .max(HOUSEHOLD_TIMEZONE_MAX, "Zona waktu terlalu panjang.")
    .refine(
      (tz) => isValidIanaTimezone(tz),
      "Pilih zona waktu IANA yang valid."
    ),
  address: z
    .string()
    .trim()
    .max(
      HOUSEHOLD_ADDRESS_MAX,
      `Alamat maksimal ${HOUSEHOLD_ADDRESS_MAX} karakter.`
    )
    .transform((value) => (value === "" ? null : value)),
  description: z
    .string()
    .trim()
    .max(
      HOUSEHOLD_DESCRIPTION_MAX,
      `Deskripsi maksimal ${HOUSEHOLD_DESCRIPTION_MAX} karakter.`
    )
    .transform((value) => (value === "" ? null : value)),
});

export const updateMemberRoleSchema = z.object({
  householdId: householdIdParamSchema,
  targetUserId: userIdParamSchema,
  newRole: z.enum(["admin", "member"], {
    error: "Peran anggota yang dipilih tidak valid.",
  }),
});

export const deactivateOrLeaveMemberSchema = z.object({
  householdId: householdIdParamSchema,
  targetUserId: userIdParamSchema,
});

export function extractHouseholdSettingsFieldErrors(
  issues: readonly z.core.$ZodIssue[]
): HouseholdSettingsFieldErrors {
  const fieldErrors: HouseholdSettingsFieldErrors = {};
  for (const issue of issues) {
    const key = issue.path[0];
    if (
      (key === "name" ||
        key === "timezone" ||
        key === "address" ||
        key === "description") &&
      !(key in fieldErrors)
    ) {
      fieldErrors[key] = issue.message;
    }
  }
  return fieldErrors;
}

export type UpdateHouseholdSettingsInput = z.infer<
  typeof updateHouseholdSettingsSchema
>;
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleSchema>;
export type DeactivateOrLeaveMemberInput = z.infer<
  typeof deactivateOrLeaveMemberSchema
>;
