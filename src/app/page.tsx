import Link from "next/link";
import { ReceiptText, ShieldCheck, Calculator, CalendarClock } from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import {
  DEFAULT_HOUSEHOLD_TIMEZONE,
  MAX_TRANSACTION_AMOUNT_IDR,
  PENDING_SETTLEMENT_STALE_HOURS,
  formatRupiah,
} from "@/domain";
import { getAuthenticatedUser } from "@/features/auth/queries";
import { SplitPreviewWorkbench } from "@/features/expenses/components/split-preview-workbench";

const DESIGN_SWATCHES = [
  { name: "Forest Green", hex: "#1B4332", className: "bg-forest" },
  { name: "Cream Canvas", hex: "#FAF9F5", className: "bg-canvas border border-border" },
  { name: "Muted Sage", hex: "#74A892", className: "bg-sage" },
  { name: "Soft Gray", hex: "#F4F2EC", className: "bg-muted border border-border" },
] as const;

export default async function HomePage() {
  const user = await getAuthenticatedUser();
  const displayName = user?.email?.split("@")[0] || "Akun";

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        eyebrow="KosMate · Phase 2E Multi-Household URL Context"
        title="Live Together. Manage Smarter."
        description="Fondasi desain, domain engine berbasis bigint, skema PostgreSQL + RLS, autentikasi SSR, undangan, serta navigasi multi-household URL-first telah aktif."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {user ? (
              <>
                <Link
                  href="/account/profile"
                  className="inline-flex h-9 items-center rounded-lg border border-border bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:bg-muted"
                >
                  Profil &amp; Privasi
                </Link>
                <Link
                  href="/dashboard"
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-forest px-3.5 text-xs font-medium text-white transition-colors hover:bg-forest-hover"
                >
                  <AvatarInitials fullName={displayName} size="sm" />
                  <span>Buka Ruang Kos</span>
                </Link>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="inline-flex h-9 items-center rounded-lg border border-border bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:bg-muted"
                >
                  Masuk
                </Link>
                <Link
                  href="/register"
                  className="inline-flex h-9 items-center rounded-lg bg-forest px-3.5 text-xs font-medium text-white transition-colors hover:bg-forest-hover"
                >
                  Daftar Akun
                </Link>
              </>
            )}
          </div>
        }
      />

      <section
        aria-label="Ringkasan konfigurasi sistem"
        className="mt-6 grid gap-3 sm:grid-cols-3"
      >
        <Surface className="flex items-start gap-3 p-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
            <Calculator className="h-4 w-4" strokeWidth={1.75} />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-secondary">
              Batas Tunggal Transaksi
            </p>
            <p className="tabular-money mt-0.5 text-base font-semibold text-ink">
              {formatRupiah(MAX_TRANSACTION_AMOUNT_IDR)}
            </p>
          </div>
        </Surface>

        <Surface className="flex items-start gap-3 p-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
            <CalendarClock className="h-4 w-4" strokeWidth={1.75} />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-secondary">
              Zona Waktu Default & Stale
            </p>
            <p className="mt-0.5 text-base font-semibold text-ink">
              {DEFAULT_HOUSEHOLD_TIMEZONE} · {PENDING_SETTLEMENT_STALE_HOURS} jam
            </p>
          </div>
        </Surface>

        <Surface className="flex items-start gap-3 p-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
            <ShieldCheck className="h-4 w-4" strokeWidth={1.75} />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-secondary">
              Status Koneksi Backend
            </p>
            <p className="mt-0.5 text-base font-semibold text-ink">
              Supabase Auth & RLS Aktif
            </p>
          </div>
        </Surface>
      </section>

      <section className="mt-6">
        <SplitPreviewWorkbench />
      </section>

      <section className="mt-8 grid gap-6 lg:grid-cols-2">
        <Surface className="p-5">
          <h2 className="text-base font-semibold text-ink">
            Token Warna & Primitif UI
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Identitas visual minimalis dengan tipografi Plus Jakarta Sans &{" "}
            <code className="font-mono text-[11px]">tabular-nums</code>.
          </p>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {DESIGN_SWATCHES.map((swatch) => (
              <div key={swatch.name} className="space-y-1.5">
                <div className={`h-10 w-full rounded-lg ${swatch.className}`} />
                <p className="text-xs font-medium text-ink">{swatch.name}</p>
                <p className="font-mono text-[11px] text-ink-muted">
                  {swatch.hex}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button size="sm">Simpan</Button>
            <Button size="sm" variant="secondary">
              Catat Bayar
            </Button>
            <Button size="sm" variant="outline">
              Batal
            </Button>
            <Badge variant="success">Terkonfirmasi</Badge>
            <Badge variant="warning">Perlu Ditindaklanjuti</Badge>
            <Badge variant="danger">Terlambat</Badge>
          </div>

          <div className="mt-4 flex items-center gap-2.5 border-t border-border pt-4">
            <AvatarInitials fullName="Anisa Putri" size="sm" />
            <AvatarInitials fullName="Budi Pratama" size="md" />
            <AvatarInitials fullName="Citra Dewi" size="lg" />
            <span className="ml-1 text-xs text-ink-secondary">
              Avatar inisial nama (upload foto ditunda dari MVP)
            </span>
          </div>
        </Surface>

        <Surface className="space-y-4 p-5">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Standar State UI Wajib
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Loading skeleton, empty state, dan error state siap dipakai ulang di seluruh modul.
            </p>
          </div>

          <div className="space-y-2 rounded-lg border border-border p-3.5">
            <div className="flex items-center justify-between">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3.5 w-20" />
            </div>
            <Skeleton className="h-3 w-48" />
          </div>

          <EmptyState
            icon={ReceiptText}
            title="Belum ada pengeluaran bulan ini"
            description="Setelah Supabase aktif pada Phase 1–4, catatan belanja bersama kelompok kos akan tampil di sini."
          />

          <ErrorState
            title="Contoh pesan kendala"
            description="Pembayaran melebihi batas saldo tersedia. Periksa kembali reservasi pending terkait."
          />
        </Surface>
      </section>
    </main>
  );
}
