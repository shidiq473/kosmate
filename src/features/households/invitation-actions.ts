"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  buildHouseholdMembersPath,
  buildHouseholdPath,
  JOIN_ROUTE_PATH,
} from "./constants";
import type {
  AcceptInvitationActionState,
  CreateInvitationActionState,
  RevokeInvitationActionState,
} from "./invitation-errors";
import {
  acceptInvitationFormSchema,
  createInvitationSchema,
  revokeInvitationSchema,
} from "./invitation-schemas";
import {
  executeAcceptInvitationForUser,
  executeCreateInvitationForAdmin,
  executeRevokeInvitationForAdmin,
} from "./invitation-service";
import { extractHouseholdFieldErrors } from "./schemas";

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/**
 * Server Action pembuatan undangan baru oleh Admin aktif household.
 * Plaintext token & kode dikembalikan SEKALI di dalam state response.
 */
export async function createHouseholdInvitationAction(
  _prevState: CreateInvitationActionState,
  formData: FormData
): Promise<CreateInvitationActionState> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(`/login?next=${encodeURIComponent("/onboarding")}&reason=session_expired`);
  }

  const parsed = createInvitationSchema.safeParse({
    householdId: readString(formData, "householdId"),
    role: readString(formData, "role") || "member",
    invitedEmail: readString(formData, "invitedEmail"),
    expiresInHours: readString(formData, "expiresInHours") || "168",
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Mohon periksa kembali rincian undangan Anda.",
      fieldErrors: extractHouseholdFieldErrors(parsed.error.issues),
    };
  }

  const result = await executeCreateInvitationForAdmin(supabase, parsed.data);

  if (!result.ok) {
    return {
      status: "error",
      householdId: parsed.data.householdId,
      message: result.message,
    };
  }

  revalidatePath(buildHouseholdMembersPath(parsed.data.householdId));
  return {
    status: "success",
    householdId: parsed.data.householdId,
    message:
      "Undangan berhasil dibuat. Salin kode atau tautan sekarang — informasi ini hanya ditampilkan satu kali.",
    revealedInvitation: result.revealed,
  };
}

/**
 * Server Action pencabutan undangan aktif oleh Admin household.
 */
export async function revokeHouseholdInvitationAction(
  _prevState: RevokeInvitationActionState,
  formData: FormData
): Promise<RevokeInvitationActionState> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(`/login?next=${encodeURIComponent("/onboarding")}&reason=session_expired`);
  }

  const parsed = revokeInvitationSchema.safeParse({
    householdId: readString(formData, "householdId"),
    invitationId: readString(formData, "invitationId"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Permintaan pencabutan undangan tidak valid.",
    };
  }

  const result = await executeRevokeInvitationForAdmin(supabase, parsed.data);

  if (!result.ok) {
    return {
      status: "error",
      householdId: parsed.data.householdId,
      invitationId: parsed.data.invitationId,
      message: result.message,
    };
  }

  revalidatePath(buildHouseholdMembersPath(parsed.data.householdId));
  return {
    status: "success",
    householdId: parsed.data.householdId,
    invitationId: parsed.data.invitationId,
    message: "Undangan berhasil dicabut.",
  };
}

/**
 * Server Action penerimaan undangan oleh pengguna terautentikasi.
 * Mengabaikan seluruh parameter user_id / household_id / role dari browser.
 */
export async function acceptInvitationAction(
  _prevState: AcceptInvitationActionState,
  formData: FormData
): Promise<AcceptInvitationActionState> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(
      `/login?next=${encodeURIComponent(JOIN_ROUTE_PATH)}&reason=session_expired`
    );
  }

  const parsed = acceptInvitationFormSchema.safeParse({
    mode: readString(formData, "mode"),
    value: readString(formData, "value"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Format kode atau tautan undangan tidak valid.",
    };
  }

  const result = await executeAcceptInvitationForUser(supabase, parsed.data);

  if (!result.ok) {
    return {
      status: "error",
      message: result.message,
    };
  }

  const destination = buildHouseholdPath(result.householdId);
  revalidatePath(JOIN_ROUTE_PATH);
  revalidatePath("/onboarding");
  revalidatePath("/dashboard");
  revalidatePath("/h", "layout");
  revalidatePath(destination, "layout");
  revalidatePath(buildHouseholdMembersPath(result.householdId));
  redirect(`${destination}?joined=1`);
}
