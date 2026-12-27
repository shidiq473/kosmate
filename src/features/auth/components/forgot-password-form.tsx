"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { forgotPasswordAction } from "../actions";
import { INITIAL_AUTH_ACTION_STATE } from "../errors";
import { AuthAlert } from "./auth-alert";

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState(
    forgotPasswordAction,
    INITIAL_AUTH_ACTION_STATE
  );

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state.status === "error" && state.message ? (
        <AuthAlert variant="danger">{state.message}</AuthAlert>
      ) : null}

      {state.status === "success" && state.message ? (
        <AuthAlert variant="success">{state.message}</AuthAlert>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="forgot-email">Email terdaftar</Label>
        <Input
          id="forgot-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="nama@contoh.com"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.email)}
          aria-invalid={Boolean(state.fieldErrors?.email)}
          aria-describedby={
            state.fieldErrors?.email ? "forgot-email-error" : undefined
          }
        />
        {state.fieldErrors?.email ? (
          <p id="forgot-email-error" className="text-xs text-status-danger">
            {state.fieldErrors.email}
          </p>
        ) : null}
      </div>

      <Button type="submit" className="w-full" size="lg" disabled={pending}>
        {pending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Mengirim tautan...
          </>
        ) : (
          "Kirim Tautan Pemulihan"
        )}
      </Button>

      <p className="pt-1 text-center text-xs text-ink-secondary">
        Ingat kata sandi Anda?{" "}
        <Link
          href="/login"
          className="font-semibold text-forest hover:text-forest-hover hover:underline"
        >
          Kembali masuk
        </Link>
      </p>
    </form>
  );
}
