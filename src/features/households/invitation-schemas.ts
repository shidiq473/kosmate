import { z } from "zod";
import { householdIdParamSchema } from "./schemas";

export interface InvitationExpiryOption {
  hours: number;
  label: string;
}

export const DEFAULT_INVITATION_EXPIRY_HOURS = 168;

export const INVITATION_EXPIRY_OPTIONS: readonly InvitationExpiryOption[] = [
  { hours: 24, label: "24 jam" },
  { hours: 72, label: "3 hari" },
  { hours: 168, label: "7 hari (disarankan)" },
  { hours: 336, label: "14 hari" },
];

const INVITATION_TOKEN_REGEX = /^[A-Za-z0-9_-]{32,128}$/;
const INVITATION_CODE_REGEX = /^KM-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;

export function formatCodeForSchema(raw: string): string {
  const compact = raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
  if (compact.startsWith("KM") && compact.length === 14) {
    const body = compact.slice(2);
    return `KM-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
  }
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export const createInvitationSchema = z.object({
  householdId: householdIdParamSchema,
  role: z.enum(["member", "admin"], {
    error: "Pilih peran anggota yang valid.",
  }),
  invitedEmail: z
    .string()
    .trim()
    .transform((value) => (value === "" ? null : value.toLowerCase()))
    .refine(
      (value) =>
        value === null ||
        (value.length >= 5 &&
          value.length <= 254 &&
          z.email().safeParse(value).success),
      "Masukkan alamat email yang valid atau kosongkan."
    ),
  expiresInHours: z.coerce
    .number()
    .int("Masa berlaku undangan tidak valid.")
    .min(1, "Masa berlaku minimal 1 jam.")
    .max(720, "Masa berlaku maksimal 30 hari (720 jam)."),
});

export const revokeInvitationSchema = z.object({
  householdId: householdIdParamSchema,
  invitationId: z.uuid({
    error: "Identitas undangan tidak valid.",
  }),
});

export const invitationTokenSchema = z
  .string()
  .trim()
  .regex(INVITATION_TOKEN_REGEX, "Format tautan undangan tidak valid.");

export const invitationCodeSchema = z
  .string()
  .transform(formatCodeForSchema)
  .refine(
    (value) => INVITATION_CODE_REGEX.test(value),
    "Format kode undangan tidak valid. Contoh: KM-AB23-CD45-EF67."
  );

export const acceptInvitationFormSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("token"),
    value: invitationTokenSchema,
  }),
  z.object({
    mode: z.literal("code"),
    value: invitationCodeSchema,
  }),
]);

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type RevokeInvitationInput = z.infer<typeof revokeInvitationSchema>;
export type AcceptInvitationFormInput = z.infer<
  typeof acceptInvitationFormSchema
>;
