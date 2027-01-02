"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Loader2, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { reverseCompletedSettlementAction } from "../actions";
import { SETTLEMENT_REASON_MAX, SETTLEMENT_REASON_MIN } from "../constants";
import {
  INITIAL_SETTLEMENT_MUTATION_STATE,
  resolveScopedSettlementMutationState,
} from "../errors";
import { serializeCanonicalReversalDraftSignature } from "../idempotency";

export interface ReverseSettlementDialogProps {
  householdId: string;
  settlementId: string;
  payerName: string;
  payeeName: string;
  amountFormatted: string;
}

function generateClientIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-" + Date.now().toString(16).padStart(12, "0");
}

export function ReverseSettlementDialog({
  householdId,
  settlementId,
  payerName,
  payeeName,
  amountFormatted,
}: ReverseSettlementDialogProps) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [activeKey, setActiveKey] = useState(() =>
    generateClientIdempotencyKey()
  );
  const lastSubmittedRef = useRef<string | null>(null);

  const [rawState, formAction, pending] = useActionState(
    reverseCompletedSettlementAction,
    INITIAL_SETTLEMENT_MUTATION_STATE
  );
  const state = resolveScopedSettlementMutationState(
    rawState,
    householdId,
    settlementId
  );

  useEffect(() => {
    if (state.status === "success") {
      setOpen(false);
      setReason("");
      lastSubmittedRef.current = null;
      setActiveKey(generateClientIdempotencyKey());
    } else if (state.errorCode === "IDEMPOTENCY_KEY_CONFLICT") {
      lastSubmittedRef.current = null;
      setActiveKey(generateClientIdempotencyKey());
    }
  }, [state]);

  useEffect(() => {
    if (lastSubmittedRef.current === null) return;
    const sig = serializeCanonicalReversalDraftSignature({
      householdId,
      settlementId,
      reason,
    });
    if (sig !== lastSubmittedRef.current) {
      lastSubmittedRef.current = null;
      setActiveKey(generateClientIdempotencyKey());
    }
  }, [householdId, settlementId, reason]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !pending) setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, pending]);

  const reasonLen = reason.trim().length;
  const canSubmit =
    !pending &&
    reasonLen >= SETTLEMENT_REASON_MIN &&
    reasonLen <= SETTLEMENT_REASON_MAX;

  function handleSubmit() {
    lastSubmittedRef.current = serializeCanonicalReversalDraftSignature({
      householdId,
      settlementId,
      reason,
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-7 border-status-danger/30 px-2.5 text-[11px] text-status-danger hover:bg-status-danger-bg hover:text-status-danger"
      >
        <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
        Reversal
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
            aria-labelledby={`reverse-title-${settlementId}`}
            className="w-full max-w-md overflow-hidden rounded-xl border border-border bg-surface shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div>
                <h2
                  id={`reverse-title-${settlementId}`}
                  className="text-base font-semibold text-ink"
                >
                  Reversal Pelunasan Terkonfirmasi?
                </h2>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Transaksi asli tetap tersimpan; sistem akan membuat jurnal
                  pembalik (reversal) non-destruktif.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                disabled={pending}
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-ink-muted hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              action={formAction}
              onSubmit={handleSubmit}
              className="space-y-4 p-5"
              noValidate
            >
              <input type="hidden" name="householdId" value={householdId} />
              <input type="hidden" name="settlementId" value={settlementId} />
              <input type="hidden" name="idempotencyKey" value={activeKey} />

              <div className="rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-xs">
                <p className="font-semibold text-ink">
                  {payerName} → {payeeName}
                </p>
                <p className="tabular-money mt-0.5 text-ink-secondary">
                  {amountFormatted}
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
                <Label htmlFor={`reverse-reason-${settlementId}`}>
                  Alasan Reversal (Wajib)
                </Label>
                <Textarea
                  id={`reverse-reason-${settlementId}`}
                  name="reason"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  minLength={SETTLEMENT_REASON_MIN}
                  maxLength={SETTLEMENT_REASON_MAX}
                  placeholder="Contoh: Transfer dibatalkan oleh bank / salah konfirmasi"
                  disabled={pending}
                  required
                  hasError={Boolean(state.fieldErrors.reason)}
                />
                <p className="text-[11px] text-ink-muted">
                  Wajib {SETTLEMENT_REASON_MIN}–{SETTLEMENT_REASON_MAX} karakter.
                </p>
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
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
                  disabled={!canSubmit}
                >
                  {pending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  Konfirmasi Reversal
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
