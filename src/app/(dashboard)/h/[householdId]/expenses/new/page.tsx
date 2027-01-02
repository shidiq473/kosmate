import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ExpenseForm } from "@/features/expenses/components/expense-form";
import { getHouseholdExpenseFormPageData } from "@/features/expenses/queries";
import { buildHouseholdExpensesPath } from "@/features/households/constants";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Tambah Pengeluaran · KosMate",
  description: "Catat pengeluaran bersama baru dan pembagian tagihan.",
};

type Params = Promise<{ householdId: string }>;

export default async function NewExpensePage({
  params,
}: {
  params: Params;
}) {
  const { householdId } = await params;
  const data = await getHouseholdExpenseFormPageData(householdId);
  const expensesPath = buildHouseholdExpensesPath(data.context.household.id);
  const idempotencyKey = randomUUID();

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
        eyebrow="Catat Transaksi Baru"
        title="Tambah Pengeluaran"
        description={`Catat pengeluaran untuk ${data.context.household.name}. Pembagian dihitung ulang dan diverifikasi secara atomik di PostgreSQL.`}
      />

      <ExpenseForm
        key={`${data.context.household.id}:new`}
        mode="create"
        householdId={data.context.household.id}
        householdTimezone={data.context.household.timezone}
        todayInTz={data.todayInTz}
        idempotencyKey={idempotencyKey}
        activeMembers={data.activeMembers}
        initialValues={{
          title: "",
          amount: "",
          category: "utilities",
          paidBy: data.context.userId,
          expenseDate: data.defaultExpenseDate,
          splitMethod: "equal",
          notes: "",
          includedUserIds: data.activeMembers.map((m) => m.userId),
        }}
        cancelHref={expensesPath}
      />
    </div>
  );
}
