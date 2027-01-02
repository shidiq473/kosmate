"use client";

import { useActionState, useEffect, useState } from "react";
import { Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  CHORE_FREQUENCIES,
  CHORE_FREQUENCY_LABELS,
  type ChoreFrequency,
} from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import {
  createChoreTemplateAction,
  deleteChoreTemplateAction,
  updateChoreTemplateAction,
} from "../actions";
import {
  CHORE_DESCRIPTION_MAX,
  CHORE_TITLE_MAX,
  CHORE_TITLE_MIN,
} from "../constants";
import {
  INITIAL_CHORE_TEMPLATE_STATE,
  resolveScopedChoreTemplateState,
  type ChoreTemplateActionState,
} from "../errors";
import { useChoresFeedback } from "./chores-feedback-context";

export function CreateChoreTemplateDialog({
  householdId,
  buttonSize = "sm",
  buttonVariant = "primary",
}: {
  householdId: string;
  buttonSize?: "sm" | "md";
  buttonVariant?: "primary" | "outline";
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [frequency, setFrequency] = useState<ChoreFrequency>("weekly");
  const titleId = `create-chore-dialog-${householdId}`;
  const { showFeedback } = useChoresFeedback();

  const handleCreateAction = async (
    prevState: ChoreTemplateActionState,
    formData: FormData
  ): Promise<ChoreTemplateActionState> => {
    const nextState = await createChoreTemplateAction(prevState, formData);
    if (nextState.status === "success") {
      setOpen(false);
      setTitle("");
      setDescription("");
      setFrequency("weekly");
      showFeedback({
        title: "Tugas master berhasil ditambahkan",
        message: nextState.message ?? "Tugas master baru berhasil disimpan.",
      });
    }
    return nextState;
  };

  const [rawState, formAction, pending] = useActionState(
    handleCreateAction,
    INITIAL_CHORE_TEMPLATE_STATE
  );
  const state = resolveScopedChoreTemplateState(rawState, householdId, null);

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
        variant={buttonVariant}
        size={buttonSize}
        onClick={() => setOpen(true)}
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={1.85} />
        Tambah Tugas Master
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
                  Tambah Tugas Master
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Buat template piket yang dapat dijadwalkan berulang ke anggota
                  kos aktif.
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
                <AuthAlert variant="danger" title="Gagal menambah tugas">
                  {state.message}
                </AuthAlert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor={`new-chore-title-${householdId}`}>
                  Judul tugas
                </Label>
                <Input
                  id={`new-chore-title-${householdId}`}
                  name="title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  minLength={CHORE_TITLE_MIN}
                  maxLength={CHORE_TITLE_MAX}
                  placeholder="Contoh: Buang sampah dapur"
                  required
                  disabled={pending}
                  hasError={Boolean(state.fieldErrors.title)}
                />
                {state.fieldErrors.title ? (
                  <p className="text-xs text-status-danger">
                    {state.fieldErrors.title}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`new-chore-freq-${householdId}`}>
                  Frekuensi tugas
                </Label>
                <Select
                  id={`new-chore-freq-${householdId}`}
                  name="frequency"
                  value={frequency}
                  onChange={(e) =>
                    setFrequency(e.target.value as ChoreFrequency)
                  }
                  disabled={pending}
                  hasError={Boolean(state.fieldErrors.frequency)}
                >
                  {CHORE_FREQUENCIES.map((freq) => (
                    <option key={freq} value={freq}>
                      {CHORE_FREQUENCY_LABELS[freq]}
                    </option>
                  ))}
                </Select>
                <p className="text-[11px] text-ink-muted">
                  Tugas Harian, Mingguan, dan Bulanan otomatis membuat jadwal
                  siklus berikutnya saat diselesaikan.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`new-chore-desc-${householdId}`}>
                  Deskripsi (opsional)
                </Label>
                <Textarea
                  id={`new-chore-desc-${householdId}`}
                  name="description"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={CHORE_DESCRIPTION_MAX}
                  placeholder="Contoh: Kumpulkan sampah organik & plastik lalu taruh di tong depan pagar."
                  disabled={pending}
                />
                {state.fieldErrors.description ? (
                  <p className="text-xs text-status-danger">
                    {state.fieldErrors.description}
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
                    "Simpan Tugas Master"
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

export function EditChoreTemplateDialog({
  householdId,
  choreId,
  initialTitle,
  initialDescription,
  initialFrequency,
  initialIsActive,
}: {
  householdId: string;
  choreId: string;
  initialTitle: string;
  initialDescription: string | null;
  initialFrequency: ChoreFrequency;
  initialIsActive: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription ?? "");
  const [frequency, setFrequency] = useState<ChoreFrequency>(initialFrequency);
  const [isActive, setIsActive] = useState(initialIsActive);
  const titleId = `edit-chore-dialog-${choreId}`;
  const { showFeedback } = useChoresFeedback();

  const handleUpdateAction = async (
    prevState: ChoreTemplateActionState,
    formData: FormData
  ): Promise<ChoreTemplateActionState> => {
    const nextState = await updateChoreTemplateAction(prevState, formData);
    if (nextState.status === "success") {
      setOpen(false);
      showFeedback({
        title: "Tugas master berhasil diperbarui",
        message: nextState.message ?? "Perubahan tugas master berhasil disimpan.",
      });
    }
    return nextState;
  };

  const [rawState, formAction, pending] = useActionState(
    handleUpdateAction,
    INITIAL_CHORE_TEMPLATE_STATE
  );
  const state = resolveScopedChoreTemplateState(rawState, householdId, choreId);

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
        className="h-7 px-2.5 text-[11px]"
      >
        <Pencil className="h-3 w-3" strokeWidth={1.75} />
        Edit Tugas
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
                  Edit Tugas Master
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Perbarui informasi tugas atau nonaktifkan sementara tanpa
                  menghapus riwayat piket.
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
              <input type="hidden" name="choreId" value={choreId} />
              <input
                type="hidden"
                name="isActive"
                value={isActive ? "true" : "false"}
              />

              {state.status === "error" && state.message ? (
                <AuthAlert variant="danger" title="Gagal memperbarui tugas">
                  {state.message}
                </AuthAlert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor={`edit-chore-title-${choreId}`}>
                  Judul tugas
                </Label>
                <Input
                  id={`edit-chore-title-${choreId}`}
                  name="title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  minLength={CHORE_TITLE_MIN}
                  maxLength={CHORE_TITLE_MAX}
                  required
                  disabled={pending}
                  hasError={Boolean(state.fieldErrors.title)}
                />
                {state.fieldErrors.title ? (
                  <p className="text-xs text-status-danger">
                    {state.fieldErrors.title}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`edit-chore-freq-${choreId}`}>
                  Frekuensi tugas
                </Label>
                <Select
                  id={`edit-chore-freq-${choreId}`}
                  name="frequency"
                  value={frequency}
                  onChange={(e) =>
                    setFrequency(e.target.value as ChoreFrequency)
                  }
                  disabled={pending}
                >
                  {CHORE_FREQUENCIES.map((freq) => (
                    <option key={freq} value={freq}>
                      {CHORE_FREQUENCY_LABELS[freq]}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`edit-chore-desc-${choreId}`}>
                  Deskripsi (opsional)
                </Label>
                <Textarea
                  id={`edit-chore-desc-${choreId}`}
                  name="description"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={CHORE_DESCRIPTION_MAX}
                  disabled={pending}
                />
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2.5">
                <div>
                  <p className="text-xs font-medium text-ink">
                    Status Tugas Master
                  </p>
                  <p className="text-[11px] text-ink-muted">
                    {isActive
                      ? "Aktif — dapat dijadwalkan & berulang otomatis."
                      : "Nonaktif — jadwal baru & pengulangan otomatis berhenti."}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => setIsActive((prev) => !prev)}
                  className="shrink-0"
                >
                  {isActive ? "Nonaktifkan" : "Aktifkan"}
                </Button>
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
                    "Simpan Perubahan"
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

export function DeleteChoreTemplateDialog({
  householdId,
  choreId,
  choreTitle,
  totalAssignmentCount,
}: {
  householdId: string;
  choreId: string;
  choreTitle: string;
  totalAssignmentCount: number;
}) {
  const [open, setOpen] = useState(false);
  const titleId = `delete-chore-dialog-${choreId}`;
  const { showFeedback } = useChoresFeedback();

  const handleDeleteAction = async (
    prevState: ChoreTemplateActionState,
    formData: FormData
  ): Promise<ChoreTemplateActionState> => {
    const nextState = await deleteChoreTemplateAction(prevState, formData);
    if (nextState.status === "success") {
      setOpen(false);
      showFeedback({
        title: "Tugas master berhasil dihapus",
        message:
          nextState.message ?? `Tugas master "${choreTitle}" berhasil dihapus.`,
      });
    }
    return nextState;
  };

  const [rawState, formAction, pending] = useActionState(
    handleDeleteAction,
    INITIAL_CHORE_TEMPLATE_STATE
  );
  const state = resolveScopedChoreTemplateState(rawState, householdId, choreId);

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
        Hapus Tugas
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
                  Hapus Tugas &ldquo;{choreTitle}&rdquo;?
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Tindakan ini tidak dapat dibatalkan.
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
              {totalAssignmentCount > 0 ? (
                <AuthAlert variant="warning" title="Perhatian riwayat piket">
                  Tugas ini memiliki{" "}
                  <strong>{totalAssignmentCount} jadwal/riwayat</strong>{" "}
                  terkait. Menghapus tugas master akan ikut menghapus seluruh
                  jadwal dan riwayatnya secara permanen (
                  <code>ON DELETE CASCADE</code>). Jika ingin menjaga riwayat,
                  sebaiknya ubah status tugas menjadi <strong>Nonaktif</strong>{" "}
                  melalui tombol <strong>Edit Tugas</strong>.
                </AuthAlert>
              ) : (
                <p>
                  Tugas ini belum memiliki jadwal maupun riwayat piket sehingga
                  aman dihapus secara permanen.
                </p>
              )}

              {state.status === "error" && state.message ? (
                <AuthAlert variant="danger" title="Gagal menghapus tugas">
                  {state.message}
                </AuthAlert>
              ) : null}
            </div>

            <form
              action={formAction}
              className="mt-5 flex flex-wrap justify-end gap-2"
            >
              <input type="hidden" name="householdId" value={householdId} />
              <input type="hidden" name="choreId" value={choreId} />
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
                  "Ya, Hapus Tugas"
                )}
              </Button>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
