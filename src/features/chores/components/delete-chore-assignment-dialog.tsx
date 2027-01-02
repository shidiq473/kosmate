"use client";

import { useActionState, useEffect, useState } from "react";
import { Loader2, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { deletePendingChoreAssignmentAction } from "../actions";
import {
  INITIAL_CHORE_ASSIGNMENT_STATE,
  resolveScopedChoreAssignmentState,
  type ChoreAssignmentActionState,
} from "../errors";
import { useChoresFeedback } from "./chores-feedback-context";

export function DeleteChoreAssignmentDialog({
  householdId,
  assignmentId,
  choreTitle,
  scheduledDateLabel,
}: {
  householdId: string;
  assignmentId: string;
  choreTitle: string;
  scheduledDateLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const titleId = `delete-assignment-dialog-${assignmentId}`;
  const { showFeedback } = useChoresFeedback();

  const handleDeleteAction = async (
    prevState: ChoreAssignmentActionState,
    formData: FormData
  ): Promise<ChoreAssignmentActionState> => {
    const nextState = await deletePendingChoreAssignmentAction(
      prevState,
      formData
    );
    if (
      nextState.status === "success" &&
      nextState.operation === "delete_assignment"
    ) {
      setOpen(false);
      showFeedback({
        title: "Jadwal piket berhasil dihapus",
        message:
          nextState.message ??
          `Jadwal "${choreTitle}" (${scheduledDateLabel}) berhasil dihapus.`,
      });
    }
    return nextState;
  };

  const [rawState, formAction, pending] = useActionState(
    handleDeleteAction,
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

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-7 border-status-danger/30 px-2.5 text-[11px] text-status-danger hover:bg-status-danger-bg hover:text-status-danger"
      >
        <Trash2 className="h-3 w-3" strokeWidth={1.75} />
        Hapus Jadwal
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
                  Hapus Jadwal Piket?
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  {choreTitle} · {scheduledDateLabel}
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

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-ink-secondary">
              <p>
                Hanya jadwal yang belum selesai (<em>pending</em>) yang dihapus.
                Tugas master dan riwayat penyelesaian sebelumnya tetap tersimpan
                utuh.
              </p>

              {state.status === "error" && state.message ? (
                <AuthAlert variant="danger" title="Gagal menghapus jadwal">
                  {state.message}
                </AuthAlert>
              ) : null}
            </div>

            <form
              action={formAction}
              className="mt-5 flex flex-wrap justify-end gap-2"
            >
              <input type="hidden" name="householdId" value={householdId} />
              <input type="hidden" name="assignmentId" value={assignmentId} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                Batal
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={pending}
                className="bg-status-danger text-white hover:bg-status-danger/90"
              >
                {pending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Menghapus...
                  </>
                ) : (
                  "Ya, Hapus Jadwal"
                )}
              </Button>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
