import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, FileText } from "lucide-react";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { formatBpsToPercent } from "@/domain";
import { ExpenseForm } from "@/features/expenses/components/expense-form";
import { getHouseholdExpenseDetailPageData } from "@/features/expenses/queries";
import {
  buildHouseholdExpenseDetailPath,
  buildHouseholdExpensesPath,
} from "@/features/households/constants";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ubah Pengeluaran · KosMate",
  description:
    "Buat versi revisi pengeluaran bersama tanpa menghapus riwayat sebelumnya.",
};

type Params = Promise<{ householdId: string; expenseId: string }>;

function formatPlainAmount(moneyStr: string): string {
  return moneyStr.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export default async function EditExpensePage({
  params,
}: {
  params: Params;
}) {
  const { householdId, expenseId } = await params;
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
          description="Data pengeluaran tidak tersedia di kelompok kos ini."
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

  const detailPath = buildHouseholdExpenseDetailPath(
    data.context.household.id,
    data.expense.id
  );

  if (!data.canAmend) {
    return (
      <div className="space-y-6">
        <Link
          href={detailPath}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-forest"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Kembali ke Detail Pengeluaran
        </Link>
        <ErrorState
          title="Pengeluaran tidak dapat diubah"
          description={
            data.expense.status !== "active"
              ? "Hanya pengeluaran berstatus Aktif yang dapat direvisi (amend). Versi yang sudah direvisi atau dibatalkan bersifat permanen."
              : "Hanya pencatat awal atau Admin aktif kelompok yang dapat mengubah pengeluaran ini."
          }
          action={
            <Link
              href={detailPath}
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-muted"
            >
              Lihat Detail Pengeluaran
            </Link>
          }
        />
      </div>
    );
  }

  const customAmounts: Record<string, string> = {};
  const percentages: Record<string, string> = {};
  for (const s of data.expense.shares) {
    customAmounts[s.userId] = formatPlainAmount(s.shareAmount);
    if (s.percentageBps !== null) {
      percentages[s.userId] = formatBpsToPercent(BigInt(s.percentageBps)).replace(
        "%",
        ""
      );
    }
  }

  const activeIdSet = new Set(data.activeMembers.map((m) => m.userId));
  const initialPaidBy = activeIdSet.has(data.expense.paidBy)
    ? data.expense.paidBy
    : (data.activeMembers[0]?.userId ?? "");
  const includedUserIds = data.expense.shares
    .map((s) => s.userId)
    .filter((uid) => activeIdSet.has(uid));

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={detailPath}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-forest"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Kembali ke Detail Pengeluaran
        </Link>
      </div>

      <PageHeader
        eyebrow={`Revisi dari Versi ${data.expense.version}`}
        title="Ubah Pengeluaran (Amend)"
        description="Perubahan akan membentuk versi baru yang aktif sementara versi sebelumnya tetap disimpan sebagai riwayat audit."
      />

      <ExpenseForm
        key={`${data.context.household.id}:${data.expense.id}:${data.expense.version}`}
        mode="amend"
        householdId={data.context.household.id}
        householdTimezone={data.context.household.timezone}
        todayInTz={data.todayInTz}
        activeMembers={data.activeMembers}
        initialValues={{
          expenseId: data.expense.id,
          title: data.expense.title,
          amount: formatPlainAmount(data.expense.amount),
          category: data.expense.category,
          paidBy: initialPaidBy,
          expenseDate: data.expense.expenseDate,
          splitMethod: data.expense.splitMethod,
          notes: data.expense.notes ?? "",
          includedUserIds,
          customAmounts,
          percentages,
        }}
        cancelHref={detailPath}
      />
    </div>
  );
}
