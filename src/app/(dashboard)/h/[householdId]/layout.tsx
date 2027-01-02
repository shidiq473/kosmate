import Link from "next/link";
import type { ReactNode } from "react";
import { Home, LogOut, Settings, UserCircle2 } from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Button } from "@/components/ui/button";
import { signOutAction } from "@/features/auth/actions";
import { HouseholdNavLinks } from "@/features/households/components/household-nav-links";
import { HouseholdSwitcher } from "@/features/households/components/household-switcher";
import { buildHouseholdSettingsPath } from "@/features/households/constants";
import { getVerifiedHouseholdShellData } from "@/features/households/queries";

export const dynamic = "force-dynamic";

type Params = Promise<{ householdId: string }>;

export default async function HouseholdLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Params;
}) {
  const { householdId } = await params;
  const shell = await getVerifiedHouseholdShellData(householdId);
  const currentHousehold = {
    id: shell.context.household.id,
    name: shell.context.household.name,
    timezone: shell.context.household.timezone,
  };

  return (
    <div className="min-h-screen bg-canvas">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-20 lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-border lg:bg-surface">
        <div className="flex h-14 items-center gap-2 border-b border-border px-4">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-ink hover:opacity-85"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-forest text-white">
              <Home className="h-4 w-4" strokeWidth={1.85} />
            </span>
            <span className="text-sm font-semibold tracking-tight">KosMate</span>
          </Link>
        </div>

        <div className="space-y-5 p-3">
          <div className="space-y-1.5">
            <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Ruang Kos Aktif
            </p>
            <HouseholdSwitcher
              key={`desktop-${currentHousehold.id}`}
              currentHousehold={currentHousehold}
              currentRole={shell.context.membership.role}
              activeHouseholds={shell.activeHouseholds}
            />
          </div>

          <div className="space-y-1.5">
            <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Navigasi
            </p>
            <HouseholdNavLinks
              key={`side-${currentHousehold.id}`}
              householdId={currentHousehold.id}
              variant="sidebar"
            />
          </div>
        </div>

        <div className="mt-auto border-t border-border p-3">
          <div className="flex items-center gap-2.5 px-1.5 pb-3">
            <AvatarInitials
              fullName={shell.context.userFullName}
              size="sm"
              className="shrink-0"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-ink">
                {shell.context.userFullName}
              </p>
              <p className="truncate text-[11px] text-ink-muted">
                {shell.context.userEmail}
              </p>
            </div>
          </div>

          <div className="space-y-1">
            <Link
              href="/account/profile"
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-muted hover:text-ink"
            >
              <UserCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              Profil &amp; Privasi
            </Link>
            <form action={signOutAction}>
              <Button
                type="submit"
                variant="outline"
                size="sm"
                className="w-full justify-start"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                Keluar
              </Button>
            </form>
          </div>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-surface lg:hidden">
        <div className="flex h-14 items-center justify-between gap-2 px-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Link
              href="/"
              aria-label="KosMate Beranda"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-forest text-white"
            >
              <Home className="h-4 w-4" strokeWidth={1.85} />
            </Link>
            <div className="min-w-0 flex-1">
              <HouseholdSwitcher
                key={`mobile-${currentHousehold.id}`}
                currentHousehold={currentHousehold}
                currentRole={shell.context.membership.role}
                activeHouseholds={shell.activeHouseholds}
                compact
              />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              href="/account/profile"
              aria-label="Profil & Privasi"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface text-ink-secondary transition-colors hover:bg-muted hover:text-ink"
            >
              <UserCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            </Link>
            <Link
              href={buildHouseholdSettingsPath(currentHousehold.id)}
              aria-label="Pengaturan Kos"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface text-ink-secondary transition-colors hover:bg-muted hover:text-ink"
            >
              <Settings className="h-3.5 w-3.5" strokeWidth={1.75} />
            </Link>
            <form action={signOutAction} className="shrink-0">
              <Button
                type="submit"
                variant="outline"
                size="sm"
                aria-label="Keluar dari akun"
                className="px-2.5"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
              </Button>
            </form>
          </div>
        </div>
      </header>

      {/* Keyed main container isolates client state across household switches */}
      <div className="lg:pl-64">
        <main
          key={currentHousehold.id}
          className="mx-auto max-w-5xl px-4 py-6 pb-24 sm:px-6 lg:py-8 lg:pb-10"
        >
          {children}
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <HouseholdNavLinks
        key={`bottom-${currentHousehold.id}`}
        householdId={currentHousehold.id}
        variant="bottom"
      />
    </div>
  );
}
