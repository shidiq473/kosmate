"use client";

import { useActionState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import { acceptInvitationAction } from "../invitation-actions";
import { INITIAL_ACCEPT_INVITATION_STATE } from "../invitation-errors";

export interface AcceptInvitationFormProps {
  mode: "token" | "code";
  value: string;
}

export function AcceptInvitationForm({
  mode,
  value,
}: AcceptInvitationFormProps) {
  const [state, formAction, pending] = useActionState(
    acceptInvitationAction,
    INITIAL_ACCEPT_INVITATION_STATE
  );

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="mode" value={mode} />
      <input type="hidden" name="value" value={value} />

      {state.status === "error" && state.message ? (
        <AuthAlert variant="danger">{state.message}</AuthAlert>
      ) : null}

      <Button type="submit" size="lg" disabled={pending} className="w-full sm:w-auto">
        {pending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Memproses keanggotaan...
          </>
        ) : (
          <>
            <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
            Terima &amp; Gabung Kelompok Kos
          </>
        )}
      </Button>
    </form>
  );
}
