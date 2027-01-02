"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { Loader2, LogOut, UserMinus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import {
  buildHouseholdMembersPath,
  buildHouseholdSettlementsPath,
} from "../constants";
import { deactivateOrLeaveMemberAction } from "../lifecycle-actions";
import {
  INITIAL_MEMBER_LIFECYCLE_STATE,
  resolveScopedMemberLifecycleState,
} from "../lifecycle-errors";

export interface DeactivateOrLeaveDialogProps {
  householdId: string;
  householdName: string;
  targetUserId: string;
  targetFullName: string;
  mode: "leave_self" | "deactivate_other";
  confirmedBalanceFormatted: string;
  pendingOutFormatted: string;
  pendingInFormatted: string;
  hasNonZeroConfirmedBalance: boolean;
  hasPendingSettlement: boolean;
  isLastActiveAdmin: boolean;
  exitBlockReasons: readonly string[];
  buttonSize?: "sm" | "md";
}

export function DeactivateOrLeaveDialog({
  householdId,
  householdName,
  targetUserId,
  targetFullName,
  mode,
  confirmedBalanceFormatted,
  pendingOutFormatted,
  pendingInFormatted,
  hasNonZeroConfirmedBalance,
  hasPendingSettlement,
  isLastActiveAdmin,
  exitBlockReasons,
  buttonSize = "sm",
}: DeactivateOrLeaveDialogProps) {
  const [open, setOpen] = useState(false);
  const isSelf = mode === "leave_self";
  const titleId = `${mode}-dialog-title-${targetUserId}`;

  const [rawState, formAction, pending] = useActionState(
    deactivateOrLeaveMemberAction,
    INITIAL_MEMBER_LIFECYCLE_STATE
  );
  const state = resolveScopedMemberLifecycleState(
    rawState,
    householdId,
    targetUserId
  );

  useEffect(() => {
    if (!isSelf && state.status === "success") {
      setOpen(false);
    }
  }, [isSelf, state]);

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

  const settlementsPath = buildHouseholdSettlementsPath(householdId);
  const membersPath = buildHouseholdMembersPath(householdId);
  const triggerLabel = isSelf ? "Keluar dari Kos" : "Nonaktifkan";

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={buttonSize}
        onClick={() => setOpen(true)}
        className={`border-status-danger/30 text-status-danger hover:bg-status-danger-bg hover:text-status-danger ${
          buttonSize === "sm" ? "h-7 px-2.5 text-[11px]" : ""
        }`}
      >
        {isSelf ? (
          <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
        ) : (
          <UserMinus className="h-3 w-3" strokeWidth={1.75} />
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
                  {isSelf
                    ? `Keluar dari ${householdName}?`
                    : `Nonaktifkan ${targetFullName}?`}
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Tindakan ini bersifat <em>soft-deactivation</em> (bukan hapus
                  permanen).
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
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/40 p-3">
                <div>
                  <p className="text-[11px] text-ink-muted">Saldo terkonfirmasi</p>
                  <p className="tabular-money mt-0.5 text-xs font-semibold text-ink">
                    {confirmedBalanceFormatted}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-ink-muted">Pending keluar / masuk</p>
                  <p className="tabular-money mt-0.5 text-xs font-semibold text-ink">
                    {pendingOutFormatted} / {pendingInFormatted}
                  </p>
                </div>
              </div>

              <p>
                {isSelf
                  ? "Setelah keluar, Anda tidak lagi dapat mengakses data kelompok ini kecuali diundang kembali oleh Admin. Seluruh riwayat pengeluaran dan pelunasan tetap tersimpan utuh di buku besar."
                  : `Setelah dinonaktifkan, ${targetFullName} akan kehilangan akses ke ${householdName}. Seluruh riwayat transaksi tetap tersimpan dan kontak pribadinya disembunyikan.`}
              </p>

              {exitBlockReasons.length > 0 ? (
                <AuthAlert variant="warning" title="Syarat belum terpenuhi">
                  <ul className="list-disc space-y-1 pl-4">
                    {exitBlockReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                  <div className="mt-2 flex flex-wrap gap-3">
                    {hasNonZeroConfirmedBalance || hasPendingSettlement ? (
                      <Link
                        href={settlementsPath}
                        className="font-semibold underline"
                        onClick={() => setOpen(false)}
                      >
                        Buka Tagihan &amp; Saldo
                      </Link>
                    ) : null}
                    {isLastActiveAdmin ? (
                      <Link
                        href={membersPath}
                        className="font-semibold underline"
                        onClick={() => setOpen(false)}
                      >
                        Kelola Peran di Anggota
                      </Link>
                    ) : null}
                  </div>
                </AuthAlert>
              ) : null}

              {state.status === "error" && state.message ? (
                <AuthAlert variant="danger" title="Tindakan ditolak oleh sistem">
                  {state.message}
                </AuthAlert>
              ) : null}
            </div>

            <form action={formAction} className="mt-5 flex flex-wrap justify-end gap-2">
              <input type="hidden" name="householdId" value={householdId} />
              <input type="hidden" name="targetUserId" value={targetUserId} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                Batal
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={pending}
                className="bg-status-danger text-white hover:bg-status-danger/90"
              >
                {pending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Memproses...
                  </>
                ) : isSelf ? (
                  "Ya, Keluar dari Kos"
                ) : (
                  "Ya, Nonaktifkan Anggota"
                )}
              </Button>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
