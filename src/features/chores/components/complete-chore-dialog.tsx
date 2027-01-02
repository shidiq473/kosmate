"use client";

import { useActionState, useEffect, useState } from "react";
import { CheckCircle2, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CHORE_FREQUENCY_LABELS, type ChoreFrequency } from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { buildHouseholdChoresPath } from "@/features/households/constants";
import { completeChoreAssignmentAction } from "../actions";
import { CHORE_ASSIGNMENT_NOTES_MAX } from "../constants";
import {
  INITIAL_CHORE_ASSIGNMENT_STATE,
  resolveScopedChoreAssignmentState,
  type ChoreAssignmentActionState,
} from "../errors";
import { useChoresFeedback } from "./chores-feedback-context";

export function CompleteChoreDialog({
  householdId,
  assignmentId,
  choreTitle,
  frequency,
  choreIsActive,
  assignedToName,
  onCompleted,
}: {
  householdId: string;
  assignmentId: string;
  choreTitle: string;
  frequency: ChoreFrequency;
  choreIsActive: boolean;
  assignedToName: string;
  onCompleted?: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const titleId = `complete-chore-dialog-${assignmentId}`;
  const { showFeedback } = useChoresFeedback();

  const handleCompleteAction = async (
    prevState: ChoreAssignmentActionState,
    formData: FormData
  ): Promise<ChoreAssignmentActionState> => {
    const nextState = await completeChoreAssignmentAction(prevState, formData);
    if (
      nextState.status === "success" &&
      nextState.operation === "complete_assignment"
    ) {
      const successMessage =
        nextState.message ??
        `Tugas "${choreTitle}" berhasil ditandai selesai dan masuk ke Riwayat Selesai.`;
      setOpen(false);
      setNotes("");
      onCompleted?.(successMessage);
      showFeedback({
        title: "Tugas piket berhasil diselesaikan",
        message: successMessage,
        linkHref: `${buildHouseholdChoresPath(householdId)}?tab=history`,
        linkLabel: "Lihat di Riwayat Selesai",
        linkTargetTab: "history",
      });
    }
    return nextState;
  };

  const [rawState, formAction, pending] = useActionState(
    handleCompleteAction,
    INITIAL_CHORE_ASSIGNMENT_STATE
  );
  const state = resolveScopedChoreAssignmentState(
    rawState,
    householdId,
    assignmentId
  );

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !pending) setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, pending]);

  const willAutoSchedule = choreIsActive && frequency !== "once";

  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-7 px-2.5 text-[11px]"
      >
        <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.85} />
        Tandai Selesai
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
                  Tandai &ldquo;{choreTitle}&rdquo; Selesai?
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Penanggung jawab: <strong>{assignedToName}</strong> ·{" "}
                  {CHORE_FREQUENCY_LABELS[frequency]}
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
              <input type="hidden" name="assignmentId" value={assignmentId} />

              {willAutoSchedule ? (
                <AuthAlert variant="info" title="Jadwal berulang otomatis">
                  Karena tugas ini berstatus <strong>Aktif</strong> dengan
                  frekuensi <strong>{CHORE_FREQUENCY_LABELS[frequency]}</strong>,
                  sistem akan membuat jadwal siklus berikutnya secara otomatis
                  melalui RPC database.
                </AuthAlert>
              ) : null}

              {state.status === "error" && state.message ? (
                <AuthAlert variant="danger" title="Gagal menyelesaikan tugas">
                  {state.message}
                </AuthAlert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor={`complete-notes-${assignmentId}`}>
                  Catatan penyelesaian (opsional)
                </Label>
                <Textarea
                  id={`complete-notes-${assignmentId}`}
                  name="notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={CHORE_ASSIGNMENT_NOTES_MAX}
                  placeholder="Contoh: Sudah beres dan lantai sudah kering."
                  disabled={pending}
                />
                {state.fieldErrors.notes ? (
                  <p className="text-xs text-status-danger">
                    {state.fieldErrors.notes}
                  </p>
                ) : null}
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
                      Menyimpan...
                    </>
                  ) : (
                    "Konfirmasi Selesai"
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
