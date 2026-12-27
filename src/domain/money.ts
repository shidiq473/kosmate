/**
 * KosMate Pure Money & Percentage Utilities.
 * Seluruh kalkulasi memakai TypeScript bigint (satuan Rupiah bulat Rp 1)
 * tanpa floating-point arithmetic. Transport JSON memakai MoneyString.
 */

import {
  DomainError,
  MAX_PG_BIGINT,
  MAX_TRANSACTION_AMOUNT_IDR,
  MIN_PG_BIGINT,
  MIN_TRANSACTION_AMOUNT_IDR,
  TOTAL_PERCENTAGE_BPS,
} from "./constants";

/**
 * Representasi aman nilai PostgreSQL BIGINT dalam payload JSON / Server Actions.
 * Format: string integer basis-10 (contoh: "125000", "-33334", "0").
 */
export type MoneyString = string;

const POSITIVE_TX_REGEX = /^[1-9][0-9]{0,7}$/;
const NON_NEGATIVE_SHARE_REGEX = /^(0|[1-9][0-9]{0,7})$/;
const SIGNED_LEDGER_REGEX = /^(0|-?[1-9][0-9]{0,18})$/;
const PERCENT_INPUT_REGEX = /^(100|[1-9]?[0-9])(?:\.([0-9]{1,2}))?$/;
const USER_RUPIAH_GROUPED_REGEX = /^[1-9][0-9]{0,2}(\.[0-9]{3})+$/;
const USER_RUPIAH_PLAIN_REGEX = /^[0-9]+$/;

export function assertValidBigIntRange(value: bigint): bigint {
  if (value < MIN_PG_BIGINT || value > MAX_PG_BIGINT) {
    throw new DomainError(
      "AMOUNT_OUT_OF_RANGE",
      "Nilai moneter melampaui batas aman PostgreSQL BIGINT."
    );
  }
  return value;
}

export function assertPositiveTransactionAmount(value: bigint): bigint {
  if (value < MIN_TRANSACTION_AMOUNT_IDR || value > MAX_TRANSACTION_AMOUNT_IDR) {
    throw new DomainError(
      "AMOUNT_OUT_OF_RANGE",
      `Nominal transaksi harus di antara ${formatRupiah(MIN_TRANSACTION_AMOUNT_IDR)} dan ${formatRupiah(MAX_TRANSACTION_AMOUNT_IDR)}.`
    );
  }
  return value;
}

export function assertNonNegativeShareAmount(value: bigint): bigint {
  if (value < 0n || value > MAX_TRANSACTION_AMOUNT_IDR) {
    throw new DomainError(
      "AMOUNT_OUT_OF_RANGE",
      `Nominal porsi harus di antara Rp 0 dan ${formatRupiah(MAX_TRANSACTION_AMOUNT_IDR)}.`
    );
  }
  return value;
}

export function parsePositiveTransactionAmount(raw: MoneyString): bigint {
  const trimmed = raw.trim();
  if (!POSITIVE_TX_REGEX.test(trimmed)) {
    throw new DomainError(
      "INVALID_MONEY_FORMAT",
      "Nominal transaksi harus berupa bilangan bulat positif tanpa desimal (Rp 1 - Rp 50.000.000)."
    );
  }
  return assertPositiveTransactionAmount(BigInt(trimmed));
}

export function parseNonNegativeShareAmount(raw: MoneyString): bigint {
  const trimmed = raw.trim();
  if (!NON_NEGATIVE_SHARE_REGEX.test(trimmed)) {
    throw new DomainError(
      "INVALID_MONEY_FORMAT",
      "Nominal porsi harus berupa bilangan bulat nol atau positif tanpa desimal."
    );
  }
  return assertNonNegativeShareAmount(BigInt(trimmed));
}

export function parseSignedLedgerMoney(raw: MoneyString): bigint {
  const trimmed = raw.trim();
  if (!SIGNED_LEDGER_REGEX.test(trimmed)) {
    throw new DomainError(
      "INVALID_MONEY_FORMAT",
      "Format saldo integer tidak valid."
    );
  }
  return assertValidBigIntRange(BigInt(trimmed));
}

export function toMoneyString(value: bigint): MoneyString {
  return assertValidBigIntRange(value).toString(10);
}

/**
 * Mengurai input teks pengguna (mis. "125000", "125.000", "Rp 125.000") menjadi MoneyString kanonis.
 * Menolak input desimal atau pemisah ribuan yang tidak valid agar angka tidak tergabung diam-diam.
 */
export function parseUserRupiahInput(
  rawInput: string,
  options?: { allowZero?: boolean }
): MoneyString {
  const allowZero = options?.allowZero ?? false;
  const cleaned = rawInput
    .trim()
    .replace(/^rp\.?\s*/i, "")
    .replace(/\s+/g, "");

  if (cleaned.length === 0) {
    throw new DomainError(
      "INVALID_MONEY_FORMAT",
      "Nominal wajib diisi."
    );
  }

  let digits: string;
  if (USER_RUPIAH_PLAIN_REGEX.test(cleaned)) {
    digits = cleaned;
  } else if (USER_RUPIAH_GROUPED_REGEX.test(cleaned)) {
    digits = cleaned.replaceAll(".", "");
  } else {
    throw new DomainError(
      "INVALID_MONEY_FORMAT",
      "Masukkan angka Rupiah bulat yang valid (contoh: 125000 atau 125.000) tanpa desimal."
    );
  }

  const parsed = BigInt(digits);
  if (allowZero) {
    return toMoneyString(assertNonNegativeShareAmount(parsed));
  }
  return toMoneyString(assertPositiveTransactionAmount(parsed));
}

/**
 * Mengonversi string persentase ("33.33" -> 3333n bps) via string splitting integer murni.
 * Mendukung koma desimal Indonesia ("33,33") secara aman.
 */
export function parsePercentToBps(raw: string): bigint {
  const normalized = raw.trim().replace(",", ".");
  const match = PERCENT_INPUT_REGEX.exec(normalized);
  if (!match || match[1] === undefined) {
    throw new DomainError(
      "INVALID_PERCENTAGE_FORMAT",
      "Persentase harus berupa angka 0–100 dengan maksimal 2 digit desimal (contoh: 33.33)."
    );
  }
  const whole = BigInt(match[1]);
  const frac = BigInt((match[2] ?? "").padEnd(2, "0"));
  const bps = whole * 100n + frac;
  if (bps < 0n || bps > TOTAL_PERCENTAGE_BPS) {
    throw new DomainError(
      "PERCENTAGE_OUT_OF_RANGE",
      "Persentase harus berada di rentang 0,00% hingga 100,00%."
    );
  }
  return bps;
}

export function formatBpsToPercent(
  bps: bigint,
  options?: { trimTrailingZeros?: boolean }
): string {
  if (bps < 0n || bps > TOTAL_PERCENTAGE_BPS) {
    throw new DomainError(
      "PERCENTAGE_OUT_OF_RANGE",
      "Nilai basis points harus berada di rentang 0 hingga 10000."
    );
  }
  const whole = bps / 100n;
  const frac = (bps % 100n).toString(10).padStart(2, "0");
  if (options?.trimTrailingZeros) {
    const trimmed = frac.replace(/0+$/, "");
    return trimmed.length > 0 ? `${whole.toString(10)}.${trimmed}%` : `${whole.toString(10)}%`;
  }
  return `${whole.toString(10)}.${frac}%`;
}

/**
 * Memformat bigint atau MoneyString menjadi Rupiah deterministik ("Rp 125.000", "-Rp 33.334")
 * langsung dari string digit tanpa konversi ke Number maupun NBSP ICU.
 */
export function formatRupiah(
  value: bigint | MoneyString,
  options?: { showPlusSign?: boolean }
): string {
  const amount =
    typeof value === "bigint"
      ? assertValidBigIntRange(value)
      : parseSignedLedgerMoney(value);

  const isNegative = amount < 0n;
  const isPositive = amount > 0n;
  const digits = (isNegative ? -amount : amount).toString(10);
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");

  if (isNegative) {
    return `-Rp ${grouped}`;
  }
  if (isPositive && options?.showPlusSign) {
    return `+Rp ${grouped}`;
  }
  return `Rp ${grouped}`;
}

export function sumBigInts(values: readonly bigint[]): bigint {
  let total = 0n;
  for (const value of values) {
    total += value;
  }
  return total;
}

export function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

export function minBigInt(a: bigint, b: bigint): bigint {
  return a <= b ? a : b;
}

export function maxBigInt(a: bigint, b: bigint): bigint {
  return a >= b ? a : b;
}
