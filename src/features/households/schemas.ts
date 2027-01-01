import { z } from "zod";
import { isValidIanaTimezone } from "@/domain";
import {
  DEFAULT_HOUSEHOLD_TIMEZONE,
  HOUSEHOLD_ADDRESS_MAX,
  HOUSEHOLD_DESCRIPTION_MAX,
  HOUSEHOLD_NAME_MAX,
  HOUSEHOLD_NAME_MIN,
  HOUSEHOLD_TIMEZONE_MAX,
  HOUSEHOLD_TIMEZONE_MIN,
  sanitizeHouseholdSubpath,
} from "./constants";

const ASCII_WHITESPACE_EDGE_REGEX = /^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g;
const ASCII_WHITESPACE_RUN_REGEX = /[ \t\n\r\f\v]+/g;

export const householdIdParamSchema = z.uuid({
  error: "Identitas kelompok kos tidak valid.",
});

export interface HouseholdPayloadFields {
  name: string;
  timezone?: string | null;
  address?: string | null;
  description?: string | null;
}

export interface CanonicalHouseholdPayload {
  name: string | null;
  timezone: string;
  address: string | null;
  description: string | null;
}

function normalizeAsciiTextField(value: string | null | undefined): string | null {
  if (!value) return null;
  const collapsed = value
    .replace(ASCII_WHITESPACE_RUN_REGEX, " ")
    .replace(ASCII_WHITESPACE_EDGE_REGEX, "");
  return collapsed === "" ? null : collapsed;
}

function encodeFpField(value: string | null): string {
  if (value === null) return "N;";
  // Gunakan panjang Unicode code point agar identik dengan PostgreSQL char_length().
  return `S${Array.from(value).length}:${value};`;
}

export function normalizeHouseholdName(name: string): string {
  return (normalizeAsciiTextField(name) ?? "").toLowerCase();
}

/**
 * Normalisasi deterministik field payload household yang cocok persis dengan
 * `private.compute_household_payload_fingerprint` di PostgreSQL.
 */
export function canonicalizeHouseholdPayload(
  input: HouseholdPayloadFields
): CanonicalHouseholdPayload {
  const rawTimezone = (input.timezone ?? "").replace(
    ASCII_WHITESPACE_EDGE_REGEX,
    ""
  );
  return {
    name: normalizeAsciiTextField(input.name),
    timezone: rawTimezone === "" ? DEFAULT_HOUSEHOLD_TIMEZONE : rawTimezone,
    address: normalizeAsciiTextField(input.address),
    description: normalizeAsciiTextField(input.description),
  };
}

/**
 * Serialisasi kanonikal length-prefixed (browser-safe, identik dengan SQL).
 */
export function serializeCanonicalHouseholdPayload(
  input: HouseholdPayloadFields
): string {
  const c = canonicalizeHouseholdPayload(input);
  return (
    "v1|" +
    encodeFpField(c.name) +
    encodeFpField(c.timezone) +
    encodeFpField(c.address) +
    encodeFpField(c.description)
  );
}

const householdBaseFields = {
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
};

export const createHouseholdSchema = z.object({
  ...householdBaseFields,
  idempotencyKey: z.uuid().optional(),
});

/**
 * Skema ketat khusus Server Action: mewajibkan UUID `idempotencyKey` dari form
 * agar retry pengguna selalu membawa kunci persisten yang stabil.
 */
export const createHouseholdActionSchema = z.object({
  ...householdBaseFields,
  idempotencyKey: z.uuid({
    error: "Kunci permintaan tidak valid. Muat ulang halaman lalu coba kembali.",
  }),
});

export function extractHouseholdFieldErrors(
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

export const switchHouseholdSchema = z.object({
  targetHouseholdId: householdIdParamSchema,
  subpath: z
    .string()
    .optional()
    .transform((value) => sanitizeHouseholdSubpath(value)),
});

export type CreateHouseholdInput = z.infer<typeof createHouseholdSchema>;
export type CreateHouseholdActionInput = z.infer<
  typeof createHouseholdActionSchema
>;
export type SwitchHouseholdInput = z.infer<typeof switchHouseholdSchema>;
