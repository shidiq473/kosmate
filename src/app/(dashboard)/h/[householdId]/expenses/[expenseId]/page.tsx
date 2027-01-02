import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, FileText, History, PencilLine } from "lucide-react";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import {
  EXPENSE_CATEGORY_LABELS,
  SPLIT_METHOD_LABELS,
  formatDateId,
} from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { ExpenseStatusBadge } from "@/features/expenses/components/expense-status-badge";
import { VoidExpenseDialog } from "@/features/expenses/components/void-expense-dialog";
import { getHouseholdExpenseDetailPageData } from "@/features/expenses/queries";
import {
  buildHouseholdExpenseDetailPath,
  buildHouseholdExpenseEditPath,
  buildHouseholdExpensesPath,
} from "@/features/households/constants";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Detail Pengeluaran · KosMate",
  description:
    "Rincian lengkap pengeluaran bersama, pembagian peserta, dan riwayat versi.",
};

type Params = Promise<{ householdId: string; expenseId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirst(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function formatDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(date);
}

export default async function ExpenseDetailPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { householdId, expenseId } = await params;
  const query = await searchParams;
  const data = await getHouseholdExpenseDetailPageData(householdId, expenseId);
  const expensesPath = buildHouseholdExpensesPath(data.context.household.id);

  if (data.kind === "not_found") {
    return (
      <div className="space-y-6">
        <Link
          href={expensesPath}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-forest"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Kembali ke Daftar Pengeluaran
        </Link>
        <EmptyState
          icon={FileText}
          title="Pengeluaran tidak ditemukan"
          description="Data pengeluaran tidak tersedia di kelompok kos ini atau tautan tidak valid."
          action={
            <Link
              href={expensesPath}
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-muted"
            >
              Lihat Daftar Pengeluaran
            </Link>
          }
        />
      </div>
    );
  }

  const { expense, canAmend, canVoid } = data;
  const editPath = buildHouseholdExpenseEditPath(
    data.context.household.id,
    expense.id
  );
  const created = readFirst(query.created) === "1";
  const replayed = readFirst(query.replayed) === "1";
  const amended = readFirst(query.amended) === "1";
  const voided = readFirst(query.voided) === "1";

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={expensesPath}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-forest"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Kembali ke Daftar Pengeluaran
        </Link>
      </div>

      <PageHeader
        eyebrow={`${EXPENSE_CATEGORY_LABELS[expense.category]} · Versi ${expense.version}`}
        title={expense.title}
        description={`Dicatat oleh ${expense.createdByName} pada ${formatDateTime(expense.createdAt, data.context.household.timezone)}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExpenseStatusBadge status={expense.status} version={expense.version} />
            {canAmend ? (
              <Link
                href={editPath}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
              >
                <PencilLine className="h-3.5 w-3.5 text-forest" strokeWidth={1.75} />
                Ubah (Amend)
              </Link>
            ) : null}
            {canVoid ? (
              <VoidExpenseDialog
                key={`${data.context.household.id}:${expense.id}`}
                householdId={data.context.household.id}
                expenseId={expense.id}
                expenseTitle={expense.title}
                expenseAmountFormatted={expense.amountFormatted}
              />
            ) : null}
          </div>
        }
      />

      {created ? (
        <AuthAlert variant="success" title="Pengeluaran berhasil dicatat">
          Transaksi dan pembagian tiap peserta telah disimpan secara atomik di
          buku besar kelompok kos.
        </AuthAlert>
      ) : null}

      {replayed ? (
        <AuthAlert variant="info" title="Pengiriman ulang aman terdeteksi">
          Pengeluaran ini sudah tercatat sebelumnya. KosMate menampilkan
          transaksi awal tanpa membuat catatan atau audit ganda.
        </AuthAlert>
      ) : null}

      {amended ? (
        <AuthAlert variant="success" title="Perubahan (amend) berhasil disimpan">
          Versi baru telah aktif dan versi sebelumnya disimpan dalam riwayat
          audit di bawah.
        </AuthAlert>
      ) : null}

      {voided ? (
        <AuthAlert variant="warning" title="Pengeluaran telah dibatalkan (void)">
          Rekor historis tetap tersimpan, namun transaksi ini tidak lagi dihitung
          dalam saldo aktif kelompok kos.
        </AuthAlert>
      ) : null}

      {expense.status === "superseded" ? (
        <AuthAlert variant="warning" title="Versi lama (Sudah Direvisi)">
          Versi ini telah digantikan oleh revisi yang lebih baru dan tidak
          dihitung sebagai pengeluaran aktif.
          {expense.voidReason ? (
            <span className="mt-1 block">
              Alasan revisi: <strong>{expense.voidReason}</strong>
            </span>
          ) : null}
          {expense.supersededById ? (
            <Link
              href={buildHouseholdExpenseDetailPath(
                data.context.household.id,
                expense.supersededById
              )}
              className="mt-1 inline-block font-semibold underline"
            >
              Lihat versi pengganti →
            </Link>
          ) : null}
        </AuthAlert>
      ) : null}

      {expense.status === "voided" ? (
        <AuthAlert variant="danger" title="Pengeluaran Dibatalkan (Void)">
          Transaksi ini tidak dihitung sebagai pengeluaran aktif maupun dalam
          perhitungan saldo berjalan.
          {expense.voidReason ? (
            <span className="mt-1 block">
              Alasan pembatalan: <strong>{expense.voidReason}</strong>
            </span>
          ) : null}
          {expense.voidedAt ? (
            <span className="mt-0.5 block text-[11px]">
              Dibatalkan oleh {expense.voidedByName ?? "Pengguna"} pada{" "}
              {formatDateTime(expense.voidedAt, data.context.household.timezone)}.
            </span>
          ) : null}
        </AuthAlert>
      ) : null}

      {/* Summary Grid */}
      <Surface className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-4 sm:p-6">
        <div>
          <p className="text-xs font-medium text-ink-secondary">
            Nominal Total
          </p>
          <p
            className={cn(
              "tabular-money mt-1 text-2xl font-semibold text-ink",
              expense.status !== "active" && "line-through opacity-70"
            )}
          >
            {expense.amountFormatted}
          </p>
        </div>

        <div>
          <p className="text-xs font-medium text-ink-secondary">Dibayar oleh</p>
          <div className="mt-1.5 flex items-center gap-2">
            <AvatarInitials fullName={expense.paidByName} size="sm" />
            <span className="text-sm font-semibold text-ink">
              {expense.paidByName}
            </span>
          </div>
        </div>

        <div>
          <p className="text-xs font-medium text-ink-secondary">
            Tanggal Transaksi
          </p>
          <p className="tabular-money mt-1.5 text-sm font-semibold text-ink">
            {formatDateId(expense.expenseDate, "long")}
          </p>
        </div>

        <div>
          <p className="text-xs font-medium text-ink-secondary">
            Metode Pembagian
          </p>
          <p className="mt-1.5 text-sm font-semibold text-ink">
            {SPLIT_METHOD_LABELS[expense.splitMethod]}
          </p>
        </div>

        {expense.notes ? (
          <div className="border-t border-border pt-4 sm:col-span-2 lg:col-span-4">
            <p className="text-xs font-medium text-ink-secondary">Catatan</p>
            <p className="mt-1 whitespace-pre-line text-sm text-ink">
              {expense.notes}
            </p>
          </div>
        ) : null}
      </Surface>

      {/* Share Breakdown */}
      <Surface className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Rincian Pembagian Peserta
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              {expense.shares.length} peserta · total porsi tepat sama dengan{" "}
              <span className="tabular-money font-medium text-ink">
                {expense.amountFormatted}
              </span>
            </p>
          </div>
          <Badge variant="forest">{SPLIT_METHOD_LABELS[expense.splitMethod]}</Badge>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-muted/60 text-xs font-medium text-ink-secondary">
              <tr>
                <th className="px-5 py-2.5">Anggota</th>
                <th className="px-5 py-2.5">Porsi</th>
                <th className="px-5 py-2.5 text-right">Kewajiban</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-surface">
              {expense.shares.map((share) => (
                <tr key={share.userId}>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2.5">
                      <AvatarInitials fullName={share.fullName} size="sm" />
                      <div>
                        <p className="font-medium text-ink">{share.fullName}</p>
                        {share.memberStatus === "inactive" ? (
                          <p className="text-[11px] text-ink-muted">
                            Mantan anggota (nonaktif)
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td className="tabular-money px-5 py-3 text-xs text-ink-secondary">
                    {share.percentageLabel ?? SPLIT_METHOD_LABELS[expense.splitMethod]}
                  </td>
                  <td className="tabular-money px-5 py-3 text-right font-semibold text-ink">
                    {share.shareAmountFormatted}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-border bg-forest-subtle/50">
              <tr>
                <td
                  colSpan={2}
                  className="px-5 py-2.5 text-xs font-semibold text-forest"
                >
                  Total Teralokasi (Selisih Rp 0)
                </td>
                <td className="tabular-money px-5 py-2.5 text-right text-sm font-semibold text-forest">
                  {expense.amountFormatted}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Surface>

      {/* Version History */}
      <Surface className="overflow-hidden">
        <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-5 py-3.5">
          <History className="h-4 w-4 text-forest" strokeWidth={1.75} />
          <h2 className="text-sm font-semibold text-ink">
            Riwayat Versi ({expense.versionHistory.length})
          </h2>
        </div>

        <ul className="divide-y divide-border">
          {expense.versionHistory.map((item) => (
            <li
              key={item.id}
              className={cn(
                "flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between",
                item.isCurrent && "bg-forest-subtle/30"
              )}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular-money text-xs font-semibold text-ink">
                    Versi {item.version}
                  </span>
                  <ExpenseStatusBadge status={item.status} />
                  {item.isCurrent ? (
                    <Badge variant="forest" className="text-[10px]">
                      Dilihat saat ini
                    </Badge>
                  ) : null}
                </div>
                <p className="truncate text-xs text-ink-secondary">
                  {item.title} · oleh {item.createdByName} ·{" "}
                  {formatDateTime(item.createdAt, data.context.household.timezone)}
                </p>
                {item.voidReason ? (
                  <p className="text-[11px] text-ink-muted">
                    Catatan: {item.voidReason}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center gap-3">
                <span className="tabular-money text-sm font-semibold text-ink">
                  {item.amountFormatted}
                </span>
                {!item.isCurrent ? (
                  <Link
                    href={buildHouseholdExpenseDetailPath(
                      data.context.household.id,
                      item.id
                    )}
                    className="whitespace-nowrap text-xs font-medium text-forest hover:underline"
                  >
                    Buka
                  </Link>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </Surface>
    </div>
  );
}
