"use client";

import { useActionState, useState } from "react";
import { Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { updateProfilePrivacyAction } from "../actions";
import {
  CONTACT_VISIBILITY_OPTIONS,
  PAYMENT_VISIBILITY_OPTIONS,
  PROFILE_PAYMENT_INFO_MAX,
  PROFILE_PHONE_MAX,
  type ContactVisibilityType,
  type PaymentVisibilityType,
} from "../constants";
import { INITIAL_PROFILE_ACTION_STATE } from "../errors";

export interface ProfilePrivacyFormProps {
  initialPhone: string | null;
  initialPaymentInfo: string | null;
  initialPhoneVisibility: ContactVisibilityType;
  initialPaymentInfoVisibility: PaymentVisibilityType;
  privacyUpdatedAt: string | null;
}

function formatUpdatedAt(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

export function ProfilePrivacyForm({
  initialPhone,
  initialPaymentInfo,
  initialPhoneVisibility,
  initialPaymentInfoVisibility,
  privacyUpdatedAt,
}: ProfilePrivacyFormProps) {
  const [state, formAction, pending] = useActionState(
    updateProfilePrivacyAction,
    INITIAL_PROFILE_ACTION_STATE
  );

  const [phoneVisibility, setPhoneVisibility] = useState<ContactVisibilityType>(
    initialPhoneVisibility
  );
  const [paymentInfoVisibility, setPaymentInfoVisibility] =
    useState<PaymentVisibilityType>(initialPaymentInfoVisibility);

  const selectedPhoneOption =
    CONTACT_VISIBILITY_OPTIONS.find((opt) => opt.value === phoneVisibility) ??
    CONTACT_VISIBILITY_OPTIONS[0];
  const selectedPaymentOption =
    PAYMENT_VISIBILITY_OPTIONS.find(
      (opt) => opt.value === paymentInfoVisibility
    ) ?? PAYMENT_VISIBILITY_OPTIONS[0];

  const hasEmptyDetails = !initialPhone && !initialPaymentInfo;
  const updatedLabel = formatUpdatedAt(state.updatedAt ?? privacyUpdatedAt);

  return (
    <Surface className="p-5 sm:p-6">
      <div className="flex items-start gap-3 border-b border-border pb-5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
          <Lock className="h-4 w-4" strokeWidth={1.75} />
        </div>
        <div>
          <h2 className="text-base font-semibold text-ink">
            Kontak &amp; Pengaturan Privasi
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
            Atur informasi kontak dan rekening pembayaran yang disimpan serta
            kendalikan siapa saja yang diizinkan membacanya di direktori anggota
            kos.
          </p>
        </div>
      </div>

      <form action={formAction} className="mt-5 space-y-6" noValidate>
        {state.status === "error" && state.message ? (
          <AuthAlert variant="danger">{state.message}</AuthAlert>
        ) : null}

        {state.status === "success" && state.message ? (
          <AuthAlert variant="success">{state.message}</AuthAlert>
        ) : null}

        {hasEmptyDetails && state.status === "idle" ? (
          <AuthAlert variant="info">
            Anda belum menyimpan nomor telepon atau informasi rekening. Kedua
            kolom bersifat opsional, dan pilihan visibilitas tetap berlaku begitu
            data ditambahkan.
          </AuthAlert>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="privacy-phone">Nomor telepon / WhatsApp</Label>
            <Input
              id="privacy-phone"
              name="phone"
              type="tel"
              autoComplete="tel"
              defaultValue={initialPhone ?? ""}
              maxLength={PROFILE_PHONE_MAX}
              placeholder="Contoh: 0812-3456-7890"
              disabled={pending}
              hasError={Boolean(state.fieldErrors?.phone)}
              aria-invalid={Boolean(state.fieldErrors?.phone)}
              aria-describedby={
                state.fieldErrors?.phone
                  ? "privacy-phone-error"
                  : "privacy-phone-hint"
              }
            />
            {state.fieldErrors?.phone ? (
              <p
                id="privacy-phone-error"
                className="text-xs text-status-danger"
              >
                {state.fieldErrors.phone}
              </p>
            ) : (
              <p id="privacy-phone-hint" className="text-[11px] text-ink-muted">
                Opsional, 8–24 karakter. Kosongkan untuk menghapus nomor.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="privacy-phone-visibility">
              Siapa yang dapat melihat nomor telepon
            </Label>
            <Select
              id="privacy-phone-visibility"
              name="phoneVisibility"
              value={phoneVisibility}
              onChange={(event) =>
                setPhoneVisibility(event.target.value as ContactVisibilityType)
              }
              disabled={pending}
              hasError={Boolean(state.fieldErrors?.phoneVisibility)}
              aria-describedby="privacy-phone-visibility-desc"
            >
              {CONTACT_VISIBILITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            {state.fieldErrors?.phoneVisibility ? (
              <p className="text-xs text-status-danger">
                {state.fieldErrors.phoneVisibility}
              </p>
            ) : (
              <p
                id="privacy-phone-visibility-desc"
                className="text-[11px] leading-relaxed text-ink-muted"
              >
                {selectedPhoneOption?.description}
              </p>
            )}
          </div>
        </div>

        <div className="grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="privacy-payment-info">
              Informasi pembayaran (Rekening / E-Wallet)
            </Label>
            <Input
              id="privacy-payment-info"
              name="paymentInfo"
              type="text"
              defaultValue={initialPaymentInfo ?? ""}
              maxLength={PROFILE_PAYMENT_INFO_MAX}
              placeholder="Contoh: BCA 1234567890 a.n. Anisa Putri"
              disabled={pending}
              hasError={Boolean(state.fieldErrors?.paymentInfo)}
              aria-invalid={Boolean(state.fieldErrors?.paymentInfo)}
              aria-describedby={
                state.fieldErrors?.paymentInfo
                  ? "privacy-payment-info-error"
                  : "privacy-payment-info-hint"
              }
            />
            {state.fieldErrors?.paymentInfo ? (
              <p
                id="privacy-payment-info-error"
                className="text-xs text-status-danger"
              >
                {state.fieldErrors.paymentInfo}
              </p>
            ) : (
              <p
                id="privacy-payment-info-hint"
                className="text-[11px] text-ink-muted"
              >
                Opsional, maksimal {PROFILE_PAYMENT_INFO_MAX} karakter. Jangan
                memasukkan PIN atau password bank.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="privacy-payment-visibility">
              Siapa yang dapat melihat info pembayaran
            </Label>
            <Select
              id="privacy-payment-visibility"
              name="paymentInfoVisibility"
              value={paymentInfoVisibility}
              onChange={(event) =>
                setPaymentInfoVisibility(
                  event.target.value as PaymentVisibilityType
                )
              }
              disabled={pending}
              hasError={Boolean(state.fieldErrors?.paymentInfoVisibility)}
              aria-describedby="privacy-payment-visibility-desc"
            >
              {PAYMENT_VISIBILITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            {state.fieldErrors?.paymentInfoVisibility ? (
              <p className="text-xs text-status-danger">
                {state.fieldErrors.paymentInfoVisibility}
              </p>
            ) : (
              <p
                id="privacy-payment-visibility-desc"
                className="text-[11px] leading-relaxed text-ink-muted"
              >
                {selectedPaymentOption?.description}
              </p>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-muted/50 px-4 py-3 text-[11px] leading-relaxed text-ink-secondary">
          <p className="font-semibold text-ink">
            Perlindungan ditegakkan di database PostgreSQL
          </p>
          <p className="mt-1">
            Tabel sensitif dilindungi RLS khusus pemilik akun. Rekan satu kos
            hanya membaca kontak melalui RPC direktori anggota yang menyamarkan
            kolom menjadi <code className="font-mono">NULL</code> secara otomatis
            bila kebijakan privasi tidak mengizinkan, status keanggotaan sudah
            nonaktif, atau berasal dari kelompok kos berbeda.
          </p>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] text-ink-muted">
            {updatedLabel
              ? `Terakhir disimpan: ${updatedLabel} WIB`
              : "Pengaturan default mengikuti kebijakan privasi KosMate."}
          </p>

          <Button type="submit" disabled={pending} className="sm:w-auto">
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Menyimpan...
              </>
            ) : (
              "Simpan Pengaturan Privasi"
            )}
          </Button>
        </div>
      </form>
    </Surface>
  );
}
