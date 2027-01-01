import { redirect } from "next/navigation";
import type { HouseholdRole, InvitationStatus } from "@/domain";
import {
  rpcGetHouseholdMemberDirectory,
  rpcPreviewHouseholdInvitation,
  type InvitationPreviewStatus,
  type MemberDirectoryRow,
} from "@/lib/supabase/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { JOIN_ROUTE_PATH } from "./constants";
import { HouseholdLoadError, mapHouseholdDbError } from "./errors";
import {
  hashInvitationCode,
  hashInvitationToken,
} from "./invitation-crypto";
import {
  deriveEffectiveInvitationStatus,
  mapInvitationDbError,
} from "./invitation-errors";
import {
  invitationCodeSchema,
  invitationTokenSchema,
} from "./invitation-schemas";
import {
  getVerifiedHouseholdContext,
  type VerifiedHouseholdContext,
} from "./queries";

export interface HouseholdInvitationListItem {
  id: string;
  codeHint: string;
  invitedEmail: string | null;
  role: HouseholdRole;
  status: InvitationStatus;
  effectiveStatus: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
}

export interface HouseholdMembersAndInvitationsPageData {
  context: VerifiedHouseholdContext;
  members: MemberDirectoryRow[];
  invitations: HouseholdInvitationListItem[];
}

export interface JoinInvitationPreviewData {
  mode: "token" | "code";
  submittedValue: string;
  previewStatus: InvitationPreviewStatus | "invalid_format";
  householdId: string | null;
  householdName: string | null;
  householdTimezone: string | null;
  assignedRole: HouseholdRole | null;
  inviterName: string | null;
  expiresAt: string | null;
  emailRestricted: boolean;
}

export interface JoinInvitationPageData {
  userId: string;
  userEmail: string;
  preview: JoinInvitationPreviewData | null;
  errorMessage: string | null;
}

/**
 * Mengambil direktori anggota (dimasking oleh RPC `get_household_member_directory`)
 * serta daftar undangan household (HANYA untuk `admin`; tidak pernah memilih `token_hash`/`code_hash`).
 */
export async function getHouseholdMembersAndInvitationsPageData(
  rawHouseholdId: string
): Promise<HouseholdMembersAndInvitationsPageData> {
  const context = await getVerifiedHouseholdContext(rawHouseholdId);
  const supabase = await createServerSupabaseClient();

  const directoryResult = await rpcGetHouseholdMemberDirectory(
    supabase,
    context.household.id
  );

  if (directoryResult.error || !directoryResult.data) {
    throw new HouseholdLoadError(
      mapHouseholdDbError(directoryResult.error, "load")
    );
  }

  let invitations: HouseholdInvitationListItem[] = [];

  if (context.membership.role === "admin") {
    const { data: invRows, error: invError } = await supabase
      .from("household_invitations")
      .select(
        "id, code_hint, invited_email, role, status, expires_at, created_at, accepted_at, revoked_at"
      )
      .eq("household_id", context.household.id)
      .order("created_at", { ascending: false })
      .limit(50);

    if (invError) {
      throw new HouseholdLoadError(mapInvitationDbError(invError, "preview"));
    }

    const nowMs = Date.now();
    invitations = (invRows ?? []).map((row) => ({
      id: row.id,
      codeHint: row.code_hint,
      invitedEmail: row.invited_email,
      role: row.role,
      status: row.status,
      effectiveStatus: deriveEffectiveInvitationStatus(
        row.status,
        row.expires_at,
        nowMs
      ),
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      acceptedAt: row.accepted_at,
      revokedAt: row.revoked_at,
    }));
  }

  return {
    context,
    members: directoryResult.data,
    invitations,
  };
}

function buildJoinSessionExpiredRedirect(input: {
  rawToken?: string;
  rawCode?: string;
}): string {
  const params = new URLSearchParams();
  if (input.rawToken) params.set("token", input.rawToken);
  else if (input.rawCode) params.set("code", input.rawCode);
  const queryString = params.toString();
  const nextPath = queryString
    ? `${JOIN_ROUTE_PATH}?${queryString}`
    : JOIN_ROUTE_PATH;
  return `/login?next=${encodeURIComponent(nextPath)}&reason=session_expired`;
}

/**
 * Mengambil pratinjau aman undangan pada halaman `/join` setelah memverifikasi `getUser()`.
 * Token/kode mentah selalu di-hash SHA-256 di server sebelum memanggil RPC `preview_household_invitation`.
 */
export async function getJoinInvitationPageData(input: {
  rawToken?: string;
  rawCode?: string;
}): Promise<JoinInvitationPageData> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(buildJoinSessionExpiredRedirect(input));
  }

  const trimmedToken = input.rawToken?.trim() ?? "";
  const trimmedCode = input.rawCode?.trim() ?? "";

  if (!trimmedToken && !trimmedCode) {
    return {
      userId: user.id,
      userEmail: user.email ?? "",
      preview: null,
      errorMessage: null,
    };
  }

  const mode: "token" | "code" = trimmedToken ? "token" : "code";

  if (mode === "token") {
    const parsedToken = invitationTokenSchema.safeParse(trimmedToken);
    if (!parsedToken.success) {
      return {
        userId: user.id,
        userEmail: user.email ?? "",
        preview: {
          mode: "token",
          submittedValue: "",
          previewStatus: "invalid_format",
          householdId: null,
          householdName: null,
          householdTimezone: null,
          assignedRole: null,
          inviterName: null,
          expiresAt: null,
          emailRestricted: false,
        },
        errorMessage: null,
      };
    }

    const { data, error } = await rpcPreviewHouseholdInvitation(supabase, {
      tokenHash: hashInvitationToken(parsedToken.data),
    });

    if (error || !data) {
      return {
        userId: user.id,
        userEmail: user.email ?? "",
        preview: null,
        errorMessage: mapInvitationDbError(error, "preview"),
      };
    }

    return {
      userId: user.id,
      userEmail: user.email ?? "",
      preview: {
        mode: "token",
        submittedValue: parsedToken.data,
        ...data,
      },
      errorMessage: null,
    };
  }

  const parsedCode = invitationCodeSchema.safeParse(trimmedCode);
  if (!parsedCode.success) {
    return {
      userId: user.id,
      userEmail: user.email ?? "",
      preview: {
        mode: "code",
        submittedValue: "",
        previewStatus: "invalid_format",
        householdId: null,
        householdName: null,
        householdTimezone: null,
        assignedRole: null,
        inviterName: null,
        expiresAt: null,
        emailRestricted: false,
      },
      errorMessage: null,
    };
  }

  const { data, error } = await rpcPreviewHouseholdInvitation(supabase, {
    codeHash: hashInvitationCode(parsedCode.data),
  });

  if (error || !data) {
    return {
      userId: user.id,
      userEmail: user.email ?? "",
      preview: null,
      errorMessage: mapInvitationDbError(error, "preview"),
    };
  }

  return {
    userId: user.id,
    userEmail: user.email ?? "",
    preview: {
      mode: "code",
      submittedValue: parsedCode.data,
      ...data,
    },
    errorMessage: null,
  };
}
