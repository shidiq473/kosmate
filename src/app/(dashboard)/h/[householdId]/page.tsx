import type { Metadata } from "next";
import Link from "next/link";
import {
  CalendarClock,
  ClipboardCheck,
  MapPin,
  ReceiptText,
  Scale,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import { PageHeader } from "@/components/layout/page-header";
import { HOUSEHOLD_ROLE_LABELS } from "@/domain";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import {
  buildHouseholdChoresPath,
  buildHouseholdExpensesPath,
  buildHouseholdMembersPath,
  buildHouseholdSettingsPath,
  buildHouseholdSettlementsPath,
} from "@/features/households/constants";
import { getVerifiedHouseholdContext } from "@/features/households/queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ruang Kelompok Kos · KosMate",
  description:
    "Konteks URL terverifikasi untuk kelompok kos aktif di KosMate.",
};

type Params = Promise<{ householdId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirst(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function formatDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone,
  }).format(date);
}

export default async function HouseholdLandingPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { householdId } = await params;
  const query = await searchParams;
  const created = readFirst(query.created) === "1";
  const joined = readFirst(query.joined) === "1";
  const left = readFirst(query.left) === "1";

  const context = await getVerifiedHouseholdContext(householdId);
  const roleLabel = HOUSEHOLD_ROLE_LABELS[context.membership.role];
  const expensesPath = buildHouseholdExpensesPath(context.household.id);
  const settlementsPath = buildHouseholdSettlementsPath(context.household.id);
  const choresPath = buildHouseholdChoresPath(context.household.id);
  const membersPath = buildHouseholdMembersPath(context.household.id);
  const settingsPath = buildHouseholdSettingsPath(context.household.id);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Konteks Kelompok Kos Terverifikasi"
        title={context.household.name}
        description={
          context.household.description ??
          "Ruang kelompok kos aktif Anda. Informasi konteks diambil langsung dari URL dan diverifikasi terhadap keanggotaan aktif di PostgreSQL RLS."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={context.membership.role === "admin" ? "forest" : "sage"}>
              {roleLabel} Aktif
            </Badge>
            <Link
              href={expensesPath}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-forest px-3 text-xs font-medium text-white transition-colors hover:bg-forest-hover"
            >
              <ReceiptText className="h-3.5 w-3.5" strokeWidth={1.75} />
              Pengeluaran
            </Link>
            <Link
              href={settlementsPath}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
            >
              <Scale className="h-3.5 w-3.5 text-forest" strokeWidth={1.75} />
              Tagihan &amp; Saldo
            </Link>
            <Link
              href={choresPath}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
            >
              <ClipboardCheck className="h-3.5 w-3.5 text-forest" strokeWidth={1.75} />
              Jadwal Piket
            </Link>
            <Link
              href={membersPath}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
            >
              <Users className="h-3.5 w-3.5 text-forest" strokeWidth={1.75} />
              Anggota &amp; Undangan
            </Link>
            <Link
              href={settingsPath}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
            >
              <Settings className="h-3.5 w-3.5 text-forest" strokeWidth={1.75} />
              Pengaturan Kos
            </Link>
          </div>
        }
      />

      {left ? (
        <AuthAlert
          variant="success"
          title="Berhasil keluar dari kelompok kos sebelumnya"
        >
          Keanggotaan Anda pada kelompok kos sebelumnya telah dinonaktifkan
          secara aman. Anda sekarang berada di{" "}
          <strong>{context.household.name}</strong>.
        </AuthAlert>
      ) : null}

      {created ? (
        <AuthAlert variant="success" title="Kelompok kos berhasil dibuat">
          Kelompok <strong>{context.household.name}</strong> telah dibuat secara
          atomik dan keanggotaan <strong>Admin aktif</strong> Anda sudah
          tercatat. Anda dapat mengundang penghuni melalui menu{" "}
          <Link href={membersPath} className="font-semibold underline">
            Anggota &amp; Undangan
          </Link>
          .
        </AuthAlert>
      ) : null}

      {joined ? (
        <AuthAlert variant="success" title="Berhasil bergabung">
          Selamat datang di <strong>{context.household.name}</strong>!
          Keanggotaan Anda sebagai <strong>{roleLabel} aktif</strong> telah
          tercatat secara atomik.
        </AuthAlert>
      ) : null}

      <Surface className="space-y-5 p-5 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
              <CalendarClock className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <p className="text-xs font-medium text-ink-secondary">
                Zona Waktu Pelaporan
              </p>
              <p className="mt-0.5 text-sm font-semibold text-ink">
                {context.household.timezone}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
              <UserCheck className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <p className="text-xs font-medium text-ink-secondary">
                Keanggotaan Anda
              </p>
              <p className="mt-0.5 text-sm font-semibold text-ink">
                {roleLabel} · Bergabung{" "}
                {formatDateTime(
                  context.membership.joinedAt,
                  context.household.timezone
                )}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 sm:col-span-2 lg:col-span-1">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
              <MapPin className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-ink-secondary">Alamat</p>
              <p className="mt-0.5 text-sm font-semibold text-ink">
                {context.household.address ?? "Belum dicantumkan"}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2.5 border-t border-border pt-4 text-xs text-ink-secondary">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-forest"
            strokeWidth={1.75}
          />
          <div className="space-y-1">
            <p className="font-semibold text-ink">
              Konteks URL-First:{" "}
              <code className="font-mono text-[11px] font-normal text-ink-secondary">
                /h/{context.household.id}
              </code>
            </p>
            <p className="leading-relaxed text-ink-muted">
              Tahap <strong>Phase 2E</strong> mengaktifkan konteks multi-household
              URL-first beserta pengalih kelompok kos desktop &amp; mobile.
              Modul pengeluaran, pelunasan, jadwal piket, dan laporan bulanan
              akan dimulai setelah persetujuan Phase 2E.
            </p>
          </div>
        </div>
      </Surface>
    </div>
  );
}
