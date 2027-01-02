"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ClipboardCheck,
  Home,
  ReceiptText,
  Scale,
  Settings,
  Users,
} from "lucide-react";
import {
  buildHouseholdChoresPath,
  buildHouseholdExpensesPath,
  buildHouseholdMembersPath,
  buildHouseholdPath,
  buildHouseholdSettingsPath,
  buildHouseholdSettlementsPath,
} from "../constants";

export interface HouseholdNavLinksProps {
  householdId: string;
  variant: "sidebar" | "bottom";
}

export function HouseholdNavLinks({
  householdId,
  variant,
}: HouseholdNavLinksProps) {
  const pathname = usePathname();
  const overviewPath = buildHouseholdPath(householdId);
  const expensesPath = buildHouseholdExpensesPath(householdId);
  const settlementsPath = buildHouseholdSettlementsPath(householdId);
  const choresPath = buildHouseholdChoresPath(householdId);
  const membersPath = buildHouseholdMembersPath(householdId);
  const settingsPath = buildHouseholdSettingsPath(householdId);

  const isOverviewActive = pathname === overviewPath;
  const isExpensesActive =
    pathname === expensesPath || pathname.startsWith(`${expensesPath}/`);
  const isSettlementsActive =
    pathname === settlementsPath || pathname.startsWith(`${settlementsPath}/`);
  const isChoresActive =
    pathname === choresPath || pathname.startsWith(`${choresPath}/`);
  const isMembersActive =
    pathname === membersPath || pathname.startsWith(`${membersPath}/`);
  const isSettingsActive =
    pathname === settingsPath || pathname.startsWith(`${settingsPath}/`);

  if (variant === "sidebar") {
    const items = [
      {
        label: "Ringkasan Kos",
        href: overviewPath,
        active: isOverviewActive,
        icon: Home,
      },
      {
        label: "Pengeluaran",
        href: expensesPath,
        active: isExpensesActive,
        icon: ReceiptText,
      },
      {
        label: "Tagihan & Saldo",
        href: settlementsPath,
        active: isSettlementsActive,
        icon: Scale,
      },
      {
        label: "Jadwal Piket",
        href: choresPath,
        active: isChoresActive,
        icon: ClipboardCheck,
      },
      {
        label: "Anggota & Undangan",
        href: membersPath,
        active: isMembersActive,
        icon: Users,
      },
      {
        label: "Pengaturan Kos",
        href: settingsPath,
        active: isSettingsActive,
        icon: Settings,
      },
    ];

    return (
      <nav aria-label="Navigasi kelompok kos" className="space-y-1">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                item.active
                  ? "bg-forest-subtle text-forest"
                  : "text-ink-secondary hover:bg-muted hover:text-ink"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    );
  }

  const mobileItems = [
    {
      label: "Ringkasan",
      href: overviewPath,
      active: isOverviewActive,
      icon: Home,
    },
    {
      label: "Pengeluaran",
      href: expensesPath,
      active: isExpensesActive,
      icon: ReceiptText,
    },
    {
      label: "Tagihan",
      href: settlementsPath,
      active: isSettlementsActive,
      icon: Scale,
    },
    {
      label: "Piket",
      href: choresPath,
      active: isChoresActive,
      icon: ClipboardCheck,
    },
    {
      label: "Anggota",
      href: membersPath,
      active: isMembersActive,
      icon: Users,
    },
  ];

  return (
    <nav
      aria-label="Navigasi bawah mobile"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur lg:hidden"
    >
      <div className="mx-auto grid max-w-lg grid-cols-5 px-1.5 py-1.5">
        {mobileItems.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                item.active
                  ? "text-forest"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              <Icon className="h-4 w-4" strokeWidth={1.8} />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
