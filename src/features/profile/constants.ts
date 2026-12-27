import type { Database } from "@/types/database.types";

export type ContactVisibilityType =
  Database["public"]["Enums"]["contact_visibility_type"];
export type PaymentVisibilityType =
  Database["public"]["Enums"]["payment_visibility_type"];

export const PROFILE_ROUTE_PATH = "/account/profile";

export const PROFILE_FULL_NAME_MIN = 2;
export const PROFILE_FULL_NAME_MAX = 100;
export const PROFILE_PHONE_MIN = 8;
export const PROFILE_PHONE_MAX = 24;
export const PROFILE_PAYMENT_INFO_MAX = 200;

export const PHONE_ALLOWED_CHARS_REGEX = /^[0-9+()\-\.\s]+$/;

export const CONTACT_VISIBILITY_VALUES = [
  "private",
  "household_active",
] as const satisfies readonly ContactVisibilityType[];

export const PAYMENT_VISIBILITY_VALUES = [
  "household_active",
  "counterparties_only",
  "private",
] as const satisfies readonly PaymentVisibilityType[];

export interface VisibilityOption<T extends string> {
  value: T;
  label: string;
  description: string;
}

export const CONTACT_VISIBILITY_OPTIONS: readonly VisibilityOption<ContactVisibilityType>[] =
  [
    {
      value: "private",
      label: "Privat (Hanya Saya)",
      description:
        "Nomor telepon disembunyikan dari seluruh anggota kos lain dan hanya dapat dilihat oleh Anda.",
    },
    {
      value: "household_active",
      label: "Anggota Aktif Satu Kos",
      description:
        "Hanya terlihat oleh rekan berstatus aktif di kelompok kos yang sama. Mantan anggota dan pengguna luar tetap tidak memiliki akses.",
    },
  ];

export const PAYMENT_VISIBILITY_OPTIONS: readonly VisibilityOption<PaymentVisibilityType>[] =
  [
    {
      value: "household_active",
      label: "Anggota Aktif Satu Kos",
      description:
        "Terlihat oleh seluruh anggota aktif di kelompok kos yang sama untuk memudahkan pelunasan tagihan.",
    },
    {
      value: "counterparties_only",
      label: "Hanya Lawan Transaksi Aktif",
      description:
        "Hanya terlihat oleh rekan aktif yang memiliki posisi saldo berlawanan non-nol dengan Anda atau sedang memiliki pembayaran pending bersama Anda.",
    },
    {
      value: "private",
      label: "Privat (Hanya Saya)",
      description:
        "Informasi rekening dan e-wallet disembunyikan dari seluruh anggota kos lain dan hanya terlihat oleh Anda.",
    },
  ];
