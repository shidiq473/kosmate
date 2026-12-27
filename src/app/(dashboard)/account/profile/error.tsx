"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/feedback/error-state";

export default function ProfileError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorState
      title="Data profil belum dapat dimuat"
      description="Terjadi kendala saat membaca data akun Anda. Detail internal tidak ditampilkan demi keamanan. Silakan coba lagi atau masuk kembali."
      action={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={reset}>
            Coba Lagi
          </Button>
          <Link
            href="/login?next=%2Faccount%2Fprofile"
            className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-muted"
          >
            Masuk Ulang
          </Link>
        </div>
      }
    />
  );
}
