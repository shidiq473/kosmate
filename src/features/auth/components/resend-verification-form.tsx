"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resendVerificationEmailAction } from "../actions";
import { INITIAL_AUTH_ACTION_STATE } from "../errors";
import { AuthAlert } from "./auth-alert";

export interface ResendVerificationFormProps {
  defaultEmail?: string;
}

export function ResendVerificationForm({
  defaultEmail = "",
}: ResendVerificationFormProps) {
  const [state, formAction, pending] = useActionState(
    resendVerificationEmailAction,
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
        <Label htmlFor="resend-email">Alamat email</Label>
        <Input
          id="resend-email"
          name="email"
          type="email"
          autoComplete="email"
          defaultValue={defaultEmail}
          placeholder="nama@contoh.com"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.email)}
          aria-invalid={Boolean(state.fieldErrors?.email)}
          aria-describedby={
            state.fieldErrors?.email ? "resend-email-error" : undefined
          }
        />
        {state.fieldErrors?.email ? (
          <p id="resend-email-error" className="text-xs text-status-danger">
            {state.fieldErrors.email}
          </p>
        ) : null}
      </div>

      <Button
        type="submit"
        variant="secondary"
        className="w-full"
        size="lg"
        disabled={pending}
      >
        {pending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Mengirim ulang...
          </>
        ) : (
          "Kirim Ulang Email Verifikasi"
        )}
      </Button>

      <p className="pt-1 text-center text-xs text-ink-secondary">
        Sudah memverifikasi email Anda?{" "}
        <Link
          href="/login"
          className="font-semibold text-forest hover:text-forest-hover hover:underline"
        >
          Kembali ke halaman masuk
        </Link>
      </p>
    </form>
  );
}
