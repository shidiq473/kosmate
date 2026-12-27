import type { Metadata } from "next";
import { DEFAULT_AUTH_REDIRECT } from "@/features/auth/constants";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { LoginForm } from "@/features/auth/components/login-form";
import { mapAuthQueryError } from "@/features/auth/errors";
import { sanitizeNextPath } from "@/features/auth/redirect";

export const metadata: Metadata = {
  title: "Masuk · KosMate",
  description: "Masuk ke akun KosMate Anda.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirst(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const safeNext = sanitizeNextPath(
    readFirst(params.next),
    DEFAULT_AUTH_REDIRECT
  );
  const reason = readFirst(params.reason);
  const signedOut = readFirst(params.signedOut);
  const verified = readFirst(params.verified);
  const queryErrorMessage = mapAuthQueryError(readFirst(params.error));

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          Masuk ke KosMate
        </h1>
        <p className="text-xs leading-relaxed text-ink-secondary">
          Gunakan email dan kata sandi akun Anda untuk mengakses ruang kos.
        </p>
      </div>

      {reason === "session_expired" ? (
        <AuthAlert variant="warning" title="Sesi berakhir">
          Sesi Anda telah berakhir atau tidak lagi valid. Silakan masuk kembali
          untuk melanjutkan.
        </AuthAlert>
      ) : null}

      {signedOut === "1" ? (
        <AuthAlert variant="info">
          Anda telah keluar dari akun KosMate dengan aman.
        </AuthAlert>
      ) : null}

      {verified === "1" ? (
        <AuthAlert variant="success">
          Email berhasil diverifikasi. Silakan masuk jika sesi belum terbuka
          otomatis.
        </AuthAlert>
      ) : null}

      {queryErrorMessage ? (
        <AuthAlert variant="danger">{queryErrorMessage}</AuthAlert>
      ) : null}

      <LoginForm next={safeNext} />
    </div>
  );
}
