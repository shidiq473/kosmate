"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  KeyRound,
  Layers,
  Plus,
} from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { HOUSEHOLD_ROLE_LABELS, type HouseholdRole } from "@/domain";
import { switchHouseholdAction } from "../actions";
import { sanitizeHouseholdSubpath } from "../constants";
import type { ActiveHouseholdSummary } from "../queries";

export interface HouseholdSwitcherProps {
  currentHousehold: {
    id: string;
    name: string;
    timezone: string;
  };
  currentRole: HouseholdRole;
  activeHouseholds: ActiveHouseholdSummary[];
  compact?: boolean;
}

export function HouseholdSwitcher({
  currentHousehold,
  currentRole,
  activeHouseholds,
  compact = false,
}: HouseholdSwitcherProps) {
  const pathname = usePathname();
  const currentSubpath = sanitizeHouseholdSubpath(pathname);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [pathname, currentHousehold.id]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    function handlePointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open]);

  const roleLabel = HOUSEHOLD_ROLE_LABELS[currentRole];
  const hasMultiple = activeHouseholds.length > 1;

  return (
    <div ref={containerRef} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Ganti kelompok kos. Saat ini: ${currentHousehold.name}`}
        className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-surface text-left transition-colors hover:bg-muted ${
          compact ? "h-9 px-2" : "px-2.5 py-2"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <AvatarInitials
            fullName={currentHousehold.name}
            size="sm"
            className="shrink-0"
          />
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-xs font-semibold text-ink">
              {currentHousehold.name}
            </span>
            {!compact ? (
              <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
                <span>{roleLabel}</span>
                {hasMultiple ? (
                  <span className="rounded bg-sage-soft/70 px-1 py-0 text-[10px] font-medium text-forest">
                    {activeHouseholds.length} kos
                  </span>
                ) : null}
              </span>
            ) : null}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform ${
            open ? "rotate-180" : ""
          }`}
          strokeWidth={1.85}
        />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Pilih kelompok kos aktif"
          className={`absolute z-40 mt-1.5 overflow-hidden rounded-xl border border-border bg-surface shadow-lg ${
            compact
              ? "left-0 w-[min(19rem,calc(100vw-2rem))]"
              : "left-0 right-0 min-w-[15rem]"
          }`}
        >
          <div className="border-b border-border bg-muted/40 px-3 py-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-secondary">
              Kelompok Kos Aktif ({activeHouseholds.length})
            </p>
          </div>

          <ul className="max-h-64 divide-y divide-border/60 overflow-y-auto p-1.5">
            {activeHouseholds.map((hh) => {
              const isCurrent = hh.householdId === currentHousehold.id;
              const hhRoleLabel = HOUSEHOLD_ROLE_LABELS[hh.role];

              if (isCurrent) {
                return (
                  <li key={hh.householdId}>
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-forest-subtle px-2.5 py-2 text-forest">
                      <span className="flex min-w-0 items-center gap-2">
                        <AvatarInitials
                          fullName={hh.name}
                          size="sm"
                          className="shrink-0"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-forest">
                            {hh.name}
                          </span>
                          <span className="block truncate text-[10px] text-ink-secondary">
                            {hh.timezone} · {hhRoleLabel}
                          </span>
                        </span>
                      </span>
                      <Check
                        className="h-3.5 w-3.5 shrink-0 text-forest"
                        strokeWidth={2}
                      />
                    </div>
                  </li>
                );
              }

              return (
                <li key={hh.householdId}>
                  <form action={switchHouseholdAction}>
                    <input
                      type="hidden"
                      name="targetHouseholdId"
                      value={hh.householdId}
                    />
                    <input
                      type="hidden"
                      name="subpath"
                      value={currentSubpath}
                    />
                    <button
                      type="submit"
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <AvatarInitials
                          fullName={hh.name}
                          size="sm"
                          className="shrink-0"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-ink">
                            {hh.name}
                          </span>
                          <span className="block truncate text-[10px] text-ink-muted">
                            {hh.timezone}
                          </span>
                        </span>
                      </span>
                      <Badge
                        variant={hh.role === "admin" ? "forest" : "sage"}
                        className="shrink-0 text-[10px]"
                      >
                        {hhRoleLabel}
                      </Badge>
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>

          {activeHouseholds.length === 1 ? (
            <p className="border-t border-border/60 px-3 py-2 text-[11px] text-ink-muted">
              Anda saat ini tergabung di 1 kelompok kos aktif.
            </p>
          ) : null}

          <div className="space-y-0.5 border-t border-border bg-canvas/70 p-1.5 text-xs">
            <Link
              href="/onboarding?mode=create"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 font-medium text-ink transition-colors hover:bg-muted"
            >
              <Plus className="h-3.5 w-3.5 text-forest" strokeWidth={1.85} />
              Buat Kelompok Kos Baru
            </Link>
            <Link
              href="/join"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 font-medium text-ink transition-colors hover:bg-muted"
            >
              <KeyRound className="h-3.5 w-3.5 text-forest" strokeWidth={1.75} />
              Gabung via Undangan
            </Link>
            <Link
              href="/onboarding?mode=switch"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 font-medium text-ink-secondary transition-colors hover:bg-muted hover:text-ink"
            >
              <Layers className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
              Kelola Daftar Kelompok
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
