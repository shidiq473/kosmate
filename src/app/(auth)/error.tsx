"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/feedback/error-state";

export default function AuthError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="space-y-4">
      <ErrorState
        title="Halaman autentikasi mengalami kendala"
        description="Terjadi kesalahan tak terduga saat memuat halaman. Silakan coba muat ulang atau kembali ke halaman masuk."
        action={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={reset}>
              Coba Lagi
            </Button>
            <Link
              href="/login"
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-muted"
            >
              Ke Halaman Masuk
            </Link>
          </div>
        }
      />
    </div>
  );
}
