"use client";

import { useActionState, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import {
  HOUSEHOLD_ADDRESS_MAX,
  HOUSEHOLD_DESCRIPTION_MAX,
  HOUSEHOLD_NAME_MAX,
  HOUSEHOLD_NAME_MIN,
  HOUSEHOLD_TIMEZONE_OPTIONS,
} from "../constants";
import { updateHouseholdSettingsAction } from "../lifecycle-actions";
import {
  INITIAL_UPDATE_HOUSEHOLD_SETTINGS_STATE,
  resolveScopedUpdateHouseholdSettingsState,
} from "../lifecycle-errors";

export interface HouseholdSettingsFormProps {
  householdId: string;
  initialName: string;
  initialTimezone: string;
  initialAddress: string | null;
  initialDescription: string | null;
}

export function HouseholdSettingsForm({
  householdId,
  initialName,
  initialTimezone,
  initialAddress,
  initialDescription,
}: HouseholdSettingsFormProps) {
  const [rawState, formAction, pending] = useActionState(
    updateHouseholdSettingsAction,
    INITIAL_UPDATE_HOUSEHOLD_SETTINGS_STATE
  );
  const state = resolveScopedUpdateHouseholdSettingsState(rawState, householdId);

  const [name, setName] = useState(initialName);
  const [timezone, setTimezone] = useState(initialTimezone);
  const [address, setAddress] = useState(initialAddress ?? "");
  const [description, setDescription] = useState(initialDescription ?? "");

  const hasCurrentPresetTimezone = HOUSEHOLD_TIMEZONE_OPTIONS.some(
    (opt) => opt.value === initialTimezone
  );

  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="householdId" value={householdId} />

      {state.status === "error" && state.message ? (
        <AuthAlert variant="danger" title="Gagal menyimpan pengaturan">
          {state.message}
        </AuthAlert>
      ) : null}

      {state.status === "success" && state.message ? (
        <AuthAlert variant="success" title="Perubahan tersimpan">
          {state.message}
        </AuthAlert>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="settings-household-name">Nama kelompok kos</Label>
        <Input
          id="settings-household-name"
          name="name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          minLength={HOUSEHOLD_NAME_MIN}
          maxLength={HOUSEHOLD_NAME_MAX}
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors.name)}
          aria-invalid={Boolean(state.fieldErrors.name)}
          aria-describedby={
            state.fieldErrors.name
              ? "settings-household-name-error"
              : "settings-household-name-hint"
          }
        />
        {state.fieldErrors.name ? (
          <p
            id="settings-household-name-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.name}
          </p>
        ) : (
          <p
            id="settings-household-name-hint"
            className="text-[11px] text-ink-muted"
          >
            {HOUSEHOLD_NAME_MIN}–{HOUSEHOLD_NAME_MAX} karakter.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="settings-household-timezone">Zona waktu pelaporan</Label>
        <Select
          id="settings-household-timezone"
          name="timezone"
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
          disabled={pending}
          hasError={Boolean(state.fieldErrors.timezone)}
          aria-invalid={Boolean(state.fieldErrors.timezone)}
          aria-describedby={
            state.fieldErrors.timezone
              ? "settings-household-timezone-error"
              : "settings-household-timezone-hint"
          }
        >
          {HOUSEHOLD_TIMEZONE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          {!hasCurrentPresetTimezone ? (
            <option value={initialTimezone}>
              {initialTimezone} (Zona waktu aktif saat ini)
            </option>
          ) : null}
        </Select>
        {state.fieldErrors.timezone ? (
          <p
            id="settings-household-timezone-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.timezone}
          </p>
        ) : (
          <p
            id="settings-household-timezone-hint"
            className="text-[11px] leading-relaxed text-ink-muted"
          >
            Digunakan untuk batas tanggal transaksi (maksimal H+1) dan periode
            pencatatan bersama.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="settings-household-address">Alamat kos / kontrakan</Label>
        <Input
          id="settings-household-address"
          name="address"
          type="text"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          maxLength={HOUSEHOLD_ADDRESS_MAX}
          placeholder="Contoh: Jl. Kaliurang Km 5, Sleman (opsional)"
          disabled={pending}
          hasError={Boolean(state.fieldErrors.address)}
          aria-invalid={Boolean(state.fieldErrors.address)}
          aria-describedby={
            state.fieldErrors.address
              ? "settings-household-address-error"
              : "settings-household-address-hint"
          }
        />
        {state.fieldErrors.address ? (
          <p
            id="settings-household-address-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.address}
          </p>
        ) : (
          <p
            id="settings-household-address-hint"
            className="text-[11px] text-ink-muted"
          >
            Opsional, maksimal {HOUSEHOLD_ADDRESS_MAX} karakter ({address.length}/
            {HOUSEHOLD_ADDRESS_MAX}).
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="settings-household-description">Deskripsi singkat</Label>
        <Textarea
          id="settings-household-description"
          name="description"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={HOUSEHOLD_DESCRIPTION_MAX}
          placeholder="Catatan singkat kelompok kos atau aturan kas bersama (opsional)"
          disabled={pending}
          aria-invalid={Boolean(state.fieldErrors.description)}
          aria-describedby={
            state.fieldErrors.description
              ? "settings-household-description-error"
              : "settings-household-description-hint"
          }
        />
        {state.fieldErrors.description ? (
          <p
            id="settings-household-description-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.description}
          </p>
        ) : (
          <p
            id="settings-household-description-hint"
            className="text-[11px] text-ink-muted"
          >
            Opsional, maksimal {HOUSEHOLD_DESCRIPTION_MAX} karakter (
            {description.length}/{HOUSEHOLD_DESCRIPTION_MAX}).
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[11px] leading-relaxed text-ink-muted">
          Kolom sistem (ID, pembuat awal, dan waktu pembuatan) terkunci secara
          permanen di PostgreSQL.
        </p>

        <Button type="submit" disabled={pending} className="sm:w-auto">
          {pending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Menyimpan...
            </>
          ) : (
            <>
              <Check className="h-4 w-4" strokeWidth={1.85} />
              Simpan Perubahan
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
