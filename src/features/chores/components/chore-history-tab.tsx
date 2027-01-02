import Link from "next/link";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Filter,
  History,
} from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Surface } from "@/components/ui/surface";
import { EmptyState } from "@/components/feedback/empty-state";
import { formatDateId } from "@/domain";
import type {
  ChoreMemberOption,
  CompletedChoreAssignmentView,
} from "../queries";
import { ChoreFrequencyBadge, ChoreUrgencyBadge } from "./chore-status-badge";

function formatCompletedAt(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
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

function buildHistoryHref(
  basePath: string,
  params: { member: string; month: string; page?: number }
): string {
  const sp = new URLSearchParams();
  sp.set("tab", "history");
  if (params.member) sp.set("member", params.member);
  if (params.month) sp.set("month", params.month);
  if (params.page && params.page > 1) sp.set("page", String(params.page));
  return `${basePath}?${sp.toString()}`;
}

export function ChoreHistoryTab({
  basePath,
  householdTimezone,
  selectedMember,
  selectedMonth,
  page,
  totalPages,
  totalCount,
  hasActiveFilters,
  items,
  allMembers,
}: {
  basePath: string;
  householdTimezone: string;
  selectedMember: string;
  selectedMonth: string;
  page: number;
  totalPages: number;
  totalCount: number;
  hasActiveFilters: boolean;
  items: CompletedChoreAssignmentView[];
  allMembers: ChoreMemberOption[];
}) {
  return (
    <div className="space-y-4">
      <Surface className="p-4">
        <form
          method="GET"
          action={basePath}
          className="flex flex-wrap items-center gap-2"
        >
          <input type="hidden" name="tab" value="history" />
          <label htmlFor="chore-history-member" className="sr-only">
            Filter anggota
          </label>
          <select
            id="chore-history-member"
            name="member"
            defaultValue={selectedMember}
            className="h-8 rounded-md border border-border bg-surface px-2.5 text-xs text-ink focus:border-forest focus:outline-none"
          >
            <option value="">Semua Anggota</option>
            {allMembers.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.fullName}
                {m.status === "inactive" ? " (Nonaktif)" : ""}
              </option>
            ))}
          </select>

          <label htmlFor="chore-history-month" className="sr-only">
            Filter bulan
          </label>
          <input
            id="chore-history-month"
            name="month"
            type="month"
            defaultValue={selectedMonth}
            className="h-8 rounded-md border border-border bg-surface px-2.5 text-xs text-ink focus:border-forest focus:outline-none"
          />

          <button
            type="submit"
            className="inline-flex h-8 items-center gap-1 rounded-md bg-forest px-3 text-xs font-medium text-white transition-colors hover:bg-forest-hover"
          >
            <Filter className="h-3.5 w-3.5" strokeWidth={1.75} />
            Filter
          </button>

          {hasActiveFilters ? (
            <Link
              href={`${basePath}?tab=history`}
              className="text-xs font-medium text-forest hover:underline"
            >
              Reset
            </Link>
          ) : null}
        </form>
      </Surface>

      <Surface className="overflow-hidden">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold text-ink">
            Riwayat Tugas Selesai ({totalCount})
          </h2>
          <p className="text-[11px] text-ink-muted">
            Diurutkan dari penyelesaian terbaru ({householdTimezone}).
          </p>
        </div>

        {items.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={History}
              title={
                hasActiveFilters
                  ? "Tidak ada riwayat sesuai filter"
                  : "Belum ada tugas piket yang selesai"
              }
              description={
                hasActiveFilters
                  ? "Ubah pilihan anggota atau periode bulan untuk melihat riwayat lainnya."
                  : "Riwayat otomatis tercatat ketika anggota atau Admin menekan Tandai Selesai pada tab Mendatang & Terlambat."
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CheckCircle2
                      className="h-4 w-4 text-status-success"
                      strokeWidth={1.8}
                    />
                    <p className="text-sm font-semibold text-ink">
                      {item.choreTitle}
                    </p>
                    <ChoreUrgencyBadge urgency="completed" />
                    <ChoreFrequencyBadge frequency={item.choreFrequency} />
                  </div>
                  <span className="text-[11px] text-ink-muted">
                    Selesai {formatCompletedAt(item.completedAt, householdTimezone)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <AvatarInitials
                      fullName={item.assignedToName}
                      size="sm"
                      className="h-5 w-5 text-[9px]"
                    />
                    Penanggung jawab:{" "}
                    <strong className="text-ink">{item.assignedToName}</strong>
                  </span>
                  <span>
                    Diselesaikan oleh:{" "}
                    <strong className="text-ink">{item.completedByName}</strong>
                  </span>
                  <span className="text-[11px] text-ink-muted">
                    Siklus {formatDateId(item.scheduledDate, "medium")}
                  </span>
                </div>

                {item.notes ? (
                  <p className="rounded-md bg-muted/50 px-3 py-1.5 text-xs text-ink-secondary">
                    {item.notes}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {totalPages > 1 ? (
          <div className="flex items-center justify-between border-t border-border px-5 py-3 text-xs">
            <span className="text-ink-muted">
              Halaman {page} dari {totalPages}
            </span>
            <div className="flex items-center gap-2">
              {page > 1 ? (
                <Link
                  href={buildHistoryHref(basePath, {
                    member: selectedMember,
                    month: selectedMonth,
                    page: page - 1,
                  })}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2.5 font-medium text-ink hover:bg-muted"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Sebelumnya
                </Link>
              ) : null}
              {page < totalPages ? (
                <Link
                  href={buildHistoryHref(basePath, {
                    member: selectedMember,
                    month: selectedMonth,
                    page: page + 1,
                  })}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2.5 font-medium text-ink hover:bg-muted"
                >
                  Berikutnya
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
      </Surface>
    </div>
  );
}
