"use client";

import { ArrowRight, CheckCircle2 } from "lucide-react";
import { EmptyState } from "@/components/feedback/empty-state";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Button } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import type { RecommendedTransferView } from "../queries";

export interface DebtSimplificationCardProps {
  transfers: readonly RecommendedTransferView[];
  onQuickFill?: (transfer: RecommendedTransferView) => void;
}

export function DebtSimplificationCard({
  transfers,
  onQuickFill,
}: DebtSimplificationCardProps) {
  return (
    <Surface className="overflow-hidden">
      <div className="border-b border-border bg-muted/40 px-5 py-4">
        <h2 className="text-sm font-semibold text-ink">
          Rekomendasi Pelunasan (Min-Cash-Flow)
        </h2>
        <p className="mt-0.5 text-xs text-ink-secondary">
          Dihitung otomatis dari saldo terproyeksi agar jumlah transfer antar
          penghuni sesedikit mungkin.
        </p>
      </div>

      <div className="p-5">
        {transfers.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="Semua saldo sudah impas"
            description="Tidak ada kewajiban atau piutang terbuka saat ini. Saldo bersih setiap anggota tepat Rp 0."
          />
        ) : (
          <ul className="space-y-3">
            {transfers.map((transfer) => (
              <li
                key={`${transfer.fromUserId}:${transfer.toUserId}`}
                className="flex flex-col gap-3 rounded-lg border border-border bg-canvas px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-ink">
                    <AvatarInitials fullName={transfer.fromName} size="sm" />
                    <span className="truncate">{transfer.fromName}</span>
                  </span>
                  <ArrowRight
                    className="h-4 w-4 shrink-0 text-forest"
                    strokeWidth={2}
                  />
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-ink">
                    <AvatarInitials fullName={transfer.toName} size="sm" />
                    <span className="truncate">{transfer.toName}</span>
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <span className="tabular-money text-sm font-semibold text-forest">
                    {transfer.amountFormatted}
                  </span>

                  {transfer.canCurrentUserRecord && onQuickFill ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => onQuickFill(transfer)}
                    >
                      Catat Pembayaran
                    </Button>
                  ) : (
                    <span className="text-[11px] text-ink-muted">
                      Khusus pihak terkait
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Surface>
  );
}
