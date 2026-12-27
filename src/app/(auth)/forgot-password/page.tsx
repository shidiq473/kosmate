import type { Metadata } from "next";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";
import { mapAuthQueryError } from "@/features/auth/errors";

export const metadata: Metadata = {
  title: "Lupa Kata Sandi · KosMate",
  description: "Minta tautan pengaturan ulang kata sandi akun KosMate.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirst(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const reason = readFirst(params.reason);
  const queryErrorMessage = mapAuthQueryError(readFirst(params.error));

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          Atur ulang kata sandi
        </h1>
        <p className="text-xs leading-relaxed text-ink-secondary">
          Masukkan email akun Anda. Kami akan mengirimkan tautan aman untuk
          membuat kata sandi baru.
        </p>
      </div>

      {reason === "session_expired" ? (
        <AuthAlert variant="warning" title="Sesi pemulihan berakhir">
          Halaman pengaturan ulang kata sandi memerlukan tautan pemulihan yang
          masih aktif. Silakan kirim ulang permintaan di bawah ini.
        </AuthAlert>
      ) : null}

      {queryErrorMessage ? (
        <AuthAlert variant="danger">{queryErrorMessage}</AuthAlert>
      ) : null}

      <ForgotPasswordForm />
    </div>
  );
}
