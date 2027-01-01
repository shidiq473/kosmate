"use client";

import Link from "next/link";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";

export default function JoinInvitationError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-4 py-12 sm:px-6">
      <ErrorState
        title="Halaman undangan mengalami kendala"
        description="Informasi undangan belum dapat diproses saat ini. Silakan coba kembali."
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={reset} size="sm">
          Coba Lagi
        </Button>
        <Link
          href="/onboarding"
          className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-muted"
        >
          Kembali ke Onboarding
        </Link>
      </div>
    </main>
  );
}
