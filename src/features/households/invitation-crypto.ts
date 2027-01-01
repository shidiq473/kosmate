/**
 * Server-only CSPRNG secret generation, masking, normalization & SHA-256 hashing
 * untuk undangan household KosMate.
 *
 * DILARANG mengimpor modul ini di dalam Client Component.
 * Plaintext `rawToken` dan `rawCode` tidak pernah disimpan di database atau dicatat di log.
 */
import { createHash, randomBytes } from "node:crypto";
import { JOIN_ROUTE_PATH } from "./constants";

// 32 karakter unambiguous (tanpa 0, 1, I, O) -> 5 bit tepat per karakter (tanpa modulo bias).
const INVITATION_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const INVITATION_CODE_RANDOM_LENGTH = 12; // 12 * 5 bit = 60 bit entropy
const INVITATION_TOKEN_BYTES = 32; // 256 bit entropy -> 43 char base64url

export interface GeneratedInvitationSecrets {
  rawToken: string;
  tokenHash: string;
  rawCode: string;
  codeHash: string;
  codeHint: string;
  inviteLink: string;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function buildMaskedCodeHint(rawCode: string): string {
  // Format input: KM-XXXX-XXXX-XXXX -> Hint: KM-XX••-••••-••XX (17 char, sembunyikan 40 bit tengah)
  const parts = rawCode.split("-");
  const first = parts[1] ?? "XX";
  const last = parts[3] ?? "XX";
  return `KM-${first.slice(0, 2)}••-••••-••${last.slice(2, 4)}`;
}

/**
 * Menormalisasi input kode undangan pengguna: huruf besar, buang spasi/pemisah berlebih,
 * dan format ulang kode 14 karakter tanpa tanda hubung (`KM...`) menjadi `KM-XXXX-XXXX-XXXX`.
 */
export function normalizeInvitationCodeInput(raw: string): string {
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

export function generateInvitationSecrets(
  appUrl: string
): GeneratedInvitationSecrets {
  const rawToken = randomBytes(INVITATION_TOKEN_BYTES).toString("base64url");
  const bytes = randomBytes(INVITATION_CODE_RANDOM_LENGTH);
  let chars = "";
  for (let i = 0; i < INVITATION_CODE_RANDOM_LENGTH; i += 1) {
    const byte = bytes[i]!;
    chars += INVITATION_CODE_ALPHABET[byte & 31]!;
  }

  const rawCode = `KM-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
  const codeHint = buildMaskedCodeHint(rawCode);
  const baseUrl = appUrl.replace(/\/+$/, "");
  const inviteLink = `${baseUrl}${JOIN_ROUTE_PATH}?token=${encodeURIComponent(rawToken)}`;

  return {
    rawToken,
    tokenHash: sha256Hex(rawToken),
    rawCode,
    codeHash: sha256Hex(rawCode),
    codeHint,
    inviteLink,
  };
}

export function hashInvitationToken(rawToken: string): string {
  return sha256Hex(rawToken.trim());
}

export function hashInvitationCode(rawCode: string): string {
  return sha256Hex(normalizeInvitationCodeInput(rawCode));
}
