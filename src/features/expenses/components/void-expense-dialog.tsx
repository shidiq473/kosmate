"use client";

import { useActionState, useEffect, useState } from "react";
import { Ban, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { voidExpenseAction } from "../actions";
import { EXPENSE_REASON_MAX, EXPENSE_REASON_MIN } from "../constants";
import {
  INITIAL_VOID_EXPENSE_STATE,
  resolveScopedVoidExpenseState,
} from "../errors";

export interface VoidExpenseDialogProps {
  householdId: string;
  expenseId: string;
  expenseTitle: string;
  expenseAmountFormatted: string;
}

export function VoidExpenseDialog({
  householdId,
  expenseId,
  expenseTitle,
  expenseAmountFormatted,
}: VoidExpenseDialogProps) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [rawState, formAction, pending] = useActionState(
    voidExpenseAction,
    INITIAL_VOID_EXPENSE_STATE
  );
  const state = resolveScopedVoidExpenseState(rawState, householdId, expenseId);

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

  const reasonLength = reason.trim().length;
  const canConfirm =
    !pending &&
    reasonLength >= EXPENSE_REASON_MIN &&
    reasonLength <= EXPENSE_REASON_MAX;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="border-status-danger/30 text-status-danger hover:bg-status-danger-bg hover:text-status-danger"
      >
        <Ban className="h-3.5 w-3.5" strokeWidth={1.75} />
        Batalkan (Void)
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
            aria-labelledby="void-expense-dialog-title"
            className="w-full max-w-md overflow-hidden rounded-xl border border-border bg-surface shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div>
                <h2
                  id="void-expense-dialog-title"
                  className="text-base font-semibold text-ink"
                >
                  Batalkan Pengeluaran (Void)?
                </h2>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Catatan historis tetap tersimpan dan tidak pernah dihapus.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                disabled={pending}
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-ink-muted hover:bg-muted hover:text-ink disabled:opacity-50"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <form action={formAction} className="space-y-4 p-5" noValidate>
              <input type="hidden" name="householdId" value={householdId} />
              <input type="hidden" name="expenseId" value={expenseId} />

              <div className="rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-xs">
                <p className="font-semibold text-ink">{expenseTitle}</p>
                <p className="tabular-money mt-0.5 font-medium text-ink-secondary">
                  {expenseAmountFormatted}
                </p>
              </div>

              {state.status === "error" && state.message ? (
                <AuthAlert
                  variant={
                    state.errorCode === "PENDING_SETTLEMENT_CONFLICT"
                      ? "warning"
                      : "danger"
                  }
                >
                  {state.message}
                </AuthAlert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="void-expense-reason">
                  Alasan Pembatalan (Wajib)
                </Label>
                <Textarea
                  id="void-expense-reason"
                  name="reason"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  minLength={EXPENSE_REASON_MIN}
                  maxLength={EXPENSE_REASON_MAX}
                  placeholder="Contoh: Salah catat ganda atau transaksi tidak jadi dibayar"
                  required
                  disabled={pending}
                  hasError={Boolean(state.fieldErrors.reason)}
                />
                {state.fieldErrors.reason ? (
                  <p className="text-xs text-status-danger">
                    {state.fieldErrors.reason}
                  </p>
                ) : (
                  <p className="text-[11px] text-ink-muted">
                    Wajib {EXPENSE_REASON_MIN}–{EXPENSE_REASON_MAX} karakter.
                    Saldo anggota akan diperbarui otomatis sesuai aturan buku
                    besar.
                  </p>
                )}
              </div>

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() => setOpen(false)}
                >
                  Kembali
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  size="sm"
                  disabled={!canConfirm}
                >
                  {pending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Membatalkan...
                    </>
                  ) : (
                    "Konfirmasi Void"
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
