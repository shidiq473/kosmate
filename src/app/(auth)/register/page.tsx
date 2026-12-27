import type { Metadata } from "next";
import { DEFAULT_AUTH_REDIRECT } from "@/features/auth/constants";
import { RegisterForm } from "@/features/auth/components/register-form";
import { sanitizeNextPath } from "@/features/auth/redirect";

export const metadata: Metadata = {
  title: "Daftar Akun · KosMate",
  description: "Buat akun KosMate baru untuk mengelola kehidupan bersama di kos.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirst(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const safeNext = sanitizeNextPath(
    readFirst(params.next),
    DEFAULT_AUTH_REDIRECT
  );

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          Buat akun KosMate
        </h1>
        <p className="text-xs leading-relaxed text-ink-secondary">
          Satu akun dapat bergabung ke satu atau beberapa kelompok kos sekaligus.
        </p>
      </div>

      <RegisterForm next={safeNext} />
    </div>
  );
}
