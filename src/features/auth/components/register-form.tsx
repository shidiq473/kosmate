"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signUpAction } from "../actions";
import { DEFAULT_AUTH_REDIRECT } from "../constants";
import { INITIAL_AUTH_ACTION_STATE } from "../errors";
import { AuthAlert } from "./auth-alert";

export interface RegisterFormProps {
  next?: string;
}

export function RegisterForm({
  next = DEFAULT_AUTH_REDIRECT,
}: RegisterFormProps) {
  const [state, formAction, pending] = useActionState(
    signUpAction,
    INITIAL_AUTH_ACTION_STATE
  );

  const loginHref =
    next && next !== DEFAULT_AUTH_REDIRECT
      ? `/login?next=${encodeURIComponent(next)}`
      : "/login";

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={next} />

      {state.status === "error" && state.message ? (
        <AuthAlert variant="danger">{state.message}</AuthAlert>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="register-full-name">Nama tampilan</Label>
        <Input
          id="register-full-name"
          name="fullName"
          type="text"
          autoComplete="name"
          placeholder="Contoh: Anisa Putri"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.fullName)}
          aria-invalid={Boolean(state.fieldErrors?.fullName)}
          aria-describedby={
            state.fieldErrors?.fullName ? "register-full-name-error" : undefined
          }
        />
        {state.fieldErrors?.fullName ? (
          <p
            id="register-full-name-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.fullName}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="register-email">Email</Label>
        <Input
          id="register-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="nama@contoh.com"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.email)}
          aria-invalid={Boolean(state.fieldErrors?.email)}
          aria-describedby={
            state.fieldErrors?.email ? "register-email-error" : undefined
          }
        />
        {state.fieldErrors?.email ? (
          <p id="register-email-error" className="text-xs text-status-danger">
            {state.fieldErrors.email}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="register-password">Kata sandi</Label>
        <Input
          id="register-password"
          name="password"
          type="password"
          autoComplete="new-password"
          placeholder="Minimal 8 karakter (huruf dan angka)"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.password)}
          aria-invalid={Boolean(state.fieldErrors?.password)}
          aria-describedby={
            state.fieldErrors?.password ? "register-password-error" : undefined
          }
        />
        {state.fieldErrors?.password ? (
          <p
            id="register-password-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.password}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="register-confirm-password">Konfirmasi kata sandi</Label>
        <Input
          id="register-confirm-password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          placeholder="Ulangi kata sandi"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.confirmPassword)}
          aria-invalid={Boolean(state.fieldErrors?.confirmPassword)}
          aria-describedby={
            state.fieldErrors?.confirmPassword
              ? "register-confirm-password-error"
              : undefined
          }
        />
        {state.fieldErrors?.confirmPassword ? (
          <p
            id="register-confirm-password-error"
            className="text-xs text-status-danger"
          >
            {state.fieldErrors.confirmPassword}
          </p>
        ) : null}
      </div>

      <Button type="submit" className="w-full" size="lg" disabled={pending}>
        {pending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Membuat akun...
          </>
        ) : (
          "Daftar Akun"
        )}
      </Button>

      <p className="pt-1 text-center text-xs text-ink-secondary">
        Sudah memiliki akun?{" "}
        <Link
          href={loginHref}
          className="font-semibold text-forest hover:text-forest-hover hover:underline"
        >
          Masuk di sini
        </Link>
      </p>
    </form>
  );
}
