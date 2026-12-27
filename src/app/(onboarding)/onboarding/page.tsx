import type { Metadata } from "next";
import Link from "next/link";
import { Home, LogOut, ShieldCheck, Users } from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import { signOutAction } from "@/features/auth/actions";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { getAuthGateSnapshot } from "@/features/auth/queries";

export const metadata: Metadata = {
  title: "Ruang Akun · KosMate",
  description: "Halaman terlindungi untuk memverifikasi sesi autentikasi KosMate.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirst(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function OnboardingGatePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  // Defense-in-depth: memverifikasi sesi dengan supabase.auth.getUser()
  // dan membaca data profil serta keanggotaan aktif di bawah PostgreSQL RLS.
  const snapshot = await getAuthGateSnapshot("/onboarding");
  const params = await searchParams;
  const verified = readFirst(params.verified) === "1";
  const passwordUpdated = readFirst(params.passwordUpdated) === "1";

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 text-ink hover:opacity-85"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-forest text-white">
              <Home className="h-4 w-4" strokeWidth={1.85} />
            </span>
            <span className="text-sm font-semibold tracking-tight">KosMate</span>
          </Link>

          <div className="flex items-center gap-2">
            <Link
              href="/account/profile"
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
            >
              Profil &amp; Privasi
            </Link>
            <form action={signOutAction}>
              <Button type="submit" variant="outline" size="sm">
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                Keluar
              </Button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 py-8 sm:px-6">
        {verified ? (
          <AuthAlert variant="success" title="Email terverifikasi">
            Alamat email Anda telah berhasil dikonfirmasi dan sesi aktif telah
            disimpan di cookie server.
          </AuthAlert>
        ) : null}

        {passwordUpdated ? (
          <AuthAlert variant="success" title="Kata sandi diperbarui">
            Kata sandi akun KosMate Anda berhasil diperbarui dengan aman.
          </AuthAlert>
        ) : null}

        <Surface className="space-y-6 p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3.5">
              <AvatarInitials fullName={snapshot.fullName} size="lg" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-lg font-semibold text-ink">
                    {snapshot.fullName}
                  </h1>
                  <Badge
                    variant={snapshot.emailConfirmedAt ? "success" : "warning"}
                  >
                    {snapshot.emailConfirmedAt
                      ? "Email Terverifikasi"
                      : "Menunggu Verifikasi"}
                  </Badge>
                </div>
                <p className="truncate text-xs text-ink-secondary">
                  {snapshot.email}
                </p>
              </div>
            </div>

            <Badge variant="forest">Phase 2B · Profil Aktif</Badge>
          </div>

          <div className="grid gap-3 border-t border-border pt-5 sm:grid-cols-2">
            <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
                <ShieldCheck className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <div>
                <p className="text-xs font-medium text-ink-secondary">
                  Verifikasi Server (`getUser()`)
                </p>
                <p className="mt-0.5 text-sm font-semibold text-ink">
                  Identitas Valid (RLS Aktif)
                </p>
                <p className="mt-1 font-mono text-[11px] text-ink-muted">
                  ID: {snapshot.userId.slice(0, 8)}...{snapshot.userId.slice(-4)}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
                <Users className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <div>
                <p className="text-xs font-medium text-ink-secondary">
                  Kelompok Kos Aktif
                </p>
                <p className="mt-0.5 text-sm font-semibold text-ink">
                  {snapshot.activeHouseholdCount > 0
                    ? `${snapshot.activeHouseholdCount} kelompok kos terdaftar`
                    : "Belum bergabung ke kelompok kos"}
                </p>
                <p className="mt-1 text-[11px] text-ink-muted">
                  Pembacaan langsung dari <code className="font-mono">household_members</code> via RLS.
                </p>
              </div>
            </div>
          </div>

          <AuthAlert variant="info" title="Tahap Phase 2B — Profil & Privasi">
            Pengelolaan nama tampilan, kontak, informasi pembayaran, dan
            pengaturan privasi telah tersedia di{" "}
            <Link
              href="/account/profile"
              className="font-semibold text-forest underline underline-offset-2 hover:text-forest-hover"
            >
              halaman Profil &amp; Privasi
            </Link>
            . Pembuatan kelompok kos (Phase 2C), undangan (Phase 2D), serta
            konteks URL <code className="font-mono">/h/[householdId]</code>{" "}
            (Phase 2E) akan diaktifkan setelah evaluasi tahap ini.
          </AuthAlert>
        </Surface>
      </main>
    </div>
  );
}
