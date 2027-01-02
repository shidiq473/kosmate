"use client";

import { useActionState, useEffect, useState } from "react";
import { Loader2, Shield, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HOUSEHOLD_ROLE_LABELS, type HouseholdRole } from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { updateHouseholdMemberRoleAction } from "../lifecycle-actions";
import {
  INITIAL_MEMBER_LIFECYCLE_STATE,
  resolveScopedMemberLifecycleState,
} from "../lifecycle-errors";

export interface MemberRoleDialogProps {
  householdId: string;
  targetUserId: string;
  targetFullName: string;
  currentRole: HouseholdRole;
  isSelf: boolean;
  isLastActiveAdmin: boolean;
}

export function MemberRoleDialog({
  householdId,
  targetUserId,
  targetFullName,
  currentRole,
  isSelf,
  isLastActiveAdmin,
}: MemberRoleDialogProps) {
  const [open, setOpen] = useState(false);
  const nextRole: HouseholdRole = currentRole === "admin" ? "member" : "admin";
  const isPromoting = nextRole === "admin";
  const titleId = `role-dialog-title-${targetUserId}`;

  const [rawState, formAction, pending] = useActionState(
    updateHouseholdMemberRoleAction,
    INITIAL_MEMBER_LIFECYCLE_STATE
  );
  const state = resolveScopedMemberLifecycleState(
    rawState,
    householdId,
    targetUserId
  );

  useEffect(() => {
    if (state.status === "success") {
      setOpen(false);
    }
  }, [state]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !pending) {
        setOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, pending]);

  const triggerLabel = isPromoting ? "Jadikan Admin" : "Ubah ke Anggota";

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-7 px-2.5 text-[11px]"
      >
        {isPromoting ? (
          <ShieldCheck className="h-3 w-3 text-forest" strokeWidth={1.75} />
        ) : (
          <Shield className="h-3 w-3 text-ink-secondary" strokeWidth={1.75} />
        )}
        {triggerLabel}
      </Button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[1px]"
          onClick={() => {
            if (!pending) setOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-lg sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
              <div>
                <h3 id={titleId} className="text-sm font-semibold text-ink">
                  {isPromoting
                    ? `Angkat ${targetFullName} menjadi Admin?`
                    : `Turunkan ${targetFullName} menjadi Anggota?`}
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Peran saat ini:{" "}
                  <strong>{HOUSEHOLD_ROLE_LABELS[currentRole]}</strong> →{" "}
                  <strong>{HOUSEHOLD_ROLE_LABELS[nextRole]}</strong>
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                disabled={pending}
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-ink-muted transition-colors hover:bg-muted hover:text-ink disabled:opacity-50"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-ink-secondary">
              {isPromoting ? (
                <p>
                  Sebagai <strong>Admin</strong>, {targetFullName} akan dapat
                  mengubah pengaturan kos, membuat/mencabut undangan, mengubah
                  peran anggota, menonaktifkan anggota bersaldo Rp 0, serta
                  mengelola pengesahan pelunasan.
                </p>
              ) : (
                <p>
                  Setelah diubah menjadi <strong>Anggota</strong>,{" "}
                  {isSelf ? "Anda" : targetFullName} tidak lagi memiliki akses
                  untuk mengubah pengaturan kos, mengelola undangan, atau
                  mengubah peran penghuni lain. Riwayat transaksi tetap utuh.
                </p>
              )}

              {!isPromoting && isLastActiveAdmin ? (
                <AuthAlert variant="warning" title="Admin tunggal aktif">
                  Kelompok kos wajib memiliki minimal 1 Admin aktif. Angkat
                  anggota aktif lain menjadi Admin terlebih dahulu sebelum
                  menurunkan peran ini.
                </AuthAlert>
              ) : null}

              {state.status === "error" && state.message ? (
                <AuthAlert variant="danger" title="Perubahan peran ditolak">
                  {state.message}
                </AuthAlert>
              ) : null}
            </div>

            <form action={formAction} className="mt-5 flex flex-wrap justify-end gap-2">
              <input type="hidden" name="householdId" value={householdId} />
              <input type="hidden" name="targetUserId" value={targetUserId} />
              <input type="hidden" name="newRole" value={nextRole} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                Batal
              </Button>
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Memproses...
                  </>
                ) : (
                  `Konfirmasi ${triggerLabel}`
                )}
              </Button>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
