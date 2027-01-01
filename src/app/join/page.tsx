import type { Metadata } from "next";
import Link from "next/link";
import {
  CalendarClock,
  Home,
  KeyRound,
  LogOut,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Surface } from "@/components/ui/surface";
import { PageHeader } from "@/components/layout/page-header";
import { HOUSEHOLD_ROLE_LABELS } from "@/domain";
import { signOutAction } from "@/features/auth/actions";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { AcceptInvitationForm } from "@/features/households/components/accept-invitation-form";
import { buildHouseholdPath } from "@/features/households/constants";
import { getJoinInvitationPageData } from "@/features/households/invitation-queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Gabung Kelompok Kos · KosMate",
  description:
    "Tinjau dan terima undangan untuk bergabung ke kelompok kos di KosMate.",
  referrer: "no-referrer",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirst(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function formatExpiry(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(date);
}

const REJECTED_PREVIEW_MESSAGES: Record<
  "invalid_format" | "not_found" | "revoked" | "already_used" | "expired" | "email_mismatch",
  { title: string; body: string }
> = {
  invalid_format: {
    title: "Format undangan tidak valid",
    body: "Pastikan Anda membuka tautan undangan secara lengkap atau memasukkan kode berformat KM-XXXX-XXXX-XXXX.",
  },
  not_found: {
    title: "Undangan tidak ditemukan",
    body: "Kode atau tautan undangan tidak cocok dengan undangan aktif mana pun. Periksa kembali atau minta undangan baru kepada Admin kos.",
  },
  revoked: {
    title: "Undangan telah dicabut",
    body: "Admin kelompok kos telah mencabut undangan ini sehingga tidak lagi dapat digunakan.",
  },
  already_used: {
    title: "Undangan sudah digunakan",
    body: "Setiap undangan KosMate hanya berlaku untuk satu kali bergabung dan tidak dapat dipakai ulang.",
  },
  expired: {
    title: "Undangan telah kedaluwarsa",
    body: "Masa berlaku undangan ini sudah berakhir. Silakan minta tautan atau kode undangan baru kepada Admin kos.",
  },
  email_mismatch: {
    title: "Undangan khusus untuk email lain",
    body: "Undangan ini dibatasi untuk alamat email yang berbeda dari akun yang sedang Anda gunakan. Keluar lalu masuk dengan email yang sesuai.",
  },
};

export default async function JoinInvitationPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const rawToken = readFirst(params.token);
  const rawCode = readFirst(params.code);

  const data = await getJoinInvitationPageData({ rawToken, rawCode });
  const preview = data.preview;

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 px-4 sm:px-6">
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
            <span className="hidden truncate text-xs text-ink-muted sm:inline max-w-[180px]">
              {data.userEmail}
            </span>
            <Link
              href="/onboarding"
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
            >
              Onboarding
            </Link>
            <Link
              href="/account/profile"
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-muted"
            >
              Profil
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

      <main className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6">
        <PageHeader
          eyebrow="Undangan Kelompok Kos"
          title="Gabung ke Ruang Kos"
          description="Masukkan kode undangan atau tinjau tautan undangan yang dibagikan Admin sebelum bergabung."
        />

        {data.errorMessage ? (
          <AuthAlert variant="danger" title="Undangan belum dapat dimuat">
            {data.errorMessage}
          </AuthAlert>
        ) : null}

        {preview &&
        preview.previewStatus === "valid" &&
        preview.householdName &&
        preview.householdTimezone &&
        preview.assignedRole &&
        preview.expiresAt ? (
          <Surface className="space-y-5 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-forest">
                  Pratinjau Undangan Valid
                </p>
                <h2 className="mt-1 text-xl font-semibold tracking-tight text-ink">
                  {preview.householdName}
                </h2>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Diundang oleh{" "}
                  <strong className="text-ink">
                    {preview.inviterName ?? "Admin Kos"}
                  </strong>
                </p>
              </div>
              <Badge
                variant={preview.assignedRole === "admin" ? "forest" : "sage"}
              >
                Peran: {HOUSEHOLD_ROLE_LABELS[preview.assignedRole]}
              </Badge>
            </div>

            <div className="grid gap-3 text-xs text-ink-secondary sm:grid-cols-2">
              <div className="flex items-start gap-2.5">
                <CalendarClock
                  className="mt-0.5 h-4 w-4 shrink-0 text-forest"
                  strokeWidth={1.75}
                />
                <div>
                  <p className="font-medium text-ink">Zona Waktu</p>
                  <p>{preview.householdTimezone}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <UserCheck
                  className="mt-0.5 h-4 w-4 shrink-0 text-forest"
                  strokeWidth={1.75}
                />
                <div>
                  <p className="font-medium text-ink">Berlaku Hingga</p>
                  <p>
                    {formatExpiry(preview.expiresAt, preview.householdTimezone)}
                  </p>
                </div>
              </div>
            </div>

            {preview.emailRestricted ? (
              <AuthAlert variant="info">
                Undangan ini khusus diverifikasi untuk akun{" "}
                <strong>{data.userEmail}</strong>.
              </AuthAlert>
            ) : null}

            <div className="border-t border-border pt-4">
              <AcceptInvitationForm
                mode={preview.mode}
                value={preview.submittedValue}
              />
            </div>
          </Surface>
        ) : null}

        {preview &&
        preview.previewStatus === "already_member" &&
        preview.householdId &&
        preview.householdName ? (
          <Surface className="space-y-4 p-5 sm:p-6">
            <AuthAlert variant="info" title="Anda sudah menjadi anggota aktif">
              Akun <strong>{data.userEmail}</strong> sudah terdaftar di kelompok{" "}
              <strong>{preview.householdName}</strong>.
            </AuthAlert>
            <Link
              href={buildHouseholdPath(preview.householdId)}
              className="inline-flex h-10 items-center rounded-lg bg-forest px-4 text-sm font-medium text-white transition-colors hover:bg-forest-hover"
            >
              Buka Ruang Kos
            </Link>
          </Surface>
        ) : null}

        {preview &&
        preview.previewStatus !== "valid" &&
        preview.previewStatus !== "already_member" ? (
          <AuthAlert
            variant="danger"
            title={REJECTED_PREVIEW_MESSAGES[preview.previewStatus].title}
          >
            {REJECTED_PREVIEW_MESSAGES[preview.previewStatus].body}
          </AuthAlert>
        ) : null}

        <Surface className="space-y-4 p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
              <KeyRound className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">
                {preview ? "Coba Kode Undangan Lain" : "Masukkan Kode Undangan"}
              </h2>
              <p className="mt-0.5 text-xs text-ink-secondary">
                Kode diverifikasi dalam bentuk hash SHA-256 di server sebelum
                menampilkan pratinjau kelompok.
              </p>
            </div>
          </div>

          <form method="GET" action="/join" className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="join-code">Kode undangan</Label>
              <Input
                id="join-code"
                name="code"
                type="text"
                autoComplete="off"
                placeholder="Contoh: KM-AB23-CD45-EF67"
                required
                className="font-mono uppercase tracking-wider"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-forest" strokeWidth={1.75} />
                Hanya satu kali pakai per undangan.
              </p>
              <Button type="submit" variant={preview ? "outline" : "primary"}>
                Periksa Undangan
              </Button>
            </div>
          </form>
        </Surface>
      </main>
    </div>
  );
}
