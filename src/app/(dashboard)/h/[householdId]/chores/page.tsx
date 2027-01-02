import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import { PageHeader } from "@/components/layout/page-header";
import { HOUSEHOLD_ROLE_LABELS } from "@/domain";
import { ChoreHistoryTab } from "@/features/chores/components/chore-history-tab";
import { ChoreTemplatesTab } from "@/features/chores/components/chore-templates-tab";
import { CreateChoreTemplateDialog } from "@/features/chores/components/chore-template-dialogs";
import {
  ChoresFeedbackBannerSlot,
  ChoresFeedbackProvider,
} from "@/features/chores/components/chores-feedback-context";
import { ScheduleChoreDialog } from "@/features/chores/components/schedule-chore-dialog";
import { UpcomingChoresTab } from "@/features/chores/components/upcoming-chores-tab";
import {
  CHORE_TABS,
  CHORE_TAB_LABELS,
} from "@/features/chores/constants";
import { getHouseholdChoresPageData } from "@/features/chores/queries";
import {
  buildHouseholdChoresPath,
  buildHouseholdPath,
} from "@/features/households/constants";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Jadwal Piket · KosMate",
  description:
    "Kelola jadwal piket rutin, tugas terlambat, dan riwayat penyelesaian kelompok kos.",
};

type Params = Promise<{ householdId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function HouseholdChoresPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { householdId } = await params;
  const resolvedSearchParams = await searchParams;
  const data = await getHouseholdChoresPageData(
    householdId,
    resolvedSearchParams
  );
  const { context, query, summary } = data;
  const isAdmin = context.membership.role === "admin";
  const overviewPath = buildHouseholdPath(context.household.id);
  const choresPath = buildHouseholdChoresPath(context.household.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Link
          href={overviewPath}
          className="inline-flex items-center gap-1.5 font-medium text-ink-secondary transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Ringkasan {context.household.name}
        </Link>
        <span className="text-ink-muted">/</span>
        <span className="font-semibold text-ink">Jadwal Piket</span>
      </div>

      <ChoresFeedbackProvider
        householdId={context.household.id}
        activeTab={query.tab}
      >
        <PageHeader
          eyebrow={context.household.name}
          title="Jadwal Piket & Tugas Rumah"
          description="Atur jadwal piket harian, mingguan, atau bulanan dengan pengulangan otomatis saat tugas diselesaikan."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={isAdmin ? "forest" : "sage"}>
                {HOUSEHOLD_ROLE_LABELS[context.membership.role]} Aktif
              </Badge>
              {isAdmin ? (
                <>
                  <ScheduleChoreDialog
                    key={`header-sched-${context.household.id}`}
                    householdId={context.household.id}
                    householdTimezone={context.household.timezone}
                    todayInTz={data.todayInTz}
                    activeTemplates={data.activeTemplates}
                    activeMembers={data.activeMembers}
                    buttonVariant="outline"
                    buttonSize="sm"
                  />
                  <CreateChoreTemplateDialog
                    key={`header-create-${context.household.id}`}
                    householdId={context.household.id}
                    buttonVariant="primary"
                    buttonSize="sm"
                  />
                </>
              ) : null}
            </div>
          }
        />

        {/* Summary Metrics */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Surface className="p-4">
            <p className="text-[11px] font-medium text-ink-muted">
              Jadwal Menunggu
            </p>
            <p className="tabular-money mt-1 text-xl font-semibold text-ink">
              {summary.pendingCount}
            </p>
          </Surface>
          <Surface className="p-4">
            <p className="text-[11px] font-medium text-ink-muted">Terlambat</p>
            <p
              className={`tabular-money mt-1 text-xl font-semibold ${
                summary.overdueCount > 0 ? "text-status-danger" : "text-ink"
              }`}
            >
              {summary.overdueCount}
            </p>
          </Surface>
          <Surface className="p-4">
            <p className="text-[11px] font-medium text-ink-muted">Tugas Saya</p>
            <p className="tabular-money mt-1 text-xl font-semibold text-forest">
              {summary.myPendingCount}
            </p>
          </Surface>
          <Surface className="p-4">
            <p className="text-[11px] font-medium text-ink-muted">
              Tugas Master Aktif
            </p>
            <p className="tabular-money mt-1 text-xl font-semibold text-ink">
              {summary.activeTemplateCount}
            </p>
          </Surface>
        </div>

        {/* Tabs */}
        <nav
          aria-label="Tab jadwal piket"
          className="flex flex-wrap items-center gap-1.5 border-b border-border pb-3"
        >
          {CHORE_TABS.map((tab) => {
            const isActive = query.tab === tab;
            const count =
              tab === "upcoming"
                ? summary.pendingCount
                : tab === "history"
                  ? summary.completedCount
                  : data.templates.length;
            return (
              <Link
                key={tab}
                href={`${choresPath}?tab=${tab}`}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-medium transition-colors ${
                  isActive
                    ? "bg-forest text-white"
                    : "border border-border bg-surface text-ink-secondary hover:bg-muted hover:text-ink"
                }`}
              >
                <span>{CHORE_TAB_LABELS[tab]}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    isActive
                      ? "bg-white/20 text-white"
                      : "bg-muted text-ink-secondary"
                  }`}
                >
                  {count}
                </span>
              </Link>
            );
          })}
        </nav>

        <ChoresFeedbackBannerSlot />

        {/* Active Tab Content */}
        {query.tab === "upcoming" ? (
          <UpcomingChoresTab
            householdId={context.household.id}
            basePath={choresPath}
            householdTimezone={context.household.timezone}
            todayInTz={data.todayInTz}
            currentUserId={context.userId}
            isAdmin={isAdmin}
            activeFilter={query.filter}
            selectedMember={query.member}
            page={query.page}
            totalPages={data.upcomingTotalPages}
            totalCount={data.upcomingTotalCount}
            hasActiveFilters={query.hasActiveUpcomingFilters}
            items={data.upcomingItems}
            allMembers={data.allMembers}
            activeMembers={data.activeMembers}
            activeTemplates={data.activeTemplates}
          />
        ) : query.tab === "history" ? (
          <ChoreHistoryTab
            basePath={choresPath}
            householdTimezone={context.household.timezone}
            selectedMember={query.member}
            selectedMonth={query.month}
            page={query.page}
            totalPages={data.historyTotalPages}
            totalCount={data.historyTotalCount}
            hasActiveFilters={query.hasActiveHistoryFilters}
            items={data.historyItems}
            allMembers={data.allMembers}
          />
        ) : (
          <ChoreTemplatesTab
            householdId={context.household.id}
            householdTimezone={context.household.timezone}
            todayInTz={data.todayInTz}
            isAdmin={isAdmin}
            templates={data.templates}
            activeTemplates={data.activeTemplates}
            activeMembers={data.activeMembers}
          />
        )}
      </ChoresFeedbackProvider>
    </div>
  );
}
