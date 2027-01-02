import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarClock,
  LogOut,
  MapPin,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import { PageHeader } from "@/components/layout/page-header";
import { HOUSEHOLD_ROLE_LABELS } from "@/domain";
import { DeactivateOrLeaveDialog } from "@/features/households/components/deactivate-or-leave-dialog";
import { HouseholdSettingsForm } from "@/features/households/components/household-settings-form";
import {
  buildHouseholdMembersPath,
  buildHouseholdPath,
  buildHouseholdSettlementsPath,
} from "@/features/households/constants";
import { getHouseholdSettingsPageData } from "@/features/households/lifecycle-queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pengaturan Kos · KosMate",
  description:
    "Kelola identitas kelompok kos, zona waktu pelaporan, dan keanggotaan Anda.",
};

type Params = Promise<{ householdId: string }>;

function formatDate(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone,
  }).format(date);
}

export default async function HouseholdSettingsPage({
  params,
}: {
  params: Params;
}) {
  const { householdId } = await params;
  const data = await getHouseholdSettingsPageData(householdId);
  const { context, selfExitReadiness } = data;
  const isAdmin = context.membership.role === "admin";
  const overviewPath = buildHouseholdPath(context.household.id);
  const membersPath = buildHouseholdMembersPath(context.household.id);
  const settlementsPath = buildHouseholdSettlementsPath(context.household.id);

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
        <span className="font-semibold text-ink">Pengaturan Kos</span>
      </div>

      <PageHeader
        eyebrow={context.household.name}
        title="Pengaturan Kos"
        description="Lihat informasi kelompok kos, sesuaikan zona waktu pelaporan, atau kelola keanggotaan Anda."
        actions={
          <Badge variant={isAdmin ? "forest" : "sage"}>
            {HOUSEHOLD_ROLE_LABELS[context.membership.role]} Aktif
          </Badge>
        }
      />

      {/* Summary Metadata */}
      <Surface className="grid gap-4 p-5 sm:grid-cols-3 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
            <CalendarClock className="h-4 w-4" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-ink-muted">
              Dibuat pada
            </p>
            <p className="mt-0.5 text-sm font-semibold text-ink">
              {formatDate(context.household.createdAt, context.household.timezone)}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              Diperbarui{" "}
              {formatDate(data.householdUpdatedAt, context.household.timezone)}
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
            <Users className="h-4 w-4" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-ink-muted">
              Komposisi Anggota
            </p>
            <p className="mt-0.5 text-sm font-semibold text-ink">
              {data.activeMemberCount} aktif ({data.activeAdminCount} Admin)
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              {data.inactiveMemberCount} mantan anggota tercatat
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
            <ShieldCheck className="h-4 w-4" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-ink-muted">
              Zona Waktu &amp; Peran Anda
            </p>
            <p className="mt-0.5 truncate text-sm font-semibold text-ink">
              {context.household.timezone}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              Peran: {HOUSEHOLD_ROLE_LABELS[context.membership.role]} Aktif
            </p>
          </div>
        </div>
      </Surface>

      {/* Household Settings Form (Admin) or Read-Only View (Member) */}
      <Surface className="p-5 sm:p-6">
        <div className="mb-5 flex items-start justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
              <Settings className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">
                Identitas &amp; Zona Waktu Kelompok
              </h2>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {isAdmin
                  ? "Perubahan langsung tersimpan ke database dengan pencatatan audit otomatis."
                  : "Mode baca saja. Hanya Admin Kos aktif yang dapat mengubah pengaturan ini."}
              </p>
            </div>
          </div>
          {!isAdmin ? <Badge variant="neutral">Hanya Baca</Badge> : null}
        </div>

        {isAdmin ? (
          <HouseholdSettingsForm
            key={context.household.id}
            householdId={context.household.id}
            initialName={context.household.name}
            initialTimezone={context.household.timezone}
            initialAddress={context.household.address}
            initialDescription={context.household.description}
          />
        ) : (
          <div className="space-y-4">
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium text-ink-muted">
                  Nama kelompok kos
                </dt>
                <dd className="mt-1 font-semibold text-ink">
                  {context.household.name}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-ink-muted">
                  Zona waktu pelaporan
                </dt>
                <dd className="mt-1 font-semibold text-ink">
                  {context.household.timezone}
                </dd>
              </div>
              <div>
                <dt className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted">
                  <MapPin className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Alamat kos / kontrakan
                </dt>
                <dd className="mt-1 text-ink-secondary">
                  {context.household.address ?? "Belum dicantumkan"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-ink-muted">
                  Deskripsi singkat
                </dt>
                <dd className="mt-1 text-ink-secondary">
                  {context.household.description ?? "Belum ada deskripsi"}
                </dd>
              </div>
            </dl>

            <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 p-3.5 text-xs text-ink-secondary">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-forest"
                strokeWidth={1.75}
              />
              <p className="leading-relaxed">
                Hanya <strong>Admin Kos</strong> aktif yang dapat mengubah nama,
                deskripsi, alamat, atau zona waktu kelompok kos. Hubungi Admin
                melalui daftar{" "}
                <Link href={membersPath} className="font-semibold text-forest underline">
                  Anggota &amp; Undangan
                </Link>{" "}
                bila ada informasi yang perlu diperbarui.
              </p>
            </div>
          </div>
        )}
      </Surface>

      {/* Self-Exit Section */}
      <Surface className="space-y-4 p-5 sm:p-6">
        <div className="flex items-start gap-3 border-b border-border pb-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-status-danger-bg text-status-danger">
            <LogOut className="h-4 w-4" strokeWidth={1.75} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Keanggotaan Anda &amp; Keluar dari Kos
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Anda dapat keluar dari kelompok kos bila saldo bersih{" "}
              <strong className="tabular-money">Rp 0</strong>, tidak ada
              pelunasan pending, dan bukan satu-satunya Admin aktif.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <p className="text-[11px] text-ink-muted">Saldo terkonfirmasi</p>
            <p className="tabular-money mt-0.5 text-sm font-semibold text-ink">
              {selfExitReadiness.confirmedBalanceFormatted}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <p className="text-[11px] text-ink-muted">Pending keluar</p>
            <p className="tabular-money mt-0.5 text-sm font-semibold text-ink">
              {selfExitReadiness.pendingOutFormatted}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <p className="text-[11px] text-ink-muted">Pending masuk</p>
            <p className="tabular-money mt-0.5 text-sm font-semibold text-ink">
              {selfExitReadiness.pendingInFormatted}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-ink-secondary">
            {selfExitReadiness.canExitNow ? (
              <span className="font-medium text-status-success">
                Siap keluar — seluruh syarat saldo dan peran terpenuhi.
              </span>
            ) : (
              <span className="text-status-warning">
                Belum dapat keluar: {selfExitReadiness.exitBlockReasons[0]}{" "}
                <Link href={settlementsPath} className="font-semibold underline">
                  Cek Tagihan &amp; Saldo
                </Link>
              </span>
            )}
          </div>

          <div className="shrink-0">
            <DeactivateOrLeaveDialog
              key={`settings-leave-${context.household.id}:${context.userId}`}
              householdId={context.household.id}
              householdName={context.household.name}
              targetUserId={context.userId}
              targetFullName={context.userFullName}
              mode="leave_self"
              confirmedBalanceFormatted={selfExitReadiness.confirmedBalanceFormatted}
              pendingOutFormatted={selfExitReadiness.pendingOutFormatted}
              pendingInFormatted={selfExitReadiness.pendingInFormatted}
              hasNonZeroConfirmedBalance={selfExitReadiness.hasNonZeroConfirmedBalance}
              hasPendingSettlement={selfExitReadiness.hasPendingSettlement}
              isLastActiveAdmin={selfExitReadiness.isLastActiveAdmin}
              exitBlockReasons={selfExitReadiness.exitBlockReasons}
              buttonSize="md"
            />
          </div>
        </div>
      </Surface>
    </div>
  );
}
