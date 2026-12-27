"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/feedback/error-state";

export default function OnboardingError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <ErrorState
        title="Gagal memuat ruang akun"
        description="Sesi terverifikasi tidak dapat dibaca saat ini. Silakan muat ulang atau masuk kembali ke akun KosMate Anda."
        action={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={reset}>
              Coba Lagi
            </Button>
            <Link
              href="/login"
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-muted"
            >
              Masuk Ulang
            </Link>
          </div>
        }
      />
    </main>
  );
}
