import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus, ReceiptText } from "lucide-react";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import {
  EXPENSE_CATEGORY_LABELS,
  SPLIT_METHOD_LABELS,
  formatDateId,
} from "@/domain";
import { ExpenseFilters } from "@/features/expenses/components/expense-filters";
import { ExpenseStatusBadge } from "@/features/expenses/components/expense-status-badge";
import { EXPENSE_LIST_PAGE_SIZE } from "@/features/expenses/constants";
import { getHouseholdExpensesListPageData } from "@/features/expenses/queries";
import {
  buildHouseholdExpenseDetailPath,
  buildHouseholdExpensesPath,
  buildHouseholdNewExpensePath,
} from "@/features/households/constants";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pengeluaran · KosMate",
  description:
    "Daftar pengeluaran bersama dan pembagian tagihan kelompok kos Anda.",
};

type Params = Promise<{ householdId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function buildPageHref(
  basePath: string,
  filters: {
    q: string;
    category: string;
    payer: string;
    status: string;
    from: string;
    to: string;
  },
  targetPage: number
): string {
  const sp = new URLSearchParams();
  if (filters.q) sp.set("q", filters.q);
  if (filters.category) sp.set("category", filters.category);
  if (filters.payer) sp.set("payer", filters.payer);
  if (filters.status && filters.status !== "active_voided") {
    sp.set("status", filters.status);
  }
  if (filters.from) sp.set("from", filters.from);
  if (filters.to) sp.set("to", filters.to);
  if (targetPage > 1) sp.set("page", String(targetPage));
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export default async function HouseholdExpensesPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { householdId } = await params;
  const query = await searchParams;
  const data = await getHouseholdExpensesListPageData(householdId, query);

  const expensesPath = buildHouseholdExpensesPath(data.context.household.id);
  const newExpensePath = buildHouseholdNewExpensePath(data.context.household.id);
  const startRow =
    data.totalCount === 0
      ? 0
      : (data.filters.page - 1) * EXPENSE_LIST_PAGE_SIZE + 1;
  const endRow = Math.min(
    data.filters.page * EXPENSE_LIST_PAGE_SIZE,
    data.totalCount
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Pengeluaran & Pembagian"
        title="Pengeluaran Bersama"
        description={`Catat dan pantau seluruh pengeluaran di ${data.context.household.name} dengan perhitungan integer Rupiah presisi.`}
        actions={
          <Link
            href={newExpensePath}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-forest px-3.5 text-xs font-medium text-white transition-colors hover:bg-forest-hover sm:text-sm"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
            Tambah Pengeluaran
          </Link>
        }
      />

      <ExpenseFilters
        key={data.context.household.id}
        actionPath={expensesPath}
        filters={data.filters}
        members={data.members}
      />

      {data.items.length === 0 ? (
        data.hasAnyExpenses ? (
          <EmptyState
            icon={ReceiptText}
            title="Tidak ada pengeluaran sesuai filter"
            description="Ubah kata kunci pencarian, rentang tanggal, kategori, atau pembayar untuk melihat transaksi lainnya."
            action={
              <Link
                href={expensesPath}
                className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
              >
                Reset Filter
              </Link>
            }
          />
        ) : (
          <EmptyState
            icon={ReceiptText}
            title="Belum ada pengeluaran tercatat"
            description="Mulai catat tagihan listrik, internet, galon, atau belanja bersama agar pembagian antar penghuni kos tercatat transparan."
            action={
              <Link
                href={newExpensePath}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-forest px-4 text-xs font-medium text-white transition-colors hover:bg-forest-hover"
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                Catat Pengeluaran Pertama
              </Link>
            }
          />
        )
      ) : (
        <Surface className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5 text-xs text-ink-secondary">
            <span>
              Menampilkan{" "}
              <strong className="tabular-money font-semibold text-ink">
                {startRow}–{endRow}
              </strong>{" "}
              dari{" "}
              <strong className="tabular-money font-semibold text-ink">
                {data.totalCount}
              </strong>{" "}
              transaksi
            </span>
            <span className="tabular-money text-ink-muted">
              Halaman {data.filters.page} / {data.totalPages}
            </span>
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/60 text-xs font-medium text-ink-secondary">
                <tr>
                  <th className="px-4 py-3">Pengeluaran</th>
                  <th className="px-4 py-3">Tanggal</th>
                  <th className="px-4 py-3">Pembayar</th>
                  <th className="px-4 py-3">Peserta</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {data.items.map((item) => {
                  const detailHref = buildHouseholdExpenseDetailPath(
                    data.context.household.id,
                    item.id
                  );
                  const isMuted = item.status !== "active";
                  return (
                    <tr
                      key={item.id}
                      className="transition-colors hover:bg-muted/30"
                    >
                      <td className="px-4 py-3">
                        <Link
                          href={detailHref}
                          className={cn(
                            "font-medium text-ink hover:text-forest hover:underline",
                            isMuted && "line-through opacity-75"
                          )}
                        >
                          {item.title}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge variant="neutral" className="text-[10px]">
                            {EXPENSE_CATEGORY_LABELS[item.category]}
                          </Badge>
                          <span className="text-[11px] text-ink-muted">
                            {SPLIT_METHOD_LABELS[item.splitMethod]}
                          </span>
                        </div>
                      </td>
                      <td className="tabular-money whitespace-nowrap px-4 py-3 text-xs text-ink-secondary">
                        {formatDateId(item.expenseDate)}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-ink">
                        {item.paidByName}
                      </td>
                      <td className="px-4 py-3 text-xs text-ink-secondary">
                        <span className="block max-w-[11rem] truncate">
                          {item.participantSummary}
                        </span>
                        <span className="tabular-money text-[11px] text-ink-muted">
                          {item.participantCount} orang
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <ExpenseStatusBadge
                          status={item.status}
                          version={item.version}
                        />
                      </td>
                      <td
                        className={cn(
                          "tabular-money whitespace-nowrap px-4 py-3 text-right font-semibold text-ink",
                          isMuted && "line-through opacity-70"
                        )}
                      >
                        {item.amountFormatted}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="divide-y divide-border md:hidden">
            {data.items.map((item) => {
              const detailHref = buildHouseholdExpenseDetailPath(
                data.context.household.id,
                item.id
              );
              const isMuted = item.status !== "active";
              return (
                <li key={item.id}>
                  <Link
                    href={detailHref}
                    className="block space-y-2 p-4 transition-colors hover:bg-muted/30"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p
                          className={cn(
                            "truncate text-sm font-semibold text-ink",
                            isMuted && "line-through opacity-75"
                          )}
                        >
                          {item.title}
                        </p>
                        <p className="tabular-money mt-0.5 text-xs text-ink-muted">
                          {formatDateId(item.expenseDate)} · Dibayar{" "}
                          {item.paidByName}
                        </p>
                      </div>
                      <p
                        className={cn(
                          "tabular-money shrink-0 text-sm font-semibold text-ink",
                          isMuted && "line-through opacity-70"
                        )}
                      >
                        {item.amountFormatted}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="neutral" className="text-[10px]">
                          {EXPENSE_CATEGORY_LABELS[item.category]}
                        </Badge>
                        <span className="text-[11px] text-ink-secondary">
                          {item.participantCount} peserta
                        </span>
                      </div>
                      <ExpenseStatusBadge
                        status={item.status}
                        version={item.version}
                      />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>

          {/* Pagination */}
          {data.totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-border bg-muted/30 px-4 py-3 text-xs">
              {data.filters.page > 1 ? (
                <Link
                  href={buildPageHref(
                    expensesPath,
                    data.filters,
                    data.filters.page - 1
                  )}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-3 font-medium text-ink hover:bg-muted"
                >
                  <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Sebelumnya
                </Link>
              ) : (
                <span className="inline-flex h-8 items-center gap-1 rounded-md border border-border/50 bg-muted/40 px-3 text-ink-muted">
                  <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Sebelumnya
                </span>
              )}

              <span className="tabular-money text-ink-secondary">
                {data.filters.page} / {data.totalPages}
              </span>

              {data.filters.page < data.totalPages ? (
                <Link
                  href={buildPageHref(
                    expensesPath,
                    data.filters,
                    data.filters.page + 1
                  )}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-3 font-medium text-ink hover:bg-muted"
                >
                  Berikutnya
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </Link>
              ) : (
                <span className="inline-flex h-8 items-center gap-1 rounded-md border border-border/50 bg-muted/40 px-3 text-ink-muted">
                  Berikutnya
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
              )}
            </div>
          ) : null}
        </Surface>
      )}
    </div>
  );
}
