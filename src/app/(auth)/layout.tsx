import Link from "next/link";
import type { ReactNode } from "react";
import { Home } from "lucide-react";
import { Surface } from "@/components/ui/surface";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <header className="border-b border-border bg-surface/80 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 text-ink transition-opacity hover:opacity-85"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-forest text-white">
              <Home className="h-4 w-4" strokeWidth={1.85} />
            </span>
            <span className="flex flex-col leading-tight">
              <span className="text-sm font-semibold tracking-tight">
                KosMate
              </span>
              <span className="text-[11px] text-ink-muted">
                Live Together. Manage Smarter.
              </span>
            </span>
          </Link>

          <Link
            href="/"
            className="text-xs font-medium text-ink-secondary hover:text-forest"
          >
            Kembali ke beranda
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-[420px]">
          <Surface className="p-6 shadow-sm sm:p-7">{children}</Surface>
          <p className="mt-5 text-center text-[11px] leading-relaxed text-ink-muted">
            Sesi Anda dilindungi cookie HTTP-only terverifikasi di server dan
            pembatasan akses data berbasis PostgreSQL RLS.
          </p>
        </div>
      </main>
    </div>
  );
}
