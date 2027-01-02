import { ListChecks, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import { EmptyState } from "@/components/feedback/empty-state";
import type { ChoreMemberOption, ChoreTemplateView } from "../queries";
import {
  ChoreActiveBadge,
  ChoreFrequencyBadge,
} from "./chore-status-badge";
import {
  CreateChoreTemplateDialog,
  DeleteChoreTemplateDialog,
  EditChoreTemplateDialog,
} from "./chore-template-dialogs";
import { ScheduleChoreDialog } from "./schedule-chore-dialog";

export function ChoreTemplatesTab({
  householdId,
  householdTimezone,
  todayInTz,
  isAdmin,
  templates,
  activeTemplates,
  activeMembers,
}: {
  householdId: string;
  householdTimezone: string;
  todayInTz: string;
  isAdmin: boolean;
  templates: ChoreTemplateView[];
  activeTemplates: ChoreTemplateView[];
  activeMembers: ChoreMemberOption[];
}) {
  return (
    <div className="space-y-4">
      {!isAdmin ? (
        <Surface className="flex items-start gap-3 p-4 text-xs text-ink-secondary">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-forest"
            strokeWidth={1.75}
          />
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-ink">
                Pengelolaan tugas master khusus Admin
              </p>
              <Badge variant="neutral">Hanya Baca</Badge>
            </div>
            <p className="mt-0.5 leading-relaxed text-ink-muted">
              Hanya Admin aktif kelompok kos yang dapat menambah, mengubah,
              menonaktifkan, atau menghapus daftar tugas master.
            </p>
          </div>
        </Surface>
      ) : null}

      <Surface className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Daftar Tugas Master ({templates.length})
            </h2>
            <p className="text-[11px] text-ink-muted">
              Template tugas rumah yang dipakai untuk penjadwalan piket harian,
              mingguan, bulanan, maupun sekali jalan.
            </p>
          </div>

          {isAdmin ? (
            <CreateChoreTemplateDialog
              householdId={householdId}
              buttonSize="sm"
              buttonVariant="primary"
            />
          ) : null}
        </div>

        {templates.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={ListChecks}
              title="Belum ada tugas master"
              description={
                isAdmin
                  ? "Klik tombol Tambah Tugas Master untuk membuat daftar pekerjaan rumah rutin seperti Buang Sampah, Cuci Piring, atau Sapu Ruang Tamu."
                  : "Admin Kos belum menambahkan daftar tugas master untuk kelompok ini."
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {templates.map((template) => (
              <li
                key={template.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-ink">
                      {template.title}
                    </p>
                    <ChoreActiveBadge isActive={template.isActive} />
                    <ChoreFrequencyBadge frequency={template.frequency} />
                  </div>
                  {template.description ? (
                    <p className="text-xs leading-relaxed text-ink-secondary">
                      {template.description}
                    </p>
                  ) : (
                    <p className="text-xs text-ink-muted">
                      Tidak ada deskripsi tambahan.
                    </p>
                  )}
                  <p className="text-[11px] text-ink-muted">
                    {template.pendingAssignmentCount} jadwal aktif ·{" "}
                    {template.totalAssignmentCount} total riwayat siklus
                  </p>
                </div>

                {isAdmin ? (
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {template.isActive ? (
                      <ScheduleChoreDialog
                        key={`tpl-sched-${householdId}:${template.id}`}
                        householdId={householdId}
                        householdTimezone={householdTimezone}
                        todayInTz={todayInTz}
                        activeTemplates={activeTemplates}
                        activeMembers={activeMembers}
                        defaultChoreId={template.id}
                        triggerLabel="Jadwalkan Piket"
                        buttonSize="sm"
                        buttonVariant="outline"
                      />
                    ) : null}
                    <EditChoreTemplateDialog
                      key={`tpl-edit-${householdId}:${template.id}`}
                      householdId={householdId}
                      choreId={template.id}
                      initialTitle={template.title}
                      initialDescription={template.description}
                      initialFrequency={template.frequency}
                      initialIsActive={template.isActive}
                    />
                    <DeleteChoreTemplateDialog
                      key={`tpl-del-${householdId}:${template.id}`}
                      householdId={householdId}
                      choreId={template.id}
                      choreTitle={template.title}
                      totalAssignmentCount={template.totalAssignmentCount}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Surface>
    </div>
  );
}
