"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Loader2, Mail, ShieldCheck } from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Surface } from "@/components/ui/surface";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { updateProfileIdentityAction } from "../actions";
import {
  PROFILE_FULL_NAME_MAX,
  PROFILE_FULL_NAME_MIN,
} from "../constants";
import { INITIAL_PROFILE_ACTION_STATE } from "../errors";

export interface ProfileIdentityFormProps {
  initialFullName: string;
  email: string;
  emailConfirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function formatIndonesianDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

function formatIndonesianDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

export function ProfileIdentityForm({
  initialFullName,
  email,
  emailConfirmedAt,
  createdAt,
  updatedAt,
}: ProfileIdentityFormProps) {
  const [state, formAction, pending] = useActionState(
    updateProfileIdentityAction,
    INITIAL_PROFILE_ACTION_STATE
  );
  const [draftName, setDraftName] = useState(initialFullName);
  const displayedUpdatedAt = state.updatedAt ?? updatedAt;

  return (
    <Surface className="p-5 sm:p-6">
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3.5">
          <AvatarInitials fullName={draftName || initialFullName} size="lg" />
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-ink">
              Identitas Akun
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Avatar menggunakan inisial nama Anda. Upload foto belum tersedia
              pada versi MVP.
            </p>
          </div>
        </div>

        <Badge variant={emailConfirmedAt ? "success" : "warning"}>
          {emailConfirmedAt ? "Email Terverifikasi" : "Menunggu Verifikasi"}
        </Badge>
      </div>

      <form action={formAction} className="mt-5 space-y-5" noValidate>
        {state.status === "error" && state.message ? (
          <AuthAlert variant="danger">{state.message}</AuthAlert>
        ) : null}

        {state.status === "success" && state.message ? (
          <AuthAlert variant="success">{state.message}</AuthAlert>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="profile-full-name">Nama tampilan</Label>
            <Input
              id="profile-full-name"
              name="fullName"
              type="text"
              autoComplete="name"
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
              minLength={PROFILE_FULL_NAME_MIN}
              maxLength={PROFILE_FULL_NAME_MAX}
              placeholder="Contoh: Anisa Putri"
              required
              disabled={pending}
              hasError={Boolean(state.fieldErrors?.fullName)}
              aria-invalid={Boolean(state.fieldErrors?.fullName)}
              aria-describedby={
                state.fieldErrors?.fullName
                  ? "profile-full-name-error"
                  : "profile-full-name-hint"
              }
            />
            {state.fieldErrors?.fullName ? (
              <p
                id="profile-full-name-error"
                className="text-xs text-status-danger"
              >
                {state.fieldErrors.fullName}
              </p>
            ) : (
              <p
                id="profile-full-name-hint"
                className="text-[11px] leading-relaxed text-ink-muted"
              >
                2–100 karakter. Ditampilkan kepada rekan satu kelompok kos aktif.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="profile-email">Email akun</Label>
            <div className="relative">
              <Input
                id="profile-email"
                type="email"
                value={email}
                readOnly
                disabled
                className="pr-9"
              />
              <Mail
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                strokeWidth={1.75}
              />
            </div>
            <p className="text-[11px] leading-relaxed text-ink-muted">
              Dikelola oleh Supabase Auth dan tidak dapat diubah dari halaman ini.
              {!emailConfirmedAt ? (
                <>
                  {" "}
                  <Link
                    href={`/verify-email?email=${encodeURIComponent(email)}`}
                    className="font-medium text-forest underline underline-offset-2 hover:text-forest-hover"
                  >
                    Verifikasi sekarang
                  </Link>
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-muted">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-forest" strokeWidth={1.75} />
              Terdaftar: {formatIndonesianDate(createdAt)}
            </span>
            <span>
              Diperbarui: {formatIndonesianDateTime(displayedUpdatedAt)} WIB
            </span>
          </div>

          <Button type="submit" disabled={pending} className="sm:w-auto">
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Menyimpan...
              </>
            ) : (
              "Simpan Nama Tampilan"
            )}
          </Button>
        </div>
      </form>
    </Surface>
  );
}
