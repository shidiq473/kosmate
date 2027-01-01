"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Check, Copy, Loader2, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { createHouseholdInvitationAction } from "../invitation-actions";
import {
  INITIAL_CREATE_INVITATION_STATE,
  resolveScopedCreateInvitationState,
} from "../invitation-errors";
import {
  DEFAULT_INVITATION_EXPIRY_HOURS,
  INVITATION_EXPIRY_OPTIONS,
} from "../invitation-schemas";

export interface CreateInvitationFormProps {
  householdId: string;
}

function formatExpiry(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function CreateInvitationForm({
  householdId,
}: CreateInvitationFormProps) {
  const [state, formAction, pending] = useActionState(
    createHouseholdInvitationAction,
    INITIAL_CREATE_INVITATION_STATE
  );
  const scopedState = resolveScopedCreateInvitationState(state, householdId);
  const [copiedField, setCopiedField] = useState<"code" | "link" | null>(null);
  const copyTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    setCopiedField(null);
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
        copyTimeoutRef.current = null;
      }
    };
  }, [householdId]);

  async function handleCopy(field: "code" | "link", value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
      copyTimeoutRef.current = window.setTimeout(() => {
        setCopiedField(null);
        copyTimeoutRef.current = null;
      }, 2000);
    } catch {
      setCopiedField(null);
    }
  }

  return (
    <div className="space-y-5">
      <form action={formAction} className="space-y-4" noValidate>
        <input type="hidden" name="householdId" value={householdId} />

        {scopedState.status === "error" && scopedState.message ? (
          <AuthAlert variant="danger">{scopedState.message}</AuthAlert>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="invite-role">Peran anggota</Label>
            <Select
              id="invite-role"
              name="role"
              defaultValue="member"
              disabled={pending}
              hasError={Boolean(scopedState.fieldErrors?.role)}
            >
              <option value="member">Anggota (Member)</option>
              <option value="admin">Admin Kelompok</option>
            </Select>
            {scopedState.fieldErrors?.role ? (
              <p className="text-xs text-status-danger">
                {scopedState.fieldErrors.role}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="invite-expiry">Masa berlaku</Label>
            <Select
              id="invite-expiry"
              name="expiresInHours"
              defaultValue={String(DEFAULT_INVITATION_EXPIRY_HOURS)}
              disabled={pending}
              hasError={Boolean(scopedState.fieldErrors?.expiresInHours)}
            >
              {INVITATION_EXPIRY_OPTIONS.map((option) => (
                <option key={option.hours} value={String(option.hours)}>
                  {option.label}
                </option>
              ))}
            </Select>
            {scopedState.fieldErrors?.expiresInHours ? (
              <p className="text-xs text-status-danger">
                {scopedState.fieldErrors.expiresInHours}
              </p>
            ) : null}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="invite-email">Email penerima (opsional)</Label>
          <Input
            id="invite-email"
            name="invitedEmail"
            type="email"
            placeholder="Contoh: teman.kos@contoh.com (kosongkan jika bebas)"
            disabled={pending}
            hasError={Boolean(scopedState.fieldErrors?.invitedEmail)}
            aria-invalid={Boolean(scopedState.fieldErrors?.invitedEmail)}
            aria-describedby={
              scopedState.fieldErrors?.invitedEmail
                ? "invite-email-error"
                : "invite-email-hint"
            }
          />
          {scopedState.fieldErrors?.invitedEmail ? (
            <p id="invite-email-error" className="text-xs text-status-danger">
              {scopedState.fieldErrors.invitedEmail}
            </p>
          ) : (
            <p id="invite-email-hint" className="text-[11px] text-ink-muted">
              Jika diisi, hanya akun dengan alamat email tersebut yang dapat
              menggunakan undangan ini. Setiap undangan berlaku untuk 1 kali
              bergabung.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] text-ink-muted">
            Token mentah tidak pernah disimpan di database; hanya hash SHA-256.
          </p>
          <Button type="submit" disabled={pending} className="sm:w-auto">
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Membuat undangan...
              </>
            ) : (
              "Buat Undangan"
            )}
          </Button>
        </div>
      </form>

      {scopedState.status === "success" && scopedState.revealedInvitation ? (
        <div
          role="region"
          aria-label="Kredensial undangan sekali tampil"
          className="space-y-3 rounded-lg border border-forest/25 bg-forest-subtle/60 p-4"
        >
          <div className="flex items-start gap-2.5 text-xs text-forest">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
            <div className="space-y-0.5">
              <p className="font-semibold">
                Tampil satu kali — segera salin dan kirim ke calon penghuni
              </p>
              <p className="text-[11px] text-ink-secondary">
                Demi keamanan, setelah halaman dimuat ulang kode dan tautan
                penuh ini tidak dapat dilihat kembali (hanya petunjuk{" "}
                <code className="font-mono">
                  {scopedState.revealedInvitation.codeHint}
                </code>
                ). Berlaku hingga{" "}
                <strong>
                  {formatExpiry(scopedState.revealedInvitation.expiresAt)}
                </strong>
                .
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-ink-secondary">
                Kode Undangan
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded-md border border-border bg-surface px-3 py-2 font-mono text-sm font-semibold tracking-wider text-ink">
                  {scopedState.revealedInvitation.rawCode}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    handleCopy("code", scopedState.revealedInvitation!.rawCode)
                  }
                >
                  {copiedField === "code" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-forest" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Salin Kode
                    </>
                  )}
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-medium text-ink-secondary">
                Tautan Undangan Langsung
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={scopedState.revealedInvitation.inviteLink}
                  aria-label="Tautan undangan langsung"
                  className="h-9 flex-1 truncate rounded-md border border-border bg-surface px-3 font-mono text-xs text-ink"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    handleCopy(
                      "link",
                      scopedState.revealedInvitation!.inviteLink
                    )
                  }
                >
                  {copiedField === "link" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-forest" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Salin Tautan
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
