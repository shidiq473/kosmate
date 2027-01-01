import Link from "next/link";
import type { ReactNode } from "react";
import { Home, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { signOutAction } from "@/features/auth/actions";

export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-4 sm:gap-6">
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-2 text-ink hover:opacity-85"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-forest text-white">
                <Home className="h-4 w-4" strokeWidth={1.85} />
              </span>
              <span className="text-sm font-semibold tracking-tight">
                KosMate
              </span>
            </Link>

            <nav
              aria-label="Navigasi akun global"
              className="flex items-center gap-1 text-xs font-medium"
            >
              <Link
                href="/dashboard"
                className="rounded-md px-2.5 py-1.5 text-ink-secondary transition-colors hover:bg-muted hover:text-ink"
              >
                Ruang Akun
              </Link>
              <Link
                href="/onboarding?mode=switch"
                className="rounded-md px-2.5 py-1.5 text-ink-secondary transition-colors hover:bg-muted hover:text-ink"
              >
                Daftar Kos
              </Link>
              <Link
                href="/account/profile"
                aria-current="page"
                className="rounded-md bg-forest-subtle px-2.5 py-1.5 text-forest"
              >
                Profil &amp; Privasi
              </Link>
            </nav>
          </div>

          <form action={signOutAction} className="shrink-0">
            <Button type="submit" variant="outline" size="sm">
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">Keluar</span>
            </Button>
          </form>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
