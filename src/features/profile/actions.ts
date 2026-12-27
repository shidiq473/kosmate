"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { PROFILE_ROUTE_PATH } from "./constants";
import { mapProfileDbError, type ProfileActionState } from "./errors";
import {
  extractProfileFieldErrors,
  updateProfileIdentitySchema,
  updateProfilePrivacySchema,
} from "./schemas";

const SESSION_EXPIRED_REDIRECT = `/login?next=${encodeURIComponent(PROFILE_ROUTE_PATH)}&reason=session_expired`;

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/**
 * Memperbarui nama tampilan pada `public.profiles` khusus milik user terverifikasi.
 * Mengabaikan seluruh parameter identitas/sistem (`id`, `user_id`, `created_at`, dll.)
 * yang mungkin disisipkan dari browser.
 */
export async function updateProfileIdentityAction(
  _prevState: ProfileActionState,
  formData: FormData
): Promise<ProfileActionState> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(SESSION_EXPIRED_REDIRECT);
  }

  const parsed = updateProfileIdentitySchema.safeParse({
    fullName: readString(formData, "fullName"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Mohon periksa kembali nama tampilan Anda.",
      fieldErrors: extractProfileFieldErrors(parsed.error.issues),
    };
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({ full_name: parsed.data.fullName })
    .eq("id", user.id)
    .select("id, full_name, updated_at")
    .maybeSingle();

  if (error || !data) {
    return {
      status: "error",
      message: mapProfileDbError(error, "identity"),
    };
  }

  revalidatePath(PROFILE_ROUTE_PATH);
  revalidatePath("/onboarding");

  return {
    status: "success",
    message: "Nama tampilan berhasil diperbarui.",
    updatedAt: data.updated_at,
  };
}

/**
 * Memperbarui kontak, info pembayaran, dan kebijakan visibilitas pada
 * `public.profile_sensitive_details` khusus milik user terverifikasi.
 *
 * Menggunakan UPDATE dengan fallback INSERT (bukan upsert) agar hak
 * UPDATE (user_id) tetap dicabut pada role authenticated.
 */
export async function updateProfilePrivacyAction(
  _prevState: ProfileActionState,
  formData: FormData
): Promise<ProfileActionState> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(SESSION_EXPIRED_REDIRECT);
  }

  const parsed = updateProfilePrivacySchema.safeParse({
    phone: readString(formData, "phone"),
    paymentInfo: readString(formData, "paymentInfo"),
    phoneVisibility: readString(formData, "phoneVisibility"),
    paymentInfoVisibility: readString(formData, "paymentInfoVisibility"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Mohon periksa kembali informasi kontak dan pengaturan privasi.",
      fieldErrors: extractProfileFieldErrors(parsed.error.issues),
    };
  }

  const updatePayload = {
    phone: parsed.data.phone,
    payment_info: parsed.data.paymentInfo,
    phone_visibility: parsed.data.phoneVisibility,
    payment_info_visibility: parsed.data.paymentInfoVisibility,
  };

  const { data: updatedRow, error: updateError } = await supabase
    .from("profile_sensitive_details")
    .update(updatePayload)
    .eq("user_id", user.id)
    .select("user_id, updated_at")
    .maybeSingle();

  if (updateError) {
    return {
      status: "error",
      message: mapProfileDbError(updateError, "privacy"),
    };
  }

  if (updatedRow) {
    revalidatePath(PROFILE_ROUTE_PATH);
    return {
      status: "success",
      message: "Pengaturan kontak dan privasi berhasil disimpan.",
      updatedAt: updatedRow.updated_at,
    };
  }

  const { data: insertedRow, error: insertError } = await supabase
    .from("profile_sensitive_details")
    .insert({
      user_id: user.id,
      ...updatePayload,
    })
    .select("user_id, updated_at")
    .single();

  if (insertError || !insertedRow) {
    return {
      status: "error",
      message: mapProfileDbError(insertError, "privacy"),
    };
  }

  revalidatePath(PROFILE_ROUTE_PATH);

  return {
    status: "success",
    message: "Pengaturan kontak dan privasi berhasil disimpan.",
    updatedAt: insertedRow.updated_at,
  };
}
