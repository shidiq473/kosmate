"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Info, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { Textarea } from "@/components/ui/textarea";
import {
  addDaysToIsoDate,
  formatRupiah,
  parseUserRupiahInput,
} from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { recordSettlementAction } from "../actions";
import {
  SETTLEMENT_NOTES_MAX,
  SETTLEMENT_PAYMENT_METHOD_OPTIONS,
} from "../constants";
import {
  INITIAL_RECORD_SETTLEMENT_STATE,
  resolveScopedRecordSettlementState,
} from "../errors";
import {
  resolveNextSettlementIdempotencyKey,
  serializeCanonicalSettlementDraftSignature,
} from "../idempotency";
import type { ManualSettlementPairOption } from "../queries";

export interface SettlementPrefillSignal {
  nonce: number;
  payerId: string;
  payeeId: string;
  amount: string;
}

export interface RecordSettlementPanelProps {
  householdId: string;
  householdTimezone: string;
  todayInTz: string;
  initialIdempotencyKey: string;
  manualPairs: readonly ManualSettlementPairOption[];
  prefill?: SettlementPrefillSignal | null;
}

function generateClientIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-" + Date.now().toString(16).padStart(12, "0");
}

function formatWithDots(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function RecordSettlementPanel({
  householdId,
  householdTimezone,
  todayInTz,
  initialIdempotencyKey,
  manualPairs,
  prefill,
}: RecordSettlementPanelProps) {
  const [rawState, formAction, pending] = useActionState(
    recordSettlementAction,
    INITIAL_RECORD_SETTLEMENT_STATE
  );
  const state = resolveScopedRecordSettlementState(rawState, householdId);

  const pairKeyOf = (payerId: string, payeeId: string) =>
    `${payerId}:${payeeId}`;

  const [selectedPairKey, setSelectedPairKey] = useState(
    manualPairs[0] ? pairKeyOf(manualPairs[0].payerId, manualPairs[0].payeeId) : ""
  );
  const [amount, setAmount] = useState(
    manualPairs[0] ? formatWithDots(manualPairs[0].maxSettleable) : ""
  );
  const [paymentDate, setPaymentDate] = useState(todayInTz);
  const [paymentMethod, setPaymentMethod] = useState<string>(
    SETTLEMENT_PAYMENT_METHOD_OPTIONS[0]
  );
  const [notes, setNotes] = useState("");
  const [copied, setCopied] = useState(false);

  const [activeKey, setActiveKey] = useState(initialIdempotencyKey);
  const lastSubmittedSignatureRef = useRef<string | null>(null);
  const handledPrefillNonceRef = useRef<number | null>(null);

  const selectedPair = useMemo(
    () =>
      manualPairs.find(
        (p) => pairKeyOf(p.payerId, p.payeeId) === selectedPairKey
      ) ?? manualPairs[0] ?? null,
    [manualPairs, selectedPairKey]
  );

  // Sync external quick-fill from DebtSimplificationCard
  useEffect(() => {
    if (!prefill || prefill.nonce === handledPrefillNonceRef.current) return;
    handledPrefillNonceRef.current = prefill.nonce;
    const matchKey = pairKeyOf(prefill.payerId, prefill.payeeId);
    if (manualPairs.some((p) => pairKeyOf(p.payerId, p.payeeId) === matchKey)) {
      setSelectedPairKey(matchKey);
      setAmount(formatWithDots(prefill.amount));
      setActiveKey(generateClientIdempotencyKey());
      lastSubmittedSignatureRef.current = null;
    }
  }, [prefill, manualPairs]);

  // Rotate key on conflict or successful submission
  useEffect(() => {
    if (
      state.errorCode === "IDEMPOTENCY_KEY_CONFLICT" ||
      state.status === "success"
    ) {
      setActiveKey(generateClientIdempotencyKey());
      lastSubmittedSignatureRef.current = null;
    }
  }, [state]);

  const currentSignature = useMemo(
    () =>
      serializeCanonicalSettlementDraftSignature({
        householdId,
        payerId: selectedPair?.payerId ?? "",
        payeeId: selectedPair?.payeeId ?? "",
        amount,
        paymentDate,
        paymentMethod,
        notes,
      }),
    [householdId, selectedPair, amount, paymentDate, paymentMethod, notes]
  );

  useEffect(() => {
    if (lastSubmittedSignatureRef.current === null) return;
    const res = resolveNextSettlementIdempotencyKey({
      currentKey: activeKey,
      lastSubmittedSignature: lastSubmittedSignatureRef.current,
      nextDraftSignature: currentSignature,
      lastErrorCode: state.errorCode,
      generateKey: generateClientIdempotencyKey,
    });
    if (res.resetLastSubmitted) {
      setActiveKey(res.nextKey);
      lastSubmittedSignatureRef.current = null;
    }
  }, [currentSignature, activeKey, state.errorCode]);

  const maxAllowedDate = useMemo(() => {
    try {
      return addDaysToIsoDate(todayInTz, 1);
    } catch {
      return todayInTz;
    }
  }, [todayInTz]);

  const liveCapacityCheck = useMemo(() => {
    if (!selectedPair) return { valid: false, message: null as string | null };
    try {
      const parsed = BigInt(parseUserRupiahInput(amount));
      const maxCap = BigInt(selectedPair.maxSettleable);
      if (parsed > maxCap) {
        return {
          valid: false,
          message: `Nominal melebihi batas tersedia (${formatRupiah(maxCap)}).`,
        };
      }
      return { valid: true, message: null };
    } catch {
      return { valid: false, message: null };
    }
  }, [selectedPair, amount]);

  async function handleCopyPaymentInfo() {
    if (!selectedPair?.payeePaymentInfo) return;
    try {
      await navigator.clipboard.writeText(selectedPair.payeePaymentInfo);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be unavailable on non-HTTPS origins
    }
  }

  function handleSubmit() {
    lastSubmittedSignatureRef.current = currentSignature;
  }

  return (
    <Surface id="catat-pembayaran" className="overflow-hidden">
      <div className="border-b border-border bg-muted/40 px-5 py-4">
        <h2 className="text-sm font-semibold text-ink">
          Catat Pembayaran Pelunasan
        </h2>
        <p className="mt-0.5 text-xs text-ink-secondary">
          Jika dicatat oleh <strong>pembayar</strong>, status awal adalah{" "}
          <span className="font-medium text-status-warning">
            Menunggu Konfirmasi
          </span>
          . Jika dicatat langsung oleh <strong>penerima</strong>, status
          langsung{" "}
          <span className="font-medium text-status-success">Terkonfirmasi</span>
          .
        </p>
      </div>

      <div className="space-y-4 p-5">
        {state.status === "success" && state.message ? (
          <AuthAlert
            variant={state.replayed ? "info" : "success"}
            title={
              state.replayed
                ? "Pengiriman ulang aman terdeteksi"
                : state.settlementStatus === "completed"
                  ? "Pembayaran langsung terkonfirmasi"
                  : "Menunggu konfirmasi penerima"
            }
          >
            {state.message}
          </AuthAlert>
        ) : null}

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

        {manualPairs.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border bg-muted/40 px-4 py-5 text-center text-xs text-ink-secondary">
            Saat ini tidak ada pasangan pelunasan yang melibatkan Anda dengan
            kapasitas saldo terbuka.
          </p>
        ) : (
          <form
            action={formAction}
            onSubmit={handleSubmit}
            className="space-y-4"
            noValidate
          >
            <input type="hidden" name="householdId" value={householdId} />
            <input type="hidden" name="idempotencyKey" value={activeKey} />
            <input
              type="hidden"
              name="payerId"
              value={selectedPair?.payerId ?? ""}
            />
            <input
              type="hidden"
              name="payeeId"
              value={selectedPair?.payeeId ?? ""}
            />

            <div className="space-y-1.5">
              <Label htmlFor="settlement-pair">Pasangan Pembayaran</Label>
              <Select
                id="settlement-pair"
                value={
                  selectedPair
                    ? pairKeyOf(selectedPair.payerId, selectedPair.payeeId)
                    : ""
                }
                onChange={(e) => {
                  const nextKey = e.target.value;
                  setSelectedPairKey(nextKey);
                  const found = manualPairs.find(
                    (p) => pairKeyOf(p.payerId, p.payeeId) === nextKey
                  );
                  if (found) {
                    setAmount(formatWithDots(found.maxSettleable));
                  }
                }}
                disabled={pending}
                hasError={Boolean(state.fieldErrors.pair)}
              >
                {manualPairs.map((p) => (
                  <option
                    key={pairKeyOf(p.payerId, p.payeeId)}
                    value={pairKeyOf(p.payerId, p.payeeId)}
                  >
                    {p.payerName} → {p.payeeName} (maks.{" "}
                    {p.maxSettleableFormatted}) —{" "}
                    {p.callerRoleInPair === "payer"
                      ? "Anda membayar"
                      : "Anda menerima"}
                  </option>
                ))}
              </Select>
              {state.fieldErrors.pair ? (
                <p className="text-xs text-status-danger">
                  {state.fieldErrors.pair}
                </p>
              ) : null}
            </div>

            {selectedPair?.hasOpposingPending ? (
              <AuthAlert variant="warning" title="Ada pending arah sebaliknya">
                Terdapat pembayaran tertunda dari {selectedPair.payeeName} ke{" "}
                {selectedPair.payerName}. Selesaikan atau batalkan pembayaran
                tersebut terlebih dahulu.
              </AuthAlert>
            ) : null}

            {/* Privacy-aware payment info display */}
            {selectedPair ? (
              <div className="rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-ink-secondary">
                      Info Pembayaran Penerima ({selectedPair.payeeName})
                    </p>
                    {selectedPair.payeePaymentInfo ? (
                      <p className="mt-1 break-words font-mono text-xs font-medium text-ink">
                        {selectedPair.payeePaymentInfo}
                      </p>
                    ) : (
                      <p className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-muted">
                        <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                        Tidak dicantumkan atau dibatasi pengaturan privasi
                        penerima.
                      </p>
                    )}
                  </div>
                  {selectedPair.payeePaymentInfo ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCopyPaymentInfo}
                      className="h-7 shrink-0 px-2.5 text-[11px]"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3 w-3 text-status-success" />
                          Disalin
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Salin
                        </>
                      )}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="settlement-amount">Nominal (Rupiah)</Label>
                  {selectedPair ? (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        setAmount(formatWithDots(selectedPair.maxSettleable))
                      }
                      className="tabular-money text-[11px] font-medium text-forest hover:underline disabled:opacity-50"
                    >
                      Isi Maks. ({selectedPair.maxSettleableFormatted})
                    </button>
                  ) : null}
                </div>
                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-medium text-ink-muted">
                    Rp
                  </span>
                  <Input
                    id="settlement-amount"
                    name="amount"
                    inputMode="numeric"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    disabled={pending}
                    hasError={Boolean(
                      state.fieldErrors.amount || liveCapacityCheck.message
                    )}
                    className="tabular-money pl-10 font-medium"
                    placeholder="100.000"
                    required
                  />
                </div>
                {liveCapacityCheck.message ? (
                  <p className="text-xs text-status-danger">
                    {liveCapacityCheck.message}
                  </p>
                ) : state.fieldErrors.amount ? (
                  <p className="text-xs text-status-danger">
                    {state.fieldErrors.amount}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="settlement-date">Tanggal Pembayaran</Label>
                <Input
                  id="settlement-date"
                  name="paymentDate"
                  type="date"
                  value={paymentDate}
                  max={maxAllowedDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  disabled={pending}
                  hasError={Boolean(state.fieldErrors.paymentDate)}
                  className="tabular-money"
                  required
                />
                {state.fieldErrors.paymentDate ? (
                  <p className="text-xs text-status-danger">
                    {state.fieldErrors.paymentDate}
                  </p>
                ) : (
                  <p className="text-[11px] text-ink-muted">
                    Zona waktu: {householdTimezone} (maks. H+1).
                  </p>
                )}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="settlement-method">Metode Pembayaran</Label>
                <Select
                  id="settlement-method"
                  name="paymentMethod"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  disabled={pending}
                >
                  {SETTLEMENT_PAYMENT_METHOD_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="settlement-notes">Catatan (Opsional)</Label>
                <Textarea
                  id="settlement-notes"
                  name="notes"
                  rows={1}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={SETTLEMENT_NOTES_MAX}
                  placeholder="Referensi transfer..."
                  disabled={pending}
                  hasError={Boolean(state.fieldErrors.notes)}
                />
              </div>
            </div>

            {selectedPair ? (
              <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[11px] text-ink-secondary">
                <Info
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-forest"
                  strokeWidth={1.75}
                />
                <span>
                  {selectedPair.callerRoleInPair === "payer"
                    ? `Anda berperan sebagai pembayar. Catatan ini akan masuk ke antrean Menunggu Konfirmasi ${selectedPair.payeeName}.`
                    : `Anda berperan sebagai penerima dana. Pembayaran dari ${selectedPair.payerName} akan langsung berstatus Terkonfirmasi.`}
                </span>
              </div>
            ) : null}

            <div className="flex justify-end border-t border-border pt-3">
              <Button
                type="submit"
                size="md"
                disabled={
                  pending ||
                  !selectedPair ||
                  !liveCapacityCheck.valid ||
                  selectedPair.hasOpposingPending
                }
              >
                {pending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Menyimpan...
                  </>
                ) : selectedPair?.callerRoleInPair === "payee" ? (
                  "Catat & Konfirmasi Lunas"
                ) : (
                  "Catat Pembayaran"
                )}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Surface>
  );
}
