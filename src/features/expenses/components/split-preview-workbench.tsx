"use client";

import * as React from "react";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import {
  DomainError,
  MAX_TRANSACTION_AMOUNT_IDR,
  SPLIT_METHODS,
  SPLIT_METHOD_LABELS,
  type SplitMethod,
  calculateExpenseSharesTransport,
  formatBpsToPercent,
  formatRupiah,
  parseUserRupiahInput,
  sumBigInts,
} from "@/domain";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Surface } from "@/components/ui/surface";
import { cn } from "@/lib/utils";

interface SandboxMember {
  id: string;
  name: string;
}

const SAMPLE_MEMBERS: readonly SandboxMember[] = [
  { id: "member-a", name: "Anisa Putri" },
  { id: "member-b", name: "Budi Pratama" },
  { id: "member-c", name: "Citra Dewi" },
];

export function SplitPreviewWorkbench() {
  const [rawAmount, setRawAmount] = React.useState("100.000");
  const [method, setMethod] = React.useState<SplitMethod>("equal");
  const [customInputs, setCustomInputs] = React.useState<Record<string, string>>({
    "member-a": "35.000",
    "member-b": "35.000",
    "member-c": "30.000",
  });
  const [percentInputs, setPercentInputs] = React.useState<Record<string, string>>({
    "member-a": "33.34",
    "member-b": "33.33",
    "member-c": "33.33",
  });

  const computation = React.useMemo(() => {
    try {
      const totalAmount = parseUserRupiahInput(rawAmount);
      if (method === "equal") {
        const shares = calculateExpenseSharesTransport({
          method: "equal",
          totalAmount,
          participantIds: SAMPLE_MEMBERS.map((m) => m.id),
        });
        return { ok: true as const, totalAmount, shares, error: null };
      }
      if (method === "custom") {
        const shares = calculateExpenseSharesTransport({
          method: "custom",
          totalAmount,
          shares: SAMPLE_MEMBERS.map((m) => ({
            userId: m.id,
            shareAmount: parseUserRupiahInput(customInputs[m.id] ?? "0", {
              allowZero: true,
            }),
          })),
        });
        return { ok: true as const, totalAmount, shares, error: null };
      }
      const shares = calculateExpenseSharesTransport({
        method: "percentage",
        totalAmount,
        shares: SAMPLE_MEMBERS.map((m) => ({
          userId: m.id,
          percentage: percentInputs[m.id] ?? "0",
        })),
      });
      return { ok: true as const, totalAmount, shares, error: null };
    } catch (err) {
      return {
        ok: false as const,
        totalAmount: null,
        shares: [],
        error:
          err instanceof DomainError
            ? err.message
            : "Periksa kembali format angka yang dimasukkan.",
      };
    }
  }, [rawAmount, method, customInputs, percentInputs]);

  const allocatedSum = computation.ok
    ? sumBigInts(computation.shares.map((s) => BigInt(s.shareAmount)))
    : 0n;

  return (
    <Surface className="overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-border bg-muted/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-ink">
            Verifikator Pembagian Tagihan{" "}
            <span className="font-mono text-sm font-medium text-forest">
              (bigint Engine)
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Perhitungan murni lokal via{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-ink">
              src/domain/split-calculator.ts
            </code>{" "}
            — belum terhubung ke database.
          </p>
        </div>
        <Badge variant="forest">
          Maks. {formatRupiah(MAX_TRANSACTION_AMOUNT_IDR)}
        </Badge>
      </div>

      <div className="grid gap-6 p-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <div>
            <Label htmlFor="workbench-amount">Total Pengeluaran (Rupiah)</Label>
            <div className="relative mt-1.5">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-medium text-ink-muted">
                Rp
              </span>
              <Input
                id="workbench-amount"
                inputMode="numeric"
                value={rawAmount}
                onChange={(e) => setRawAmount(e.target.value)}
                hasError={!computation.ok}
                className="tabular-money pl-10 font-medium"
                placeholder="100.000"
              />
            </div>
          </div>

          <div>
            <Label>Metode Pembagian</Label>
            <div
              role="tablist"
              aria-label="Metode pembagian tagihan"
              className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted p-1"
            >
              {SPLIT_METHODS.map((item) => {
                const active = method === item;
                return (
                  <button
                    key={item}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setMethod(item)}
                    className={cn(
                      "rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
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
          </div>

          {method !== "equal" ? (
            <div className="space-y-2.5 border-t border-border pt-4">
              <Label>
                {method === "custom"
                  ? "Nominal per Peserta (Rupiah)"
                  : "Persentase per Peserta (Total 100%)"}
              </Label>
              {SAMPLE_MEMBERS.map((member) => (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-3"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AvatarInitials fullName={member.name} size="sm" />
                    <span className="truncate text-sm text-ink">
                      {member.name}
                    </span>
                  </div>
                  <div className="w-32 shrink-0">
                    {method === "custom" ? (
                      <Input
                        aria-label={`Nominal ${member.name}`}
                        inputMode="numeric"
                        value={customInputs[member.id] ?? ""}
                        onChange={(e) =>
                          setCustomInputs((prev) => ({
                            ...prev,
                            [member.id]: e.target.value,
                          }))
                        }
                        className="tabular-money h-9 text-right"
                      />
                    ) : (
                      <div className="relative">
                        <Input
                          aria-label={`Persentase ${member.name}`}
                          inputMode="decimal"
                          value={percentInputs[member.id] ?? ""}
                          onChange={(e) =>
                            setPercentInputs((prev) => ({
                              ...prev,
                              [member.id]: e.target.value,
                            }))
                          }
                          className="tabular-money h-9 pr-7 text-right"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-ink-muted">
                          %
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex flex-col justify-between lg:col-span-7">
          {computation.ok ? (
            <>
              <div className="overflow-hidden rounded-lg border border-border">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border bg-muted/70 text-xs font-medium text-ink-secondary">
                    <tr>
                      <th className="px-4 py-2.5">Anggota</th>
                      <th className="px-4 py-2.5">Porsi</th>
                      <th className="px-4 py-2.5 text-right">Kewajiban</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-surface">
                    {computation.shares.map((share) => {
                      const member = SAMPLE_MEMBERS.find(
                        (m) => m.id === share.userId
                      );
                      return (
                        <tr key={share.userId}>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <AvatarInitials
                                fullName={member?.name ?? share.userId}
                                size="sm"
                              />
                              <span className="font-medium text-ink">
                                {member?.name ?? share.userId}
                              </span>
                            </div>
                          </td>
                          <td className="tabular-money px-4 py-3 text-ink-secondary">
                            {share.percentageBps !== null
                              ? formatBpsToPercent(BigInt(share.percentageBps))
                              : "Bagi rata"}
                          </td>
                          <td className="tabular-money px-4 py-3 text-right font-semibold text-ink">
                            {formatRupiah(share.shareAmount)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t border-border bg-forest-subtle/60">
                    <tr>
                      <td
                        colSpan={2}
                        className="px-4 py-2.5 text-xs font-medium text-forest"
                      >
                        Total Teralokasi (Selisih Rp 0)
                      </td>
                      <td className="tabular-money px-4 py-2.5 text-right text-sm font-semibold text-forest">
                        {formatRupiah(allocatedSum)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="mt-3 flex items-center gap-2 text-xs text-status-success">
                <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>
                  Invariant terpenuhi: jumlah kewajiban tepat sama dengan{" "}
                  <strong className="tabular-money font-semibold">
                    {formatRupiah(computation.totalAmount)}
                  </strong>
                  .
                </span>
              </div>
            </>
          ) : (
            <div
              role="alert"
              className="flex h-full items-start gap-3 rounded-lg border border-status-danger/25 bg-status-danger-bg p-4"
            >
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-status-danger"
                strokeWidth={1.75}
              />
              <div>
                <p className="text-sm font-semibold text-status-danger">
                  Validasi Pembagian Gagal
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                  {computation.error}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </Surface>
  );
}
