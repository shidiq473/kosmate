"use client";

import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updatePasswordAction } from "../actions";
import { INITIAL_AUTH_ACTION_STATE } from "../errors";
import { AuthAlert } from "./auth-alert";

export interface ResetPasswordFormProps {
  email?: string;
}

export function ResetPasswordForm({ email }: ResetPasswordFormProps) {
  const [state, formAction, pending] = useActionState(
    updatePasswordAction,
    INITIAL_AUTH_ACTION_STATE
  );

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {email ? (
        <p className="rounded-lg border border-border bg-muted/60 px-3 py-2 text-xs text-ink-secondary">
          Mengatur ulang kata sandi untuk{" "}
          <span className="font-medium text-ink">{email}</span>
        </p>
      ) : null}

      {state.status === "error" && state.message ? (
        <AuthAlert variant="danger">{state.message}</AuthAlert>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="reset-password">Kata sandi baru</Label>
        <Input
          id="reset-password"
          name="password"
          type="password"
          autoComplete="new-password"
          placeholder="Minimal 8 karakter (huruf dan angka)"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.password)}
          aria-invalid={Boolean(state.fieldErrors?.password)}
          aria-describedby={
            state.fieldErrors?.password ? "reset-password-error" : undefined
          }
        />
        {state.fieldErrors?.password ? (
          <p id="reset-password-error" className="text-xs text-status-danger">
            {state.fieldErrors.password}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="reset-confirm-password">
          Konfirmasi kata sandi baru
        </Label>
        <Input
          id="reset-confirm-password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          placeholder="Ulangi kata sandi baru"
          required
          disabled={pending}
          hasError={Boolean(state.fieldErrors?.confirmPassword)}
          aria-invalid={Boolean(state.fieldErrors?.confirmPassword)}
          aria-describedby={
            state.fieldErrors?.confirmPassword
              ? "reset-confirm-password-error"
              : undefined
          }
        />
        {state.fieldErrors?.confirmPassword ? (
          <p
            id="reset-confirm-password-error"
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
            Menyimpan kata sandi...
          </>
        ) : (
          "Simpan Kata Sandi Baru"
        )}
      </Button>
    </form>
  );
}
