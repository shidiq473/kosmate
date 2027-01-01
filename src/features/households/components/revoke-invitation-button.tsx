"use client";

import { useActionState } from "react";
import { Loader2, Ban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { revokeHouseholdInvitationAction } from "../invitation-actions";
import {
  INITIAL_REVOKE_INVITATION_STATE,
  resolveScopedRevokeInvitationState,
} from "../invitation-errors";

export interface RevokeInvitationButtonProps {
  householdId: string;
  invitationId: string;
}

export function RevokeInvitationButton({
  householdId,
  invitationId,
}: RevokeInvitationButtonProps) {
  const [state, formAction, pending] = useActionState(
    revokeHouseholdInvitationAction,
    INITIAL_REVOKE_INVITATION_STATE
  );
  const scopedState = resolveScopedRevokeInvitationState(
    state,
    householdId,
    invitationId
  );

  return (
    <form action={formAction} className="flex flex-col items-end gap-1">
      <input type="hidden" name="householdId" value={householdId} />
      <input type="hidden" name="invitationId" value={invitationId} />

      <Button
        type="submit"
        variant="outline"
        size="sm"
        disabled={pending || scopedState.status === "success"}
        className="text-status-danger hover:bg-red-50 hover:text-status-danger"
      >
        {pending ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Mencabut...
          </>
        ) : scopedState.status === "success" ? (
          "Dicabut"
        ) : (
          <>
            <Ban className="h-3.5 w-3.5" strokeWidth={1.75} />
            Cabut
          </>
        )}
      </Button>

      {scopedState.status === "error" && scopedState.message ? (
        <p className="max-w-[200px] text-right text-[11px] text-status-danger">
          {scopedState.message}
        </p>
      ) : null}
    </form>
  );
}
