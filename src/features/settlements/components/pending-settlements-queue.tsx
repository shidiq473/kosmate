"use client";

import { useActionState, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  BellRing,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldAlert,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Surface } from "@/components/ui/surface";
import { Textarea } from "@/components/ui/textarea";
import { formatDateId } from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import {
  cancelPendingSettlementAction,
  confirmSettlementAction,
  remindOrEscalateSettlementAction,
} from "../actions";
import { SETTLEMENT_REASON_MAX, SETTLEMENT_REASON_MIN } from "../constants";
import {
  INITIAL_SETTLEMENT_MUTATION_STATE,
  resolveScopedSettlementMutationState,
} from "../errors";
import type { PendingSettlementItemView } from "../queries";
import { SettlementStatusBadge } from "./settlement-status-badge";

export interface PendingSettlementsQueueProps {
  householdId: string;
  items: readonly PendingSettlementItemView[];
}

function PendingItemCard({
  householdId,
  item,
}: {
  householdId: string;
  item: PendingSettlementItemView;
}) {
  const [confirmRaw, confirmAction, confirmPending] = useActionState(
    confirmSettlementAction,
    INITIAL_SETTLEMENT_MUTATION_STATE
  );
  const [cancelRaw, cancelAction, cancelPending] = useActionState(
    cancelPendingSettlementAction,
    INITIAL_SETTLEMENT_MUTATION_STATE
  );
  const [followRaw, followAction, followPending] = useActionState(
    remindOrEscalateSettlementAction,
    INITIAL_SETTLEMENT_MUTATION_STATE
  );

  const confirmState = resolveScopedSettlementMutationState(
    confirmRaw,
    householdId,
    item.id
  );
  const cancelState = resolveScopedSettlementMutationState(
    cancelRaw,
    householdId,
    item.id
  );
  const followState = resolveScopedSettlementMutationState(
    followRaw,
    householdId,
    item.id
  );

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [escalateOpen, setEscalateOpen] = useState(false);
  const [escalateNote, setEscalateNote] = useState("");

  useEffect(() => {
    if (cancelState.status === "success") {
      setCancelOpen(false);
      setCancelReason("");
    }
  }, [cancelState]);

  useEffect(() => {
    if (followState.status === "success" && followState.action === "escalate") {
      setEscalateOpen(false);
      setEscalateNote("");
    }
  }, [followState]);

  useEffect(() => {
    if (!cancelOpen && !escalateOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (cancelOpen && !cancelPending) setCancelOpen(false);
        if (escalateOpen && !followPending) setEscalateOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [cancelOpen, escalateOpen, cancelPending, followPending]);

  const anyFeedback =
    confirmState.status !== "idle"
      ? confirmState
      : cancelState.status !== "idle"
        ? cancelState
        : followState.status !== "idle"
          ? followState
          : null;

  const trimmedCancelLen = cancelReason.trim().length;
  const canSubmitCancel = item.cancelRequiresReason
    ? trimmedCancelLen >= SETTLEMENT_REASON_MIN &&
      trimmedCancelLen <= SETTLEMENT_REASON_MAX
    : trimmedCancelLen === 0 ||
      (trimmedCancelLen >= SETTLEMENT_REASON_MIN &&
        trimmedCancelLen <= SETTLEMENT_REASON_MAX);

  const trimmedEscalateLen = escalateNote.trim().length;
  const canSubmitEscalate =
    trimmedEscalateLen >= SETTLEMENT_REASON_MIN &&
    trimmedEscalateLen <= SETTLEMENT_REASON_MAX;

  return (
    <li className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
            <span>{item.payerName}</span>
            <ArrowRight className="h-3.5 w-3.5 text-forest" strokeWidth={2} />
            <span>{item.payeeName}</span>
          </div>
          <p className="tabular-money text-xs text-ink-secondary">
            Tanggal {formatDateId(item.paymentDate)}
            {item.paymentMethod ? ` · ${item.paymentMethod}` : ""} · Dicatat{" "}
            {item.createdByName}
          </p>
          {item.notes ? (
            <p className="text-xs text-ink-muted">Catatan: {item.notes}</p>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
          <p className="tabular-money text-base font-semibold text-ink">
            {item.amountFormatted}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <SettlementStatusBadge lifecycleKind="pending" />
            {item.isStale ? (
              <Badge variant="warning" className="gap-1 text-[10px]">
                <Clock className="h-3 w-3" />
                Perlu Ditindaklanjuti (&gt;72 jam)
              </Badge>
            ) : null}
            {item.isEscalated ? (
              <Badge variant="danger" className="gap-1 text-[10px]">
                <ShieldAlert className="h-3 w-3" />
                Dieskalasi
              </Badge>
            ) : null}
          </div>
        </div>
      </div>

      {item.isEscalated && item.escalationNote ? (
        <div className="flex items-start gap-2 rounded-lg border border-status-danger/20 bg-status-danger-bg px-3 py-2 text-xs text-status-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>
            Eskalasi oleh <strong>{item.escalatedByName ?? "Pihak terkait"}</strong>
            : {item.escalationNote}
          </span>
        </div>
      ) : null}

      {anyFeedback && anyFeedback.message ? (
        <AuthAlert
          variant={anyFeedback.status === "success" ? "success" : "danger"}
        >
          {anyFeedback.message}
        </AuthAlert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {item.canConfirm ? (
          <form action={confirmAction}>
            <input type="hidden" name="householdId" value={householdId} />
            <input type="hidden" name="settlementId" value={item.id} />
            <Button type="submit" size="sm" disabled={confirmPending}>
              {confirmPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.85} />
              )}
              Konfirmasi Diterima
            </Button>
          </form>
        ) : null}

        {item.canRemind ? (
          <form action={followAction}>
            <input type="hidden" name="householdId" value={householdId} />
            <input type="hidden" name="settlementId" value={item.id} />
            <input type="hidden" name="action" value="remind" />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={followPending || !item.remindAvailableNow}
              title={
                item.remindAvailableNow
                  ? "Kirim pengingat ke penerima"
                  : "Pengingat dapat dikirim ulang setelah jeda 24 jam"
              }
            >
              {followPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BellRing className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              {item.remindAvailableNow ? "Ingatkan" : "Sudah Diingatkan (<24j)"}
            </Button>
          </form>
        ) : null}

        {item.canEscalate ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setEscalateOpen(true)}
          >
            <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.75} />
            Eskalasi Admin
          </Button>
        ) : null}

        {item.canCancel ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setCancelOpen(true)}
            className="border-status-danger/30 text-status-danger hover:bg-status-danger-bg hover:text-status-danger"
          >
            <Ban className="h-3.5 w-3.5" strokeWidth={1.75} />
            Batalkan
          </Button>
        ) : null}
      </div>

      {/* Cancel Modal */}
      {cancelOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[1px]"
          onClick={() => {
            if (!cancelPending) setCancelOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`cancel-settlement-title-${item.id}`}
            className="w-full max-w-md overflow-hidden rounded-xl border border-border bg-surface shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div>
                <h3
                  id={`cancel-settlement-title-${item.id}`}
                  className="text-base font-semibold text-ink"
                >
                  Batalkan Pelunasan Pending?
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Reservasi saldo akan dilepas. Status dibatalkan bersifat
                  permanen.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                disabled={cancelPending}
                onClick={() => setCancelOpen(false)}
                className="rounded-md p-1 text-ink-muted hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form action={cancelAction} className="space-y-4 p-5" noValidate>
              <input type="hidden" name="householdId" value={householdId} />
              <input type="hidden" name="settlementId" value={item.id} />

              <p className="rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-ink">
                {item.payerName} → {item.payeeName} ·{" "}
                <strong className="tabular-money">{item.amountFormatted}</strong>
              </p>

              {cancelState.status === "error" && cancelState.message ? (
                <AuthAlert variant="danger">{cancelState.message}</AuthAlert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor={`cancel-reason-${item.id}`}>
                  Alasan Pembatalan{" "}
                  {item.cancelRequiresReason ? "(Wajib)" : "(Opsional)"}
                </Label>
                <Textarea
                  id={`cancel-reason-${item.id}`}
                  name="reason"
                  rows={3}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  maxLength={SETTLEMENT_REASON_MAX}
                  placeholder={
                    item.cancelRequiresReason
                      ? "Jelaskan alasan penolakan / pembatalan (min. 3 karakter)"
                      : "Opsional (bila diisi, 3–500 karakter)"
                  }
                  disabled={cancelPending}
                  required={item.cancelRequiresReason}
                  hasError={Boolean(cancelState.fieldErrors.reason)}
                />
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={cancelPending}
                  onClick={() => setCancelOpen(false)}
                >
                  Kembali
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  size="sm"
                  disabled={cancelPending || !canSubmitCancel}
                >
                  {cancelPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  Konfirmasi Batalkan
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Escalate Modal */}
      {escalateOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[1px]"
          onClick={() => {
            if (!followPending) setEscalateOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`escalate-settlement-title-${item.id}`}
            className="w-full max-w-md overflow-hidden rounded-xl border border-border bg-surface shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div>
                <h3
                  id={`escalate-settlement-title-${item.id}`}
                  className="text-base font-semibold text-ink"
                >
                  Eskalasi ke Admin Kelompok
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Beri tahu Admin untuk membantu konfirmasi atau resolusi
                  manual.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                disabled={followPending}
                onClick={() => setEscalateOpen(false)}
                className="rounded-md p-1 text-ink-muted hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form action={followAction} className="space-y-4 p-5" noValidate>
              <input type="hidden" name="householdId" value={householdId} />
              <input type="hidden" name="settlementId" value={item.id} />
              <input type="hidden" name="action" value="escalate" />

              {followState.status === "error" &&
              followState.action === "escalate" &&
              followState.message ? (
                <AuthAlert variant="danger">{followState.message}</AuthAlert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor={`escalate-note-${item.id}`}>
                  Catatan Eskalasi (Wajib)
                </Label>
                <Textarea
                  id={`escalate-note-${item.id}`}
                  name="note"
                  rows={3}
                  value={escalateNote}
                  onChange={(e) => setEscalateNote(e.target.value)}
                  minLength={SETTLEMENT_REASON_MIN}
                  maxLength={SETTLEMENT_REASON_MAX}
                  placeholder="Contoh: Dana sudah ditransfer sejak 3 hari lalu, belum dikonfirmasi"
                  disabled={followPending}
                  required
                  hasError={Boolean(followState.fieldErrors.note)}
                />
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={followPending}
                  onClick={() => setEscalateOpen(false)}
                >
                  Kembali
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={followPending || !canSubmitEscalate}
                >
                  {followPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  Kirim Eskalasi
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function PendingSettlementsQueue({
  householdId,
  items,
}: PendingSettlementsQueueProps) {
  if (items.length === 0) return null;

  return (
    <Surface className="overflow-hidden border-status-warning/30">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-status-warning-bg/70 px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-ink">
            Menunggu Konfirmasi ({items.length})
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Pembayaran ini mereservasi kapasitas pelunasan namun belum mengubah
            saldo terkonfirmasi. Tidak ada pembatalan otomatis meskipun melewati
            72 jam.
          </p>
        </div>
      </div>

      <ul className="divide-y divide-border bg-surface">
        {items.map((item) => (
          <PendingItemCard
            key={`${householdId}:${item.id}`}
            householdId={householdId}
            item={item}
          />
        ))}
      </ul>
    </Surface>
  );
}
