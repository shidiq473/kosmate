import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, History, X } from "lucide-react";
import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { formatDateId } from "@/domain";
import {
  SETTLEMENT_HISTORY_PAGE_SIZE,
  SETTLEMENT_HISTORY_STATUS_FILTERS,
  SETTLEMENT_HISTORY_STATUS_FILTER_LABELS,
} from "../constants";
import type { SettlementHistoryItemView } from "../queries";
import type { ParsedSettlementHistoryFilters } from "../schemas";
import { ReverseSettlementDialog } from "./reverse-settlement-dialog";
import { SettlementStatusBadge } from "./settlement-status-badge";

export interface SettlementHistorySectionProps {
  householdId: string;
  basePath: string;
  filters: ParsedSettlementHistoryFilters;
  members: readonly { userId: string; fullName: string; status: string }[];
  items: readonly SettlementHistoryItemView[];
  totalCount: number;
  totalPages: number;
}

function buildPageHref(
  basePath: string,
  filters: ParsedSettlementHistoryFilters,
  targetPage: number
): string {
  const sp = new URLSearchParams();
  if (filters.status && filters.status !== "all") sp.set("status", filters.status);
  if (filters.member) sp.set("member", filters.member);
  if (filters.from) sp.set("from", filters.from);
  if (filters.to) sp.set("to", filters.to);
  if (targetPage > 1) sp.set("page", String(targetPage));
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export function SettlementHistorySection({
  householdId,
  basePath,
  filters,
  members,
  items,
  totalCount,
  totalPages,
}: SettlementHistorySectionProps) {
  const startRow =
    totalCount === 0 ? 0 : (filters.page - 1) * SETTLEMENT_HISTORY_PAGE_SIZE + 1;
  const endRow = Math.min(filters.page * SETTLEMENT_HISTORY_PAGE_SIZE, totalCount);

  return (
    <Surface className="overflow-hidden">
      <div className="border-b border-border bg-muted/40 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-forest" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-ink">
              Riwayat Pelunasan &amp; Reversal
            </h2>
          </div>
          {totalCount > 0 ? (
            <span className="tabular-money text-xs text-ink-secondary">
              {startRow}–{endRow} dari {totalCount} catatan
            </span>
          ) : null}
        </div>

        <form
          method="GET"
          action={basePath}
          aria-label="Filter riwayat pelunasan"
          className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-12"
        >
          <div className="space-y-1 lg:col-span-3">
            <Label htmlFor="settlement-filter-status" className="text-xs">
              Status
            </Label>
            <Select
              id="settlement-filter-status"
              name="status"
              defaultValue={filters.status}
              className="h-9 text-xs"
            >
              {SETTLEMENT_HISTORY_STATUS_FILTERS.map((opt) => (
                <option key={opt} value={opt}>
                  {SETTLEMENT_HISTORY_STATUS_FILTER_LABELS[opt]}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1 lg:col-span-3">
            <Label htmlFor="settlement-filter-member" className="text-xs">
              Anggota
            </Label>
            <Select
              id="settlement-filter-member"
              name="member"
              defaultValue={filters.member}
              className="h-9 text-xs"
            >
              <option value="">Semua Anggota</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.fullName}
                  {m.status === "inactive" ? " (Nonaktif)" : ""}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1 lg:col-span-2">
            <Label htmlFor="settlement-filter-from" className="text-xs">
              Dari Tanggal
            </Label>
            <Input
              id="settlement-filter-from"
              name="from"
              type="date"
              defaultValue={filters.from}
              className="tabular-money h-9 text-xs"
            />
          </div>

          <div className="space-y-1 lg:col-span-2">
            <Label htmlFor="settlement-filter-to" className="text-xs">
              Sampai Tanggal
            </Label>
            <Input
              id="settlement-filter-to"
              name="to"
              type="date"
              defaultValue={filters.to}
              className="tabular-money h-9 text-xs"
            />
          </div>

          <div className="flex items-end gap-2 lg:col-span-2">
            <Button type="submit" size="sm" className="h-9 flex-1">
              Filter
            </Button>
            {filters.hasActiveFilters ? (
              <Link
                href={basePath}
                aria-label="Reset filter"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-ink-secondary hover:bg-muted"
              >
                <X className="h-3.5 w-3.5" />
              </Link>
            ) : null}
          </div>
        </form>
      </div>

      {items.length === 0 ? (
        <div className="p-5">
          <EmptyState
            icon={History}
            title={
              filters.hasActiveFilters
                ? "Tidak ada pelunasan sesuai filter"
                : "Belum ada riwayat pelunasan"
            }
            description={
              filters.hasActiveFilters
                ? "Ubah filter status, anggota, atau tanggal untuk melihat riwayat lainnya."
                : "Catatan pembayaran yang Anda ajukan atau konfirmasi akan muncul di sini."
            }
          />
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/60 text-xs font-medium text-ink-secondary">
                <tr>
                  <th className="px-5 py-2.5">Transaksi</th>
                  <th className="px-4 py-2.5">Tanggal</th>
                  <th className="px-4 py-2.5">Metode / Catatan</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Nominal</th>
                  <th className="px-5 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <span>{item.payerName}</span>
                        <ArrowRight className="h-3 w-3 text-forest" strokeWidth={2} />
                        <span>{item.payeeName}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        Dicatat {item.createdByName}
                        {item.confirmedByName && item.lifecycleKind !== "pending"
                          ? ` · Konfirmasi ${item.confirmedByName}`
                          : ""}
                      </p>
                      {item.cancelReason ? (
                        <p className="mt-0.5 text-[11px] text-status-danger">
                          Alasan batal: {item.cancelReason}
                        </p>
                      ) : null}
                      {item.reversalReason ? (
                        <p className="mt-0.5 text-[11px] text-status-danger">
                          Alasan reversal: {item.reversalReason}
                        </p>
                      ) : null}
                    </td>
                    <td className="tabular-money whitespace-nowrap px-4 py-3 text-xs text-ink-secondary">
                      {formatDateId(item.paymentDate)}
                    </td>
                    <td className="max-w-[14rem] px-4 py-3 text-xs text-ink-secondary">
                      <span className="block truncate">
                        {item.paymentMethod ?? "—"}
                      </span>
                      {item.notes ? (
                        <span className="block truncate text-[11px] text-ink-muted">
                          {item.notes}
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <SettlementStatusBadge lifecycleKind={item.lifecycleKind} />
                    </td>
                    <td className="tabular-money whitespace-nowrap px-4 py-3 text-right text-sm font-semibold text-ink">
                      {item.amountFormatted}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      {item.canReverse ? (
                        <ReverseSettlementDialog
                          key={`${householdId}:${item.id}`}
                          householdId={householdId}
                          settlementId={item.id}
                          payerName={item.payerName}
                          payeeName={item.payeeName}
                          amountFormatted={item.amountFormatted}
                        />
                      ) : (
                        <span className="text-[11px] text-ink-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="divide-y divide-border md:hidden">
            {items.map((item) => (
              <li key={item.id} className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-ink">
                      <span>{item.payerName}</span>
                      <ArrowRight className="h-3 w-3 text-forest" strokeWidth={2} />
                      <span>{item.payeeName}</span>
                    </div>
                    <p className="tabular-money mt-0.5 text-[11px] text-ink-muted">
                      {formatDateId(item.paymentDate)}
                      {item.paymentMethod ? ` · ${item.paymentMethod}` : ""}
                    </p>
                  </div>
                  <p className="tabular-money shrink-0 text-sm font-semibold text-ink">
                    {item.amountFormatted}
                  </p>
                </div>

                {item.cancelReason ? (
                  <p className="text-[11px] text-status-danger">
                    Alasan batal: {item.cancelReason}
                  </p>
                ) : null}
                {item.reversalReason ? (
                  <p className="text-[11px] text-status-danger">
                    Alasan reversal: {item.reversalReason}
                  </p>
                ) : null}

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <SettlementStatusBadge lifecycleKind={item.lifecycleKind} />
                  {item.canReverse ? (
                    <ReverseSettlementDialog
                      key={`${householdId}:m:${item.id}`}
                      householdId={householdId}
                      settlementId={item.id}
                      payerName={item.payerName}
                      payeeName={item.payeeName}
                      amountFormatted={item.amountFormatted}
                    />
                  ) : null}
                </div>
              </li>
            ))}
          </ul>

          {totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-border bg-muted/30 px-4 py-3 text-xs">
              {filters.page > 1 ? (
                <Link
                  href={buildPageHref(basePath, filters, filters.page - 1)}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-3 font-medium text-ink hover:bg-muted"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Sebelumnya
                </Link>
              ) : (
                <span className="inline-flex h-8 items-center gap-1 rounded-md border border-border/50 bg-muted/40 px-3 text-ink-muted">
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Sebelumnya
                </span>
              )}
              <span className="tabular-money text-ink-secondary">
                {filters.page} / {totalPages}
              </span>
              {filters.page < totalPages ? (
                <Link
                  href={buildPageHref(basePath, filters, filters.page + 1)}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-3 font-medium text-ink hover:bg-muted"
                >
                  Berikutnya
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              ) : (
                <span className="inline-flex h-8 items-center gap-1 rounded-md border border-border/50 bg-muted/40 px-3 text-ink-muted">
                  Berikutnya
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              )}
            </div>
          ) : null}
        </>
      )}
    </Surface>
  );
}
