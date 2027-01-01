"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { createHouseholdAction } from "../actions";
import {
  DEFAULT_HOUSEHOLD_TIMEZONE,
  HOUSEHOLD_ADDRESS_MAX,
  HOUSEHOLD_DESCRIPTION_MAX,
  HOUSEHOLD_NAME_MAX,
  HOUSEHOLD_NAME_MIN,
  HOUSEHOLD_TIMEZONE_OPTIONS,
} from "../constants";
import { INITIAL_HOUSEHOLD_ACTION_STATE } from "../errors";
import { serializeCanonicalHouseholdPayload } from "../schemas";

export interface CreateHouseholdFormProps {
  idempotencyKey: string;
}

function generateClientIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // Fallback tidak seharusnya tercapai pada browser modern (HTTPS/localhost).
  return "00000000-0000-4000-8000-" + Date.now().toString(16).padStart(12, "0");
}

export function CreateHouseholdForm({
  idempotencyKey,
}: CreateHouseholdFormProps) {
  const [state, formAction, pending] = useActionState(
    createHouseholdAction,
    INITIAL_HOUSEHOLD_ACTION_STATE
  );

  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState<string>(DEFAULT_HOUSEHOLD_TIMEZONE);
  const [address, setAddress] = useState("");
  const [description, setDescription] = useState("");
  const [activeKey, setActiveKey] = useState(idempotencyKey);

  // Menyimpan signature payload kanonikal dari submit terakhir.
  // Retry payload identik tetap memakai key yang sama; perubahan payload
  // setelah percobaan submit menghasilkan UUID baru agar bebas conflict.
  const lastSubmittedSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (state.errorCode === "IDEMPOTENCY_KEY_CONFLICT") {
      setActiveKey(generateClientIdempotencyKey());
      lastSubmittedSignatureRef.current = null;
    }
  }, [state]);

  function rotateKeyIfPayloadChanged(nextValues: {
    name: string;
    timezone: string;
    address: string;
    description: string;
  }) {
    if (lastSubmittedSignatureRef.current === null) return;
    const nextSignature = serializeCanonicalHouseholdPayload(nextValues);
    if (nextSignature !== lastSubmittedSignatureRef.current) {
      setActiveKey(generateClientIdempotencyKey());
      lastSubmittedSignatureRef.current = null;
    }
  }

  function handleSubmit() {
    lastSubmittedSignatureRef.current = serializeCanonicalHouseholdPayload({
      name,
      timezone,
      address,
      description,
    });
  }

  return (
    <form
      action={formAction}
      onSubmit={handleSubmit}
      className="space-y-5"
      noValidate
    >
      <input type="hidden" name="idempotencyKey" value={activeKey} />

      {state.status === "error" && state.message ? (
        <AuthAlert variant="danger">{state.message}</AuthAlert>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="household-name">Nama kelompok kos</Label>
        <Input
          id="household-name"
          name="name"
          type="text"
          value={name}
          onChange={(event) => {
            const value = event.target.value;
            setName(value);
            rotateKeyIfPayloadChanged({
              name: value,
              timezone,
              address,
              description,
            });
          }}
          minLength={HOUSEHOLD_NAME_MIN}
          maxLength={HOUSEHOLD_NAME_MAX}
          placeholder="Contoh: Kos Melati Kamar Atas"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.name)}
          aria-invalid={Boolean(state.fieldErrors?.name)}
          aria-describedby={
            state.fieldErrors?.name
              ? "household-name-error"
              : "household-name-hint"
          }
        />
        {state.fieldErrors?.name ? (
          <p id="household-name-error" className="text-xs text-status-danger">
            {state.fieldErrors.name}
          </p>
        ) : (
          <p id="household-name-hint" className="text-[11px] text-ink-muted">
            2–100 karakter. Anda akan otomatis ditetapkan sebagai Admin aktif.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="household-timezone">Zona waktu pelaporan</Label>
        <Select
          id="household-timezone"
          name="timezone"
          value={timezone}
          onChange={(event) => {
            const value = event.target.value;
            setTimezone(value);
            rotateKeyIfPayloadChanged({
              name,
              timezone: value,
              address,
              description,
            });
          }}
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.timezone)}
          aria-invalid={Boolean(state.fieldErrors?.timezone)}
          aria-describedby={
            state.fieldErrors?.timezone
              ? "household-timezone-error"
              : "household-timezone-hint"
          }
        >
          {HOUSEHOLD_TIMEZONE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
        {state.fieldErrors?.timezone ? (
          <p
            id="household-timezone-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.timezone}
          </p>
        ) : (
          <p
            id="household-timezone-hint"
            className="text-[11px] leading-relaxed text-ink-muted"
          >
            Digunakan untuk menentukan batas tanggal transaksi dan periode
            laporan bulanan kelompok.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="household-address">Alamat kos / kontrakan</Label>
        <Input
          id="household-address"
          name="address"
          type="text"
          value={address}
          onChange={(event) => {
            const value = event.target.value;
            setAddress(value);
            rotateKeyIfPayloadChanged({
              name,
              timezone,
              address: value,
              description,
            });
          }}
          maxLength={HOUSEHOLD_ADDRESS_MAX}
          placeholder="Contoh: Jl. Kaliurang Km 5, Sleman (opsional)"
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.address)}
          aria-invalid={Boolean(state.fieldErrors?.address)}
          aria-describedby={
            state.fieldErrors?.address
              ? "household-address-error"
              : "household-address-hint"
          }
        />
        {state.fieldErrors?.address ? (
          <p
            id="household-address-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.address}
          </p>
        ) : (
          <p id="household-address-hint" className="text-[11px] text-ink-muted">
            Opsional, maksimal {HOUSEHOLD_ADDRESS_MAX} karakter.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="household-description">Deskripsi singkat</Label>
        <textarea
          id="household-description"
          name="description"
          rows={3}
          value={description}
          onChange={(event) => {
            const value = event.target.value;
            setDescription(value);
            rotateKeyIfPayloadChanged({
              name,
              timezone,
              address,
              description: value,
            });
          }}
          maxLength={HOUSEHOLD_DESCRIPTION_MAX}
          placeholder="Catatan singkat kelompok kos atau kesepakatan kas bersama (opsional)"
          disabled={pending}
          aria-invalid={Boolean(state.fieldErrors?.description)}
          aria-describedby={
            state.fieldErrors?.description
              ? "household-description-error"
              : "household-description-hint"
          }
          className={`flex w-full rounded-lg border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted transition-colors disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70 ${
            state.fieldErrors?.description
              ? "border-status-danger focus-visible:outline-status-danger"
              : "border-border hover:border-sage focus-visible:border-forest"
          }`}
        />
        {state.fieldErrors?.description ? (
          <p
            id="household-description-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.description}
          </p>
        ) : (
          <p
            id="household-description-hint"
            className="text-[11px] text-ink-muted"
          >
            Opsional, maksimal {HOUSEHOLD_DESCRIPTION_MAX} karakter.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[11px] leading-relaxed text-ink-muted">
          Dibuat secara atomik di PostgreSQL melalui RPC terotorisasi.
        </p>

        <Button
          type="submit"
          size="lg"
          disabled={pending}
          className="sm:w-auto"
        >
          {pending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Membuat kelompok...
            </>
          ) : (
            "Buat Kelompok Kos"
          )}
        </Button>
      </div>
    </form>
  );
}
