"use client";

import { useActionState, useEffect, useState } from "react";
import { CalendarPlus, Loader2, X } from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  CHORE_FREQUENCY_LABELS,
  formatDateId,
  type ChoreFrequency,
} from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { buildHouseholdChoresPath } from "@/features/households/constants";
import { scheduleChoreAssignmentAction } from "../actions";
import { CHORE_ASSIGNMENT_NOTES_MAX, DEFAULT_CHORE_DUE_TIME } from "../constants";
import {
  INITIAL_CHORE_ASSIGNMENT_STATE,
  resolveScopedChoreAssignmentState,
  type ChoreAssignmentActionState,
} from "../errors";
import { useChoresFeedback } from "./chores-feedback-context";

export interface ScheduleChoreOption {
  id: string;
  title: string;
  frequency: ChoreFrequency;
}

export interface ScheduleMemberOption {
  userId: string;
  fullName: string;
}

export function ScheduleChoreDialog({
  householdId,
  householdTimezone,
  todayInTz,
  activeTemplates,
  activeMembers,
  defaultChoreId,
  triggerLabel = "Jadwalkan Piket",
  buttonSize = "sm",
  buttonVariant = "outline",
}: {
  householdId: string;
  householdTimezone: string;
  todayInTz: string;
  activeTemplates: readonly ScheduleChoreOption[];
  activeMembers: readonly ScheduleMemberOption[];
  defaultChoreId?: string;
  triggerLabel?: string;
  buttonSize?: "sm" | "md";
  buttonVariant?: "primary" | "outline";
}) {
  const [open, setOpen] = useState(false);
  const [choreId, setChoreId] = useState(
    defaultChoreId ?? activeTemplates[0]?.id ?? ""
  );
  const [assignedTo, setAssignedTo] = useState(activeMembers[0]?.userId ?? "");
  const [scheduledDate, setScheduledDate] = useState(todayInTz);
  const [dueTime, setDueTime] = useState(DEFAULT_CHORE_DUE_TIME);
  const [notes, setNotes] = useState("");
  const titleId = `schedule-chore-dialog-${defaultChoreId ?? "global"}`;
  const { showFeedback } = useChoresFeedback();

  const handleScheduleAction = async (
    prevState: ChoreAssignmentActionState,
    formData: FormData
  ): Promise<ChoreAssignmentActionState> => {
    const nextState = await scheduleChoreAssignmentAction(prevState, formData);
    if (
      nextState.status === "success" &&
      nextState.operation === "schedule_assignment"
    ) {
      const submittedChoreId = String(formData.get("choreId") ?? "");
      const submittedMemberId = String(formData.get("assignedTo") ?? "");
      const submittedDate = String(formData.get("scheduledDate") ?? "");
      const submittedTime = String(formData.get("dueTime") ?? "");
      const matchedChore = activeTemplates.find(
        (t) => t.id === submittedChoreId
      );
      const matchedMember = activeMembers.find(
        (m) => m.userId === submittedMemberId
      );
      const formattedDate = submittedDate
        ? formatDateId(submittedDate, "medium")
        : "";
      const choreLabel = matchedChore
        ? `"${matchedChore.title}"`
        : "piket";
      const memberLabel = matchedMember?.fullName ?? "anggota terpilih";
      const scheduleSuffix = formattedDate
        ? ` pada ${formattedDate}${submittedTime ? ` pukul ${submittedTime}` : ""} (${householdTimezone})`
        : "";

      setOpen(false);
      setNotes("");
      showFeedback({
        title: "Jadwal piket berhasil disimpan",
        message: `Tugas ${choreLabel} berhasil dijadwalkan untuk ${memberLabel}${scheduleSuffix}.`,
        linkHref: `${buildHouseholdChoresPath(householdId)}?tab=upcoming`,
        linkLabel: "Lihat di Mendatang & Terlambat",
        linkTargetTab: "upcoming",
      });
    }
    return nextState;
  };

  const [rawState, formAction, pending] = useActionState(
    handleScheduleAction,
    INITIAL_CHORE_ASSIGNMENT_STATE
  );
  const state = resolveScopedChoreAssignmentState(rawState, householdId, null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !pending) setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, pending]);

  const canOpen = activeTemplates.length > 0 && activeMembers.length > 0;
  const selectedTemplate =
    activeTemplates.find((t) => t.id === choreId) ?? activeTemplates[0];
  const selectedMember =
    activeMembers.find((m) => m.userId === assignedTo) ?? activeMembers[0];

  return (
    <>
      <Button
        type="button"
        variant={buttonVariant}
        size={buttonSize}
        disabled={!canOpen}
        onClick={() => {
          setChoreId(defaultChoreId ?? activeTemplates[0]?.id ?? "");
          setAssignedTo(activeMembers[0]?.userId ?? "");
          setScheduledDate(todayInTz);
          setOpen(true);
        }}
        className={buttonSize === "sm" && defaultChoreId ? "h-7 px-2.5 text-[11px]" : ""}
      >
        <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
        {triggerLabel}
      </Button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[1px]"
          onClick={() => {
            if (!pending) setOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-lg sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
              <div>
                <h3 id={titleId} className="text-sm font-semibold text-ink">
                  Jadwalkan Piket
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Batas waktu dihitung mengikuti zona waktu{" "}
                  <strong>{householdTimezone}</strong>.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                disabled={pending}
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-ink-muted hover:bg-muted hover:text-ink disabled:opacity-50"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <form action={formAction} className="mt-4 space-y-4" noValidate>
              <input type="hidden" name="householdId" value={householdId} />

              {state.status === "error" && state.message ? (
                <AuthAlert variant="danger" title="Gagal menjadwalkan piket">
                  {state.message}
                </AuthAlert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor={`sched-chore-${defaultChoreId ?? "global"}`}>
                  Tugas master aktif
                </Label>
                <Select
                  id={`sched-chore-${defaultChoreId ?? "global"}`}
                  name="choreId"
                  value={choreId}
                  onChange={(e) => setChoreId(e.target.value)}
                  disabled={pending}
                  hasError={Boolean(state.fieldErrors.choreId)}
                >
                  {activeTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} ({CHORE_FREQUENCY_LABELS[t.frequency]})
                    </option>
                  ))}
                </Select>
                {state.fieldErrors.choreId ? (
                  <p className="text-xs text-status-danger">
                    {state.fieldErrors.choreId}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`sched-member-${defaultChoreId ?? "global"}`}>
                  Penanggung jawab
                </Label>
                <Select
                  id={`sched-member-${defaultChoreId ?? "global"}`}
                  name="assignedTo"
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  disabled={pending}
                  hasError={Boolean(state.fieldErrors.assignedTo)}
                >
                  {activeMembers.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.fullName}
                    </option>
                  ))}
                </Select>
                {state.fieldErrors.assignedTo ? (
                  <p className="text-xs text-status-danger">
                    {state.fieldErrors.assignedTo}
                  </p>
                ) : null}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`sched-date-${defaultChoreId ?? "global"}`}>
                    Tanggal jadwal
                  </Label>
                  <Input
                    id={`sched-date-${defaultChoreId ?? "global"}`}
                    name="scheduledDate"
                    type="date"
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    required
                    disabled={pending}
                    hasError={Boolean(state.fieldErrors.scheduledDate)}
                  />
                  {state.fieldErrors.scheduledDate ? (
                    <p className="text-xs text-status-danger">
                      {state.fieldErrors.scheduledDate}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`sched-time-${defaultChoreId ?? "global"}`}>
                    Batas jam ({householdTimezone})
                  </Label>
                  <Input
                    id={`sched-time-${defaultChoreId ?? "global"}`}
                    name="dueTime"
                    type="time"
                    value={dueTime}
                    onChange={(e) => setDueTime(e.target.value)}
                    required
                    disabled={pending}
                    hasError={Boolean(state.fieldErrors.dueTime)}
                  />
                  {state.fieldErrors.dueTime ? (
                    <p className="text-xs text-status-danger">
                      {state.fieldErrors.dueTime}
                    </p>
                  ) : null}
                </div>
              </div>

              {selectedTemplate && selectedMember ? (
                <div className="space-y-1.5 rounded-lg border border-sage-soft bg-forest-subtle/40 px-3 py-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <AvatarInitials
                      fullName={selectedMember.fullName}
                      size="sm"
                      className="h-5 w-5 text-[9px]"
                    />
                    <p className="min-w-0 truncate text-ink-secondary">
                      Anggota dipilih:{" "}
                      <span className="font-semibold text-ink">
                        {selectedMember.fullName}
                      </span>
                    </p>
                  </div>
                  <p className="text-[11px] text-ink-muted">
                    Tugas &amp; Jadwal:{" "}
                    <span className="font-medium text-ink">
                      {selectedTemplate.title}
                    </span>
                    {scheduledDate
                      ? ` · ${formatDateId(scheduledDate, "medium")}`
                      : ""}
                    {dueTime ? ` pukul ${dueTime}` : ""} ({householdTimezone})
                  </p>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor={`sched-notes-${defaultChoreId ?? "global"}`}>
                  Catatan tambahan (opsional)
                </Label>
                <Textarea
                  id={`sched-notes-${defaultChoreId ?? "global"}`}
                  name="notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={CHORE_ASSIGNMENT_NOTES_MAX}
                  placeholder="Instruksi singkat untuk siklus ini..."
                  disabled={pending}
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() => setOpen(false)}
                >
                  Batal
                </Button>
                <Button type="submit" size="sm" disabled={pending}>
                  {pending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Menjadwalkan...
                    </>
                  ) : (
                    "Simpan Jadwal"
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
