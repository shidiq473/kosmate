"use client";

import Link from "next/link";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { Textarea } from "@/components/ui/textarea";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  MAX_TRANSACTION_AMOUNT_IDR,
  SPLIT_METHODS,
  SPLIT_METHOD_LABELS,
  TOTAL_PERCENTAGE_BPS,
  addDaysToIsoDate,
  formatBpsToPercent,
  formatRupiah,
  parseUserRupiahInput,
  type ExpenseCategory,
  type SplitMethod,
} from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { cn } from "@/lib/utils";
import { amendExpenseAction, createExpenseAction } from "../actions";
import {
  EXPENSE_NOTES_MAX,
  EXPENSE_REASON_MAX,
  EXPENSE_REASON_MIN,
  EXPENSE_TITLE_MAX,
  EXPENSE_TITLE_MIN,
} from "../constants";
import {
  INITIAL_EXPENSE_FORM_STATE,
  resolveScopedExpenseFormState,
} from "../errors";
import {
  resolveNextExpenseIdempotencyKey,
  serializeCanonicalExpenseDraftSignature,
} from "../idempotency";
import { computeLiveSplitPreview } from "../live-split-preview";
import type { ExpenseMemberOption } from "../queries";

export interface ExpenseFormInitialValues {
  expenseId?: string;
  title: string;
  amount: string;
  category: ExpenseCategory;
  paidBy: string;
  expenseDate: string;
  splitMethod: SplitMethod;
  notes: string;
  includedUserIds: string[];
  customAmounts?: Record<string, string>;
  percentages?: Record<string, string>;
}

export interface ExpenseFormProps {
  mode: "create" | "amend";
  householdId: string;
  householdTimezone: string;
  todayInTz: string;
  idempotencyKey?: string;
  activeMembers: readonly ExpenseMemberOption[];
  initialValues: ExpenseFormInitialValues;
  cancelHref: string;
}

function generateClientIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-" + Date.now().toString(16).padStart(12, "0");
}

function formatDigitsWithDots(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function buildInitialMap(
  members: readonly ExpenseMemberOption[],
  source?: Record<string, string>
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const m of members) {
    result[m.userId] = source?.[m.userId] ?? "";
  }
  return result;
}

export function ExpenseForm({
  mode,
  householdId,
  householdTimezone,
  todayInTz,
  idempotencyKey,
  activeMembers,
  initialValues,
  cancelHref,
}: ExpenseFormProps) {
  const actionFn = mode === "create" ? createExpenseAction : amendExpenseAction;
  const [rawState, formAction, pending] = useActionState(
    actionFn,
    INITIAL_EXPENSE_FORM_STATE
  );
  const state = resolveScopedExpenseFormState(
    rawState,
    householdId,
    mode === "amend" ? (initialValues.expenseId ?? null) : null
  );

  const [title, setTitle] = useState(initialValues.title);
  const [amount, setAmount] = useState(initialValues.amount);
  const [category, setCategory] = useState<ExpenseCategory>(initialValues.category);
  const [paidBy, setPaidBy] = useState(
    initialValues.paidBy || activeMembers[0]?.userId || ""
  );
  const [expenseDate, setExpenseDate] = useState(initialValues.expenseDate);
  const [splitMethod, setSplitMethod] = useState<SplitMethod>(
    initialValues.splitMethod
  );
  const [notes, setNotes] = useState(initialValues.notes);
  const [amendReason, setAmendReason] = useState("");
  const [includedSet, setIncludedSet] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    const initialSet = new Set(initialValues.includedUserIds);
    for (const m of activeMembers) {
      map[m.userId] = initialSet.size === 0 ? true : initialSet.has(m.userId);
    }
    return map;
  });
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>(() =>
    buildInitialMap(activeMembers, initialValues.customAmounts)
  );
  const [percentages, setPercentages] = useState<Record<string, string>>(() =>
    buildInitialMap(activeMembers, initialValues.percentages)
  );

  const [activeKey, setActiveKey] = useState(
    () => idempotencyKey ?? generateClientIdempotencyKey()
  );
  const lastSubmittedSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (mode !== "create") return;
    if (state.errorCode === "IDEMPOTENCY_KEY_CONFLICT") {
      setActiveKey(generateClientIdempotencyKey());
      lastSubmittedSignatureRef.current = null;
    }
  }, [mode, state]);

  const participantsDraft = useMemo(
    () =>
      activeMembers.map((m) => ({
        userId: m.userId,
        fullName: m.fullName,
        included: Boolean(includedSet[m.userId]),
        customAmount: customAmounts[m.userId] ?? "",
        percentage: percentages[m.userId] ?? "",
      })),
    [activeMembers, includedSet, customAmounts, percentages]
  );

  const sharesPayloadJson = useMemo(
    () =>
      JSON.stringify(
        participantsDraft.map((p) => ({
          userId: p.userId,
          included: p.included,
          customAmount: p.customAmount,
          percentage: p.percentage,
        }))
      ),
    [participantsDraft]
  );

  const currentSignature = useMemo(
    () =>
      serializeCanonicalExpenseDraftSignature({
        householdId,
        title,
        amount,
        category,
        paidBy,
        expenseDate,
        splitMethod,
        notes,
        participants: participantsDraft,
      }),
    [
      householdId,
      title,
      amount,
      category,
      paidBy,
      expenseDate,
      splitMethod,
      notes,
      participantsDraft,
    ]
  );

  function maybeRotateKey(nextSig: string) {
    if (mode !== "create") return;
    const resolution = resolveNextExpenseIdempotencyKey({
      currentKey: activeKey,
      lastSubmittedSignature: lastSubmittedSignatureRef.current,
      nextDraftSignature: nextSig,
      lastErrorCode: state.errorCode,
      generateKey: generateClientIdempotencyKey,
    });
    if (resolution.resetLastSubmitted) {
      setActiveKey(resolution.nextKey);
      lastSubmittedSignatureRef.current = null;
    }
  }

  // Rotate key reactively if any draft field changes after a previous submission
  useEffect(() => {
    if (mode !== "create") return;
    if (lastSubmittedSignatureRef.current === null) return;
    if (currentSignature !== lastSubmittedSignatureRef.current) {
      setActiveKey(generateClientIdempotencyKey());
      lastSubmittedSignatureRef.current = null;
    }
  }, [mode, currentSignature]);

  const preview = useMemo(
    () =>
      computeLiveSplitPreview({
        rawAmount: amount,
        splitMethod,
        participants: participantsDraft,
      }),
    [amount, splitMethod, participantsDraft]
  );

  const maxAllowedDate = useMemo(() => {
    try {
      return addDaysToIsoDate(todayInTz, 1);
    } catch {
      return todayInTz;
    }
  }, [todayInTz]);

  const includedCount = participantsDraft.filter((p) => p.included).length;

  function handleSelectAllParticipants() {
    const next: Record<string, boolean> = {};
    for (const m of activeMembers) next[m.userId] = true;
    setIncludedSet(next);
  }

  function handleDistributeEqualPercentage() {
    const includedIds = activeMembers
      .filter((m) => includedSet[m.userId])
      .map((m) => m.userId)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (includedIds.length === 0) return;
    const count = BigInt(includedIds.length);
    const baseBps = TOTAL_PERCENTAGE_BPS / count;
    const rem = TOTAL_PERCENTAGE_BPS % count;
    const next: Record<string, string> = { ...percentages };
    includedIds.forEach((uid, index) => {
      const bps = baseBps + (BigInt(index) < rem ? 1n : 0n);
      const formatted = formatBpsToPercent(bps).replace("%", "");
      next[uid] = formatted;
    });
    setPercentages(next);
  }

  function handleFillRemainingCustom(targetUserId: string) {
    try {
      const total = BigInt(parseUserRupiahInput(amount));
      let othersSum = 0n;
      for (const p of participantsDraft) {
        if (!p.included || p.userId === targetUserId) continue;
        const raw = p.customAmount.trim();
        if (raw.length > 0) {
          othersSum += BigInt(parseUserRupiahInput(raw, { allowZero: true }));
        }
      }
      const leftover = total - othersSum;
      if (leftover >= 0n) {
        setCustomAmounts((prev) => ({
          ...prev,
          [targetUserId]: formatDigitsWithDots(leftover.toString(10)),
        }));
      }
    } catch {
      // Ignore if total/other inputs are currently incomplete
    }
  }

  function handleSubmit() {
    if (mode === "create") {
      maybeRotateKey(currentSignature);
      lastSubmittedSignatureRef.current = currentSignature;
    }
  }

  const canSubmit = !pending && preview.isValid && activeMembers.length > 0;

  return (
    <form
      action={formAction}
      onSubmit={handleSubmit}
      className="space-y-6"
      noValidate
    >
      <input type="hidden" name="householdId" value={householdId} />
      {mode === "create" ? (
        <input type="hidden" name="idempotencyKey" value={activeKey} />
      ) : (
        <input
          type="hidden"
          name="expenseId"
          value={initialValues.expenseId ?? ""}
        />
      )}
      <input type="hidden" name="splitMethod" value={splitMethod} />
      <input type="hidden" name="sharesPayload" value={sharesPayloadJson} />

      {state.status === "error" && state.message ? (
        <AuthAlert
          variant={
            state.errorCode === "PENDING_SETTLEMENT_CONFLICT"
              ? "warning"
              : "danger"
          }
          title={
            state.errorCode === "PENDING_SETTLEMENT_CONFLICT"
              ? "Konflik Reservasi Pelunasan Tertunda"
              : state.errorCode === "IDEMPOTENCY_KEY_CONFLICT"
                ? "Kunci Pengiriman Diperbarui"
                : "Pengeluaran belum dapat disimpan"
          }
        >
          {state.message}
        </AuthAlert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Form Inputs */}
        <Surface className="space-y-5 p-5 sm:p-6 lg:col-span-7">
          <div className="space-y-1.5">
            <Label htmlFor="expense-title">Judul Pengeluaran</Label>
            <Input
              id="expense-title"
              name="title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              minLength={EXPENSE_TITLE_MIN}
              maxLength={EXPENSE_TITLE_MAX}
              placeholder="Contoh: Token Listrik Januari"
              required
              disabled={pending}
              hasError={Boolean(state.fieldErrors.title)}
              aria-invalid={Boolean(state.fieldErrors.title)}
            />
            {state.fieldErrors.title ? (
              <p className="text-xs text-status-danger">
                {state.fieldErrors.title}
              </p>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="expense-amount">Nominal (Rupiah)</Label>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-medium text-ink-muted">
                  Rp
                </span>
                <Input
                  id="expense-amount"
                  name="amount"
                  inputMode="numeric"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="100.000"
                  required
                  disabled={pending}
                  hasError={Boolean(state.fieldErrors.amount)}
                  aria-invalid={Boolean(state.fieldErrors.amount)}
                  className="tabular-money pl-10 font-medium"
                />
              </div>
              {state.fieldErrors.amount ? (
                <p className="text-xs text-status-danger">
                  {state.fieldErrors.amount}
                </p>
              ) : (
                <p className="text-[11px] text-ink-muted">
                  Bilangan bulat maks. {formatRupiah(MAX_TRANSACTION_AMOUNT_IDR)}.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="expense-category">Kategori</Label>
              <Select
                id="expense-category"
                name="category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                disabled={pending}
                hasError={Boolean(state.fieldErrors.category)}
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {EXPENSE_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </Select>
              {state.fieldErrors.category ? (
                <p className="text-xs text-status-danger">
                  {state.fieldErrors.category}
                </p>
              ) : null}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="expense-paid-by">Dibayar oleh</Label>
              <Select
                id="expense-paid-by"
                name="paidBy"
                value={paidBy}
                onChange={(e) => setPaidBy(e.target.value)}
                disabled={pending}
                hasError={Boolean(state.fieldErrors.paidBy)}
              >
                {activeMembers.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.fullName}
                  </option>
                ))}
              </Select>
              {state.fieldErrors.paidBy ? (
                <p className="text-xs text-status-danger">
                  {state.fieldErrors.paidBy}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="expense-date">Tanggal Pengeluaran</Label>
              <Input
                id="expense-date"
                name="expenseDate"
                type="date"
                value={expenseDate}
                max={maxAllowedDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                required
                disabled={pending}
                hasError={Boolean(state.fieldErrors.expenseDate)}
                className="tabular-money"
              />
              {state.fieldErrors.expenseDate ? (
                <p className="text-xs text-status-danger">
                  {state.fieldErrors.expenseDate}
                </p>
              ) : (
                <p className="text-[11px] text-ink-muted">
                  Zona waktu: {householdTimezone} (maks. H+1).
                </p>
              )}
            </div>
          </div>

          {/* Split method */}
          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Metode Pembagian</Label>
              <Badge variant="neutral" className="text-[11px]">
                {includedCount} / {activeMembers.length} anggota dipilih
              </Badge>
            </div>

            <div
              role="tablist"
              aria-label="Metode pembagian tagihan"
              className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted p-1"
            >
              {SPLIT_METHODS.map((item) => {
                const active = splitMethod === item;
                return (
                  <button
                    key={item}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={pending}
                    onClick={() => setSplitMethod(item)}
                    className={cn(
                      "rounded-md px-2 py-2 text-xs font-medium transition-colors disabled:opacity-60",
                      active
                        ? "bg-surface text-forest shadow-sm"
                        : "text-ink-secondary hover:text-ink"
                    )}
                  >
                    {SPLIT_METHOD_LABELS[item]}
                  </button>
                );
              })}
            </div>

            {/* Participants list */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-ink-secondary">
                  Peserta Aktif
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={handleSelectAllParticipants}
                    className="text-xs font-medium text-forest hover:underline disabled:opacity-50"
                  >
                    Pilih Semua
                  </button>
                  {splitMethod === "percentage" ? (
                    <button
                      type="button"
                      disabled={pending || includedCount === 0}
                      onClick={handleDistributeEqualPercentage}
                      className="text-xs font-medium text-forest hover:underline disabled:opacity-50"
                    >
                      Bagi Rata %
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                {activeMembers.map((member) => {
                  const checked = Boolean(includedSet[member.userId]);
                  return (
                    <div
                      key={member.userId}
                      className={cn(
                        "flex flex-col gap-2.5 px-3 py-2.5 transition-colors sm:flex-row sm:items-center sm:justify-between",
                        checked ? "bg-surface" : "bg-muted/40"
                      )}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={pending}
                          onChange={(e) =>
                            setIncludedSet((prev) => ({
                              ...prev,
                              [member.userId]: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded border-border text-forest accent-forest focus:ring-forest"
                        />
                        <AvatarInitials
                          fullName={member.fullName}
                          size="sm"
                          className="shrink-0"
                        />
                        <span
                          className={cn(
                            "truncate text-sm",
                            checked ? "font-medium text-ink" : "text-ink-muted"
                          )}
                        >
                          {member.fullName}
                        </span>
                      </label>

                      {checked && splitMethod === "custom" ? (
                        <div className="flex items-center gap-2 pl-6 sm:pl-0">
                          <div className="relative w-36">
                            <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-xs text-ink-muted">
                              Rp
                            </span>
                            <Input
                              aria-label={`Nominal kustom ${member.fullName}`}
                              inputMode="numeric"
                              value={customAmounts[member.userId] ?? ""}
                              onChange={(e) =>
                                setCustomAmounts((prev) => ({
                                  ...prev,
                                  [member.userId]: e.target.value,
                                }))
                              }
                              disabled={pending}
                              placeholder="0"
                              className="tabular-money h-8 pl-8 text-right text-xs"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => handleFillRemainingCustom(member.userId)}
                            className="whitespace-nowrap text-[11px] font-medium text-forest hover:underline disabled:opacity-50"
                          >
                            Isi Sisa
                          </button>
                        </div>
                      ) : null}

                      {checked && splitMethod === "percentage" ? (
                        <div className="relative w-28 pl-6 sm:pl-0">
                          <Input
                            aria-label={`Persentase ${member.fullName}`}
                            inputMode="decimal"
                            value={percentages[member.userId] ?? ""}
                            onChange={(e) =>
                              setPercentages((prev) => ({
                                ...prev,
                                [member.userId]: e.target.value,
                              }))
                            }
                            disabled={pending}
                            placeholder="0"
                            className="tabular-money h-8 pr-6 text-right text-xs"
                          />
                          <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-ink-muted">
                            %
                          </span>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {state.fieldErrors.shares ? (
                <p className="text-xs text-status-danger">
                  {state.fieldErrors.shares}
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5 border-t border-border pt-4">
            <Label htmlFor="expense-notes">Catatan (Opsional)</Label>
            <Textarea
              id="expense-notes"
              name="notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={EXPENSE_NOTES_MAX}
              placeholder="Nomor struk, rincian barang, atau keterangan tambahan..."
              disabled={pending}
              hasError={Boolean(state.fieldErrors.notes)}
            />
            {state.fieldErrors.notes ? (
              <p className="text-xs text-status-danger">
                {state.fieldErrors.notes}
              </p>
            ) : (
              <p className="text-[11px] text-ink-muted">
                Maksimal {EXPENSE_NOTES_MAX} karakter.
              </p>
            )}
          </div>

          {mode === "amend" ? (
            <div className="space-y-1.5 border-t border-border pt-4">
              <Label htmlFor="expense-amend-reason">
                Alasan Perubahan (Wajib)
              </Label>
              <Textarea
                id="expense-amend-reason"
                name="amendReason"
                rows={2}
                value={amendReason}
                onChange={(e) => setAmendReason(e.target.value)}
                minLength={EXPENSE_REASON_MIN}
                maxLength={EXPENSE_REASON_MAX}
                placeholder="Contoh: Koreksi nominal sesuai struk terbaru"
                required
                disabled={pending}
                hasError={Boolean(state.fieldErrors.amendReason)}
              />
              {state.fieldErrors.amendReason ? (
                <p className="text-xs text-status-danger">
                  {state.fieldErrors.amendReason}
                </p>
              ) : (
                <p className="text-[11px] text-ink-muted">
                  Versi sebelumnya akan disimpan sebagai riwayat (Direvisi), tidak
                  pernah dihapus ({EXPENSE_REASON_MIN}–{EXPENSE_REASON_MAX}{" "}
                  karakter).
                </p>
              )}
            </div>
          ) : null}
        </Surface>

        {/* Live Split Preview */}
        <div className="lg:col-span-5">
          <Surface className="sticky top-6 overflow-hidden">
            <div className="border-b border-border bg-muted/50 px-5 py-4">
              <h2 className="text-sm font-semibold text-ink">
                Pratinjau Pembagian Tagihan
              </h2>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {splitMethod === "equal"
                  ? "Sisa Rupiah dialokasikan deterministik berdasarkan urutan ID anggota."
                  : splitMethod === "percentage"
                    ? "Menggunakan Hamilton Largest Remainder Method (basis points, total 100%)."
                    : "Total seluruh nominal peserta harus sama persis dengan nominal pengeluaran."}
              </p>
            </div>

            <div className="space-y-4 p-5">
              {preview.rows.length > 0 ? (
                <div className="overflow-hidden rounded-lg border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/70 text-ink-secondary">
                      <tr>
                        <th className="px-3 py-2 font-medium">Peserta</th>
                        <th className="px-3 py-2 font-medium">Porsi</th>
                        <th className="px-3 py-2 text-right font-medium">
                          Kewajiban
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-surface">
                      {preview.rows.map((row) => (
                        <tr key={row.userId}>
                          <td className="px-3 py-2.5 font-medium text-ink">
                            {row.fullName}
                          </td>
                          <td className="tabular-money px-3 py-2.5 text-ink-secondary">
                            {row.percentageLabel ?? "—"}
                          </td>
                          <td className="tabular-money px-3 py-2.5 text-right font-semibold text-ink">
                            {row.shareAmountFormatted}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              <dl className="space-y-2 rounded-lg border border-border bg-canvas px-4 py-3 text-xs">
                <div className="flex items-center justify-between">
                  <dt className="text-ink-secondary">Nominal Pengeluaran</dt>
                  <dd className="tabular-money font-semibold text-ink">
                    {preview.totalAmountFormatted}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-ink-secondary">Total Pembagian</dt>
                  <dd className="tabular-money font-semibold text-ink">
                    {preview.allocatedAmountFormatted}
                  </dd>
                </div>
                {splitMethod === "percentage" && preview.allocatedBps !== null ? (
                  <div className="flex items-center justify-between">
                    <dt className="text-ink-secondary">Total Persentase</dt>
                    <dd
                      className={cn(
                        "tabular-money font-semibold",
                        preview.remainingBps === 0n
                          ? "text-status-success"
                          : "text-status-danger"
                      )}
                    >
                      {formatBpsToPercent(preview.allocatedBps)}
                    </dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between border-t border-border pt-2">
                  <dt className="font-medium text-ink">Selisih</dt>
                  <dd
                    className={cn(
                      "tabular-money font-semibold",
                      preview.isValid
                        ? "text-status-success"
                        : "text-status-danger"
                    )}
                  >
                    {preview.remainingAmountFormatted ?? "—"}
                  </dd>
                </div>
              </dl>

              {preview.isValid ? (
                <div className="flex items-start gap-2 rounded-lg border border-status-success/20 bg-status-success-bg px-3 py-2.5 text-xs text-status-success">
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0"
                    strokeWidth={1.75}
                  />
                  <span>
                    Pembagian tepat seimbang (selisih{" "}
                    <strong className="tabular-money">Rp 0</strong>). Siap
                    disimpan ke buku besar.
                  </span>
                </div>
              ) : (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-status-danger/25 bg-status-danger-bg px-3 py-2.5 text-xs text-status-danger"
                >
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    strokeWidth={1.75}
                  />
                  <span>
                    {preview.errorMessage ?? "Periksa kembali pembagian tagihan."}
                  </span>
                </div>
              )}

              <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
                <Link
                  href={cancelHref}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-border bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-muted"
                >
                  Batal
                </Link>
                <Button
                  type="submit"
                  size="md"
                  disabled={!canSubmit}
                  className="sm:min-w-[10rem]"
                >
                  {pending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {mode === "create" ? "Menyimpan..." : "Menyimpan revisi..."}
                    </>
                  ) : mode === "create" ? (
                    "Simpan Pengeluaran"
                  ) : (
                    "Simpan Perubahan"
                  )}
                </Button>
              </div>
            </div>
          </Surface>
        </div>
      </div>
    </form>
  );
}
