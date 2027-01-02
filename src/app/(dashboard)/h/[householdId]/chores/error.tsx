"use client";

import Link from "next/link";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";

export default function HouseholdChoresError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="space-y-4">
      <ErrorState
        title="Gagal memuat jadwal piket"
        description="Informasi jadwal piket dan tugas rumah belum dapat dimuat saat ini. Silakan coba kembali."
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={reset} size="sm">
          Coba Lagi
        </Button>
        <Link
          href="/onboarding?mode=switch"
          className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-muted"
        >
          Pilih Kelompok Kos
        </Link>
      </div>
    </div>
  );
}
