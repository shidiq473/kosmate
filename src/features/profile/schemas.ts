import { z } from "zod";
import {
  CONTACT_VISIBILITY_VALUES,
  PAYMENT_VISIBILITY_VALUES,
  PHONE_ALLOWED_CHARS_REGEX,
  PROFILE_FULL_NAME_MAX,
  PROFILE_FULL_NAME_MIN,
  PROFILE_PAYMENT_INFO_MAX,
  PROFILE_PHONE_MAX,
  PROFILE_PHONE_MIN,
} from "./constants";

export const updateProfileIdentitySchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(
      PROFILE_FULL_NAME_MIN,
      `Nama tampilan minimal ${PROFILE_FULL_NAME_MIN} karakter.`
    )
    .max(
      PROFILE_FULL_NAME_MAX,
      `Nama tampilan maksimal ${PROFILE_FULL_NAME_MAX} karakter.`
    ),
});

export const updateProfilePrivacySchema = z.object({
  phone: z
    .string()
    .trim()
    .max(
      PROFILE_PHONE_MAX,
      `Nomor telepon maksimal ${PROFILE_PHONE_MAX} karakter.`
    )
    .transform((value) => (value === "" ? null : value))
    .refine(
      (value) =>
        value === null ||
        (value.length >= PROFILE_PHONE_MIN &&
          PHONE_ALLOWED_CHARS_REGEX.test(value) &&
          value.replace(/[^0-9]/g, "").length >= PROFILE_PHONE_MIN),
      `Masukkan nomor telepon yang valid (${PROFILE_PHONE_MIN}–${PROFILE_PHONE_MAX} karakter, minimal ${PROFILE_PHONE_MIN} digit angka).`
    ),
  paymentInfo: z
    .string()
    .trim()
    .max(
      PROFILE_PAYMENT_INFO_MAX,
      `Informasi pembayaran maksimal ${PROFILE_PAYMENT_INFO_MAX} karakter.`
    )
    .transform((value) => (value === "" ? null : value)),
  phoneVisibility: z.enum(CONTACT_VISIBILITY_VALUES, {
    error: "Pilihan visibilitas nomor telepon tidak valid.",
  }),
  paymentInfoVisibility: z.enum(PAYMENT_VISIBILITY_VALUES, {
    error: "Pilihan visibilitas informasi pembayaran tidak valid.",
  }),
});

export function extractProfileFieldErrors(
  issues: readonly z.core.$ZodIssue[]
): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path[0];
    if (typeof key === "string" && !(key in fieldErrors)) {
      fieldErrors[key] = issue.message;
    }
  }
  return fieldErrors;
}

export type UpdateProfileIdentityInput = z.infer<
  typeof updateProfileIdentitySchema
>;
export type UpdateProfilePrivacyInput = z.infer<
  typeof updateProfilePrivacySchema
>;
