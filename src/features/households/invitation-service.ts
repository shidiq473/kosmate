/**
 * Server-only invitation service helpers (BUKAN Server Action endpoint).
 * Memisahkan logika crypto/hashing & pemanggilan RPC dari lapisan `"use server"`.
 */
import type { HouseholdRole } from "@/domain";
import { getAppEnv } from "@/lib/env";
import {
  rpcAcceptHouseholdInvitation,
  rpcCreateHouseholdInvitation,
  rpcRevokeHouseholdInvitation,
  type KosMateSupabaseClient,
} from "@/lib/supabase/rpc";
import {
  generateInvitationSecrets,
  hashInvitationCode,
  hashInvitationToken,
} from "./invitation-crypto";
import {
  mapInvitationDbError,
  type RevealedInvitationPayload,
} from "./invitation-errors";
import type {
  AcceptInvitationFormInput,
  CreateInvitationInput,
  RevokeInvitationInput,
} from "./invitation-schemas";

export type ExecuteCreateInvitationResult =
  | { ok: true; revealed: RevealedInvitationPayload }
  | { ok: false; message: string };

export type ExecuteRevokeInvitationResult =
  | { ok: true; invitationId: string; revokedAt: string }
  | { ok: false; message: string };

export type ExecuteAcceptInvitationResult =
  | { ok: true; householdId: string; role: HouseholdRole }
  | { ok: false; message: string };

export async function executeCreateInvitationForAdmin(
  supabase: KosMateSupabaseClient,
  input: CreateInvitationInput,
  appUrl: string = getAppEnv().NEXT_PUBLIC_APP_URL
): Promise<ExecuteCreateInvitationResult> {
  const secrets = generateInvitationSecrets(appUrl);

  const { data, error } = await rpcCreateHouseholdInvitation(supabase, {
    householdId: input.householdId,
    codeHash: secrets.codeHash,
    codeHint: secrets.codeHint,
    tokenHash: secrets.tokenHash,
    role: input.role,
    invitedEmail: input.invitedEmail,
    expiresInHours: input.expiresInHours,
  });

  if (error || !data) {
    return {
      ok: false,
      message: mapInvitationDbError(error, "create"),
    };
  }

  return {
    ok: true,
    revealed: {
      householdId: input.householdId,
      invitationId: data.invitationId,
      codeHint: secrets.codeHint,
      rawCode: secrets.rawCode,
      inviteLink: secrets.inviteLink,
      role: input.role,
      invitedEmail: input.invitedEmail,
      expiresAt: data.expiresAt,
    },
  };
}

export async function executeRevokeInvitationForAdmin(
  supabase: KosMateSupabaseClient,
  input: RevokeInvitationInput
): Promise<ExecuteRevokeInvitationResult> {
  const { data, error } = await rpcRevokeHouseholdInvitation(
    supabase,
    input.householdId,
    input.invitationId
  );

  if (error || !data) {
    return {
      ok: false,
      message: mapInvitationDbError(error, "revoke"),
    };
  }

  return {
    ok: true,
    invitationId: data.invitationId,
    revokedAt: data.revokedAt,
  };
}

export async function executeAcceptInvitationForUser(
  supabase: KosMateSupabaseClient,
  input: AcceptInvitationFormInput
): Promise<ExecuteAcceptInvitationResult> {
  const hashPayload =
    input.mode === "token"
      ? { tokenHash: hashInvitationToken(input.value) }
      : { codeHash: hashInvitationCode(input.value) };

  const { data, error } = await rpcAcceptHouseholdInvitation(
    supabase,
    hashPayload
  );

  if (error || !data) {
    return {
      ok: false,
      message: mapInvitationDbError(error, "accept"),
    };
  }

  return {
    ok: true,
    householdId: data.householdId,
    role: data.role,
  };
}
