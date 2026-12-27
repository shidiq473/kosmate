import type { Metadata } from "next";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";
import { requireAuthenticatedUser } from "@/features/auth/queries";

export const metadata: Metadata = {
  title: "Kata Sandi Baru · KosMate",
  description: "Buat kata sandi baru untuk akun KosMate Anda.",
};

export default async function ResetPasswordPage() {
  // Defense-in-depth server verification via getUser()
  const user = await requireAuthenticatedUser("/reset-password", {
    unauthenticatedRedirectTo: "/forgot-password?reason=session_expired",
  });

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          Buat kata sandi baru
        </h1>
        <p className="text-xs leading-relaxed text-ink-secondary">
          Pilih kata sandi baru yang kuat (minimal 8 karakter dengan kombinasi
          huruf dan angka).
        </p>
      </div>

      <ResetPasswordForm email={user.email} />
    </div>
  );
}
