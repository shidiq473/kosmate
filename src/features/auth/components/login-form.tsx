"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signInAction } from "../actions";
import { DEFAULT_AUTH_REDIRECT } from "../constants";
import { INITIAL_AUTH_ACTION_STATE } from "../errors";
import { AuthAlert } from "./auth-alert";

export interface LoginFormProps {
  next?: string;
}

export function LoginForm({ next = DEFAULT_AUTH_REDIRECT }: LoginFormProps) {
  const [state, formAction, pending] = useActionState(
    signInAction,
    INITIAL_AUTH_ACTION_STATE
  );

  const registerHref =
    next && next !== DEFAULT_AUTH_REDIRECT
      ? `/register?next=${encodeURIComponent(next)}`
      : "/register";

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={next} />

      {state.status === "error" && state.message ? (
        <AuthAlert variant={state.unconfirmedEmail ? "warning" : "danger"}>
          <p>{state.message}</p>
          {state.unconfirmedEmail ? (
            <Link
              href={`/verify-email?email=${encodeURIComponent(state.unconfirmedEmail)}`}
              className="mt-1 inline-block font-medium text-forest underline underline-offset-2 hover:text-forest-hover"
            >
              Kirim ulang email verifikasi
            </Link>
          ) : null}
        </AuthAlert>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="login-email">Email</Label>
        <Input
          id="login-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="nama@contoh.com"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.email)}
          aria-invalid={Boolean(state.fieldErrors?.email)}
          aria-describedby={
            state.fieldErrors?.email ? "login-email-error" : undefined
          }
        />
        {state.fieldErrors?.email ? (
          <p id="login-email-error" className="text-xs text-status-danger">
            {state.fieldErrors.email}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="login-password">Kata sandi</Label>
          <Link
            href="/forgot-password"
            className="text-xs font-medium text-forest hover:text-forest-hover hover:underline"
          >
            Lupa kata sandi?
          </Link>
        </div>
        <Input
          id="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          placeholder="Masukkan kata sandi"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.password)}
          aria-invalid={Boolean(state.fieldErrors?.password)}
          aria-describedby={
            state.fieldErrors?.password ? "login-password-error" : undefined
          }
        />
        {state.fieldErrors?.password ? (
          <p id="login-password-error" className="text-xs text-status-danger">
            {state.fieldErrors.password}
          </p>
        ) : null}
      </div>

      <Button type="submit" className="w-full" size="lg" disabled={pending}>
        {pending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Memproses...
          </>
        ) : (
          "Masuk"
        )}
      </Button>

      <p className="pt-1 text-center text-xs text-ink-secondary">
        Belum punya akun KosMate?{" "}
        <Link
          href={registerHref}
          className="font-semibold text-forest hover:text-forest-hover hover:underline"
        >
          Daftar sekarang
        </Link>
      </p>
    </form>
  );
}
