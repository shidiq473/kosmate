import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import {
  buildHouseholdNewExpensePath,
  buildHouseholdSettlementsPath,
} from "@/features/households/constants";
import { MemberBalancesSection } from "@/features/settlements/components/member-balances-section";
import { PendingSettlementsQueue } from "@/features/settlements/components/pending-settlements-queue";
import { SettlementHistorySection } from "@/features/settlements/components/settlement-history-section";
import { SettlementsWorkspace } from "@/features/settlements/components/settlements-workspace";
import { getHouseholdSettlementsPageData } from "@/features/settlements/queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Tagihan & Saldo · KosMate",
  description:
    "Ringkasan saldo bersih, penyederhanaan utang, konfirmasi pelunasan, dan riwayat pembayaran kelompok kos.",
};

type Params = Promise<{ householdId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function HouseholdSettlementsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { householdId } = await params;
  const query = await searchParams;
  const data = await getHouseholdSettlementsPageData(householdId, query);
  const settlementsPath = buildHouseholdSettlementsPath(data.context.household.id);
  const newExpensePath = buildHouseholdNewExpensePath(data.context.household.id);
  const initialIdempotencyKey = randomUUID();

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Buku Besar & Pelunasan"
        title="Tagihan & Saldo"
        description={`Pantau saldo terkonfirmasi, rekomendasi transfer minimal, antrean konfirmasi, dan riwayat pelunasan di ${data.context.household.name}.`}
        actions={
          <Link
            href={newExpensePath}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:bg-muted sm:text-sm"
          >
            <Plus className="h-4 w-4 text-forest" strokeWidth={2} />
            Tambah Pengeluaran
          </Link>
        }
      />

      <MemberBalancesSection
        activeBalances={data.activeBalances}
        inactiveBalancesWithActivity={data.inactiveBalancesWithActivity}
        confirmedSumZero={data.confirmedSumZero}
        hasPendingConflict={data.hasPendingConflict}
      />

      <PendingSettlementsQueue
        key={`pending-${data.context.household.id}`}
        householdId={data.context.household.id}
        items={data.pendingQueue}
      />

      <SettlementsWorkspace
        key={`ws-${data.context.household.id}`}
        householdId={data.context.household.id}
        householdTimezone={data.context.household.timezone}
        todayInTz={data.todayInTz}
        initialIdempotencyKey={initialIdempotencyKey}
        recommendedTransfers={data.recommendedTransfers}
        manualPairs={data.manualPairs}
      />

      <SettlementHistorySection
        householdId={data.context.household.id}
        basePath={settlementsPath}
        filters={data.historyFilters}
        members={data.allMembers}
        items={data.historyItems}
        totalCount={data.historyTotalCount}
        totalPages={data.historyTotalPages}
      />
    </div>
  );
}
