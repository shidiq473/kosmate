"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Filter,
} from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import { EmptyState } from "@/components/feedback/empty-state";
import { formatDateId } from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import {
  CHORE_UPCOMING_QUICK_FILTERS,
  CHORE_UPCOMING_QUICK_FILTER_LABELS,
  type ChoreUpcomingQuickFilter,
} from "../constants";
import type {
  ChoreMemberOption,
  UpcomingChoreAssignmentView,
} from "../queries";
import {
  ChoreFrequencyBadge,
  ChoreUrgencyBadge,
} from "./chore-status-badge";
import { CompleteChoreDialog } from "./complete-chore-dialog";
import { DeleteChoreAssignmentDialog } from "./delete-chore-assignment-dialog";
import {
  ScheduleChoreDialog,
  type ScheduleChoreOption,
} from "./schedule-chore-dialog";

function formatDueAt(iso: string, timeZone: string): string {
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

function buildUpcomingHref(
  basePath: string,
  params: {
    filter: ChoreUpcomingQuickFilter;
    member: string;
    page?: number;
  }
): string {
  const sp = new URLSearchParams();
  sp.set("tab", "upcoming");
  if (params.filter !== "all") sp.set("filter", params.filter);
  if (params.member) sp.set("member", params.member);
  if (params.page && params.page > 1) sp.set("page", String(params.page));
  return `${basePath}?${sp.toString()}`;
}

export function UpcomingChoresTab({
  householdId,
  basePath,
  householdTimezone,
  todayInTz,
  currentUserId,
  isAdmin,
  activeFilter,
  selectedMember,
  page,
  totalPages,
  totalCount,
  hasActiveFilters,
  items,
  allMembers,
  activeMembers,
  activeTemplates,
}: {
  householdId: string;
  basePath: string;
  householdTimezone: string;
  todayInTz: string;
  currentUserId: string;
  isAdmin: boolean;
  activeFilter: ChoreUpcomingQuickFilter;
  selectedMember: string;
  page: number;
  totalPages: number;
  totalCount: number;
  hasActiveFilters: boolean;
  items: UpcomingChoreAssignmentView[];
  allMembers: ChoreMemberOption[];
  activeMembers: ChoreMemberOption[];
  activeTemplates: ScheduleChoreOption[];
}) {
  const [completionMessage, setCompletionMessage] = useState<string | null>(
    null
  );
  const handleCompleted = useCallback((msg: string) => {
    setCompletionMessage(msg);
  }, []);

  return (
    <div className="space-y-4">
      {completionMessage ? (
        <AuthAlert variant="success" title="Tugas piket selesai">
          {completionMessage}{" "}
          <Link
            href={`${basePath}?tab=history`}
            className="font-semibold underline"
          >
            Lihat di Riwayat Selesai
          </Link>
        </AuthAlert>
      ) : null}

      <Surface className="space-y-3 p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {CHORE_UPCOMING_QUICK_FILTERS.map((key) => {
              const isSelected = activeFilter === key;
              return (
                <Link
                  key={key}
                  href={buildUpcomingHref(basePath, {
                    filter: key,
                    member: selectedMember,
                    page: 1,
                  })}
                  className={`inline-flex h-8 items-center rounded-md px-3 text-xs font-medium transition-colors ${
                    isSelected
                      ? "bg-forest text-white"
                      : "border border-border bg-surface text-ink-secondary hover:bg-muted hover:text-ink"
                  }`}
                >
                  {CHORE_UPCOMING_QUICK_FILTER_LABELS[key]}
                </Link>
              );
            })}
          </div>

          <form
            method="GET"
            action={basePath}
            className="flex flex-wrap items-center gap-2"
          >
            <input type="hidden" name="tab" value="upcoming" />
            {activeFilter !== "all" ? (
              <input type="hidden" name="filter" value={activeFilter} />
            ) : null}
            <label htmlFor="chore-upcoming-member" className="sr-only">
              Filter anggota
            </label>
            <select
              id="chore-upcoming-member"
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
            <button
              type="submit"
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-muted"
            >
              <Filter className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
              Terapkan
            </button>
            {hasActiveFilters ? (
              <Link
                href={`${basePath}?tab=upcoming`}
                className="text-xs font-medium text-forest hover:underline"
              >
                Reset
              </Link>
            ) : null}
          </form>
        </div>
      </Surface>

      <Surface className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Jadwal Mendatang &amp; Terlambat ({totalCount})
            </h2>
            <p className="text-[11px] text-ink-muted">
              Diurutkan dari batas waktu terdekat ({householdTimezone}).
            </p>
          </div>
          {isAdmin ? (
            <ScheduleChoreDialog
              householdId={householdId}
              householdTimezone={householdTimezone}
              todayInTz={todayInTz}
              activeTemplates={activeTemplates}
              activeMembers={activeMembers}
              buttonVariant="outline"
              buttonSize="sm"
            />
          ) : null}
        </div>

        {items.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={ClipboardCheck}
              title={
                hasActiveFilters
                  ? "Tidak ada jadwal yang sesuai filter"
                  : "Belum ada jadwal piket mendatang"
              }
              description={
                hasActiveFilters
                  ? "Coba ubah filter cepat atau anggota untuk melihat jadwal piket lainnya."
                  : isAdmin
                    ? activeTemplates.length > 0
                      ? "Seluruh tugas saat ini bersih. Gunakan tombol Jadwalkan Piket untuk menugaskan siklus berikutnya."
                      : "Buat tugas master terlebih dahulu di tab Tugas Master, lalu jadwalkan ke anggota aktif."
                    : "Belum ada tugas piket yang perlu dikerjakan saat ini."
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => {
              const isMine = item.assignedTo === currentUserId;
              return (
                <li
                  key={item.id}
                  className={`flex flex-col gap-3 px-5 py-4 transition-colors ${
                    item.isOverdue ? "bg-status-danger-bg/30" : ""
                  }`}
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-ink">
                          {item.choreTitle}
                        </p>
                        <ChoreUrgencyBadge urgency={item.urgency} />
                        <ChoreFrequencyBadge frequency={item.choreFrequency} />
                        {!item.choreIsActive ? (
                          <Badge variant="neutral">Master Nonaktif</Badge>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-secondary">
                        <span className="inline-flex items-center gap-1.5">
                          <AvatarInitials
                            fullName={item.assignedToName}
                            size="sm"
                            className="h-5 w-5 text-[9px]"
                          />
                          <span className="font-medium text-ink">
                            {item.assignedToName}
                            {isMine ? " (Anda)" : ""}
                          </span>
                          {item.assignedToStatus === "inactive" ? (
                            <span className="text-[11px] text-ink-muted">
                              (Nonaktif)
                            </span>
                          ) : null}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                          <CalendarClock
                            className="h-3.5 w-3.5"
                            strokeWidth={1.75}
                          />
                          Siklus {formatDateId(item.scheduledDate, "medium")} ·
                          Batas {formatDueAt(item.dueAt, householdTimezone)}
                        </span>
                      </div>

                      {item.notes ? (
                        <p className="text-xs text-ink-secondary">
                          Catatan: {item.notes}
                        </p>
                      ) : null}
                    </div>

                    {item.canComplete || item.canDelete ? (
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {item.canComplete ? (
                          <CompleteChoreDialog
                            key={`complete-${householdId}:${item.id}`}
                            householdId={householdId}
                            assignmentId={item.id}
                            choreTitle={item.choreTitle}
                            frequency={item.choreFrequency}
                            choreIsActive={item.choreIsActive}
                            assignedToName={item.assignedToName}
                            onCompleted={handleCompleted}
                          />
                        ) : null}
                        {item.canDelete ? (
                          <DeleteChoreAssignmentDialog
                            key={`del-assign-${householdId}:${item.id}`}
                            householdId={householdId}
                            assignmentId={item.id}
                            choreTitle={item.choreTitle}
                            scheduledDateLabel={formatDateId(
                              item.scheduledDate,
                              "medium"
                            )}
                          />
                        ) : null}
                      </div>
                    ) : (
                      <span className="shrink-0 text-[11px] text-ink-muted">
                        Dikerjakan {item.assignedToName}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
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
                  href={buildUpcomingHref(basePath, {
                    filter: activeFilter,
                    member: selectedMember,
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
                  href={buildUpcomingHref(basePath, {
                    filter: activeFilter,
                    member: selectedMember,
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
