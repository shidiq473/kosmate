import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { Building2, Home, KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Surface } from "@/components/ui/surface";
import { PageHeader } from "@/components/layout/page-header";
import { HOUSEHOLD_ROLE_LABELS } from "@/domain";
import { signOutAction } from "@/features/auth/actions";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { switchHouseholdAction } from "@/features/households/actions";
import { CreateHouseholdForm } from "@/features/households/components/create-household-form";
import { buildHouseholdPath } from "@/features/households/constants";
import { mapOnboardingQueryErrorAlert } from "@/features/households/errors";
import { getOnboardingPageData } from "@/features/households/queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Onboarding Kelompok Kos · KosMate",
  description:
    "Buat kelompok kos baru untuk mulai mengelola kehidupan bersama di KosMate.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirst(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const mode = readFirst(params.mode);
  const verified = readFirst(params.verified) === "1";
  const passwordUpdated = readFirst(params.passwordUpdated) === "1";
  const left = readFirst(params.left) === "1";
  const queryErrorAlert = mapOnboardingQueryErrorAlert(readFirst(params.error));

  const stayOnPage =
    mode === "create" || mode === "switch" || Boolean(queryErrorAlert);
  const data = await getOnboardingPageData({ stayOnPage });
  const idempotencyKey = randomUUID();

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-2 text-ink hover:opacity-85"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-forest text-white">
              <Home className="h-4 w-4" strokeWidth={1.85} />
            </span>
            <span className="text-sm font-semibold tracking-tight">KosMate</span>
          </Link>

          <div className="flex items-center gap-2">
            {data.preferredHouseholdId ? (
              <Link
                href={buildHouseholdPath(data.preferredHouseholdId)}
                className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
              >
                Kembali ke Ruang Kos
              </Link>
            ) : null}
            <Link
              href="/account/profile"
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
            >
              Profil &amp; Privasi
            </Link>
            <form action={signOutAction}>
              <Button type="submit" variant="outline" size="sm">
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span className="hidden sm:inline">Keluar</span>
              </Button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        <PageHeader
          eyebrow="Langkah Awal KosMate"
          title={
            data.activeHouseholds.length > 0
              ? "Buat Kelompok Kos Baru"
              : `Selamat datang, ${data.fullName}`
          }
          description="Buat kelompok kos baru untuk mulai mengelola pengeluaran, tagihan, dan kehidupan bersama dalam ruang data yang terisolasi."
        />

        {verified ? (
          <AuthAlert variant="success" title="Email terverifikasi">
            Alamat email Anda telah berhasil dikonfirmasi. Anda dapat langsung
            membuat kelompok kos baru di bawah ini.
          </AuthAlert>
        ) : null}

        {passwordUpdated ? (
          <AuthAlert variant="success" title="Kata sandi diperbarui">
            Kata sandi akun KosMate Anda berhasil diperbarui dengan aman.
          </AuthAlert>
        ) : null}

        {left ? (
          <AuthAlert variant="success" title="Berhasil keluar dari kelompok kos">
            Keanggotaan Anda telah dinonaktifkan secara aman dan riwayat
            transaksi tetap tersimpan. Buat kelompok kos baru atau gabung lewat
            kode undangan di bawah ini.
          </AuthAlert>
        ) : null}

        {queryErrorAlert ? (
          <AuthAlert
            variant={queryErrorAlert.variant}
            title={queryErrorAlert.title}
          >
            {queryErrorAlert.message}
          </AuthAlert>
        ) : null}

        {data.activeHouseholds.length > 0 ? (
          <Surface className="space-y-4 p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Kelompok Kos Aktif Anda ({data.activeHouseholds.length})
                </h2>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Pilih kelompok kos untuk membuka ruang kerja terisolasi pada
                  URL masing-masing.
                </p>
              </div>
              <Badge variant="sage">URL-First Context</Badge>
            </div>

            <ul className="divide-y divide-border">
              {data.activeHouseholds.map((hh) => {
                const isPreferred =
                  hh.householdId === data.preferredHouseholdId;
                return (
                  <li
                    key={hh.householdId}
                    className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-ink">
                          {hh.name}
                        </p>
                        <Badge
                          variant={hh.role === "admin" ? "forest" : "sage"}
                        >
                          {HOUSEHOLD_ROLE_LABELS[hh.role]}
                        </Badge>
                        {isPreferred ? (
                          <Badge variant="neutral">Terakhir Dibuka</Badge>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-ink-muted">
                        Zona waktu: {hh.timezone}
                      </p>
                    </div>

                    <form action={switchHouseholdAction} className="shrink-0">
                      <input
                        type="hidden"
                        name="targetHouseholdId"
                        value={hh.householdId}
                      />
                      <Button type="submit" variant="outline" size="sm">
                        Buka Ruang Kos
                      </Button>
                    </form>
                  </li>
                );
              })}
            </ul>
          </Surface>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-3">
          <Surface className="p-5 sm:p-6 lg:col-span-2">
            <div className="mb-5 flex items-start gap-3 border-b border-border pb-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
                <Building2 className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Buat Kelompok Kos
                </h2>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Lengkapi identitas dasar kos atau kontrakan. Anda dapat
                  menyesuaikan informasi ini kembali di pengaturan kelompok.
                </p>
              </div>
            </div>

            <CreateHouseholdForm idempotencyKey={idempotencyKey} />
          </Surface>

          <div className="space-y-4">
            <Surface className="space-y-3 p-5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
                  <KeyRound className="h-4 w-4" strokeWidth={1.75} />
                </div>
                <h2 className="text-sm font-semibold text-ink">
                  Gabung via Undangan
                </h2>
              </div>
              <p className="text-xs leading-relaxed text-ink-secondary">
                Sudah menerima kode atau tautan undangan dari admin kos?
                Masukkan kodenya untuk meninjau kelompok sebelum bergabung.
              </p>
              <form method="GET" action="/join" className="space-y-2.5 pt-1">
                <div className="space-y-1">
                  <Label htmlFor="onboarding-invite-code">Kode undangan</Label>
                  <Input
                    id="onboarding-invite-code"
                    name="code"
                    type="text"
                    autoComplete="off"
                    placeholder="KM-XXXX-XXXX-XXXX"
                    required
                    className="font-mono text-xs uppercase tracking-wider"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Link
                    href="/join"
                    className="text-[11px] font-medium text-forest hover:underline"
                  >
                    Buka halaman /join
                  </Link>
                  <Button type="submit" variant="outline" size="sm">
                    Periksa Kode
                  </Button>
                </div>
              </form>
            </Surface>

            <Surface className="space-y-2 p-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <ShieldCheck
                  className="h-4 w-4 text-forest"
                  strokeWidth={1.75}
                />
                <span>Isolasi &amp; Otoritas Admin</span>
              </div>
              <p className="text-xs leading-relaxed text-ink-secondary">
                Setiap kelompok memiliki isolasi data berbasis PostgreSQL RLS
                dan konteks URL eksplisit{" "}
                <code className="font-mono text-[11px]">/h/[householdId]</code>.
                Pembuat kelompok otomatis memperoleh role{" "}
                <strong>Admin aktif</strong> melalui transaksi atomik server.
              </p>
            </Surface>
          </div>
        </div>
      </main>
    </div>
  );
}
