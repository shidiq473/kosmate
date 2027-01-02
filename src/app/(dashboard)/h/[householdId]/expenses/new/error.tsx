"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/feedback/error-state";

export default function NewExpenseError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorState
      title="Formulir pengeluaran belum dapat dimuat"
      description="Terjadi kendala saat menyiapkan data anggota kelompok kos. Detail internal disembunyikan demi keamanan."
      action={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={reset}>
            Coba Lagi
          </Button>
          <Link
            href="/onboarding?mode=switch"
            className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-muted"
          >
            Pilih Kelompok Kos
          </Link>
        </div>
      }
    />
  );
}
