import type { Metadata } from "next";
import { MailCheck } from "lucide-react";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { ResendVerificationForm } from "@/features/auth/components/resend-verification-form";

export const metadata: Metadata = {
  title: "Verifikasi Email · KosMate",
  description: "Verifikasi alamat email untuk mengaktifkan akun KosMate Anda.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readFirst(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const email = (readFirst(params.email) ?? "").trim();
  const sent = readFirst(params.sent) === "1";

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-forest-subtle text-forest">
          <MailCheck className="h-5 w-5" strokeWidth={1.75} />
        </div>
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            Periksa email Anda
          </h1>
          <p className="text-xs leading-relaxed text-ink-secondary">
            Buka tautan verifikasi yang dikirim ke kotak masuk (atau folder
            spam) untuk mengaktifkan akun KosMate Anda.
          </p>
        </div>
      </div>

      {sent ? (
        <AuthAlert variant="info">
          {email ? (
            <>
              Jika <span className="font-semibold text-ink">{email}</span>{" "}
              terdaftar dan belum terverifikasi, kami telah mengirimkan tautan
              konfirmasi.
            </>
          ) : (
            "Jika email terdaftar dan belum terverifikasi, kami telah mengirimkan tautan konfirmasi."
          )}
        </AuthAlert>
      ) : null}

      <div className="border-t border-border pt-4">
        <p className="mb-3 text-xs font-medium text-ink">
          Belum menerima email?
        </p>
        <ResendVerificationForm defaultEmail={email} />
      </div>
    </div>
  );
}
