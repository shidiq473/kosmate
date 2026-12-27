"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAppEnv } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DEFAULT_AUTH_REDIRECT } from "./constants";
import {
  isRateLimitAuthError,
  mapSupabaseAuthError,
  type AuthActionState,
} from "./errors";
import { sanitizeNextPath } from "./redirect";
import {
  extractFieldErrors,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
} from "./schemas";

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function buildAuthCallbackUrl(nextPath: string): string {
  const appUrl = getAppEnv().NEXT_PUBLIC_APP_URL;
  const url = new URL("/auth/callback", appUrl);
  url.searchParams.set("next", sanitizeNextPath(nextPath, DEFAULT_AUTH_REDIRECT));
  return url.toString();
}

export async function signInAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const parsed = loginSchema.safeParse({
    email: readString(formData, "email"),
    password: readString(formData, "password"),
    next: readString(formData, "next") || undefined,
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Mohon periksa kembali email dan kata sandi Anda.",
      fieldErrors: extractFieldErrors(parsed.error.issues),
    };
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    const mapped = mapSupabaseAuthError(error, "login");
    return {
      status: "error",
      message: mapped.message,
      unconfirmedEmail: mapped.isEmailNotConfirmed
        ? parsed.data.email
        : undefined,
    };
  }

  const destination = sanitizeNextPath(parsed.data.next, DEFAULT_AUTH_REDIRECT);
  revalidatePath("/", "layout");
  redirect(destination);
}

export async function signUpAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const parsed = registerSchema.safeParse({
    fullName: readString(formData, "fullName"),
    email: readString(formData, "email"),
    password: readString(formData, "password"),
    confirmPassword: readString(formData, "confirmPassword"),
    next: readString(formData, "next") || undefined,
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Mohon lengkapi seluruh kolom pendaftaran dengan benar.",
      fieldErrors: extractFieldErrors(parsed.error.issues),
    };
  }

  const safeNext = sanitizeNextPath(parsed.data.next, DEFAULT_AUTH_REDIRECT);
  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      // Hanya digunakan sebagai seed nama tampilan awal oleh trigger DB,
      // TIDAK PERNAH digunakan untuk keputusan otorisasi.
      data: {
        full_name: parsed.data.fullName,
      },
      emailRedirectTo: buildAuthCallbackUrl(safeNext),
    },
  });

  if (error) {
    const mapped = mapSupabaseAuthError(error, "register");
    return {
      status: "error",
      message: mapped.message,
    };
  }

  if (data.session) {
    revalidatePath("/", "layout");
    redirect(safeNext);
  }

  redirect(
    `/verify-email?email=${encodeURIComponent(parsed.data.email)}&sent=1`
  );
}

export async function signOutAction(): Promise<void> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    await supabase.auth.signOut();
  }

  revalidatePath("/", "layout");
  redirect("/login?signedOut=1");
}

export async function resendVerificationEmailAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const parsed = resendVerificationSchema.safeParse({
    email: readString(formData, "email"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Mohon masukkan alamat email yang valid.",
      fieldErrors: extractFieldErrors(parsed.error.issues),
    };
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: parsed.data.email,
    options: {
      emailRedirectTo: buildAuthCallbackUrl(DEFAULT_AUTH_REDIRECT),
    },
  });

  if (error && isRateLimitAuthError(error)) {
    return {
      status: "error",
      message: mapSupabaseAuthError(error, "verify").message,
    };
  }

  // Respons netral anti-enumerasi akun
  return {
    status: "success",
    message:
      "Jika email terdaftar dan belum terverifikasi, tautan verifikasi baru telah dikirimkan.",
  };
}

export async function forgotPasswordAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const parsed = forgotPasswordSchema.safeParse({
    email: readString(formData, "email"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Mohon masukkan alamat email yang valid.",
      fieldErrors: extractFieldErrors(parsed.error.issues),
    };
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.resetPasswordForEmail(
    parsed.data.email,
    {
      redirectTo: buildAuthCallbackUrl("/reset-password"),
    }
  );

  if (error && isRateLimitAuthError(error)) {
    return {
      status: "error",
      message: mapSupabaseAuthError(error, "reset").message,
    };
  }

  // Respons netral anti-enumerasi akun
  return {
    status: "success",
    message:
      "Jika email terdaftar di KosMate, tautan pengaturan ulang kata sandi telah dikirimkan.",
  };
}

export async function updatePasswordAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const parsed = resetPasswordSchema.safeParse({
    password: readString(formData, "password"),
    confirmPassword: readString(formData, "confirmPassword"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Mohon periksa kembali kata sandi baru Anda.",
      fieldErrors: extractFieldErrors(parsed.error.issues),
    };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      status: "error",
      message:
        "Sesi pemulihan kata sandi telah berakhir. Silakan minta tautan pengaturan ulang baru.",
    };
  }

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (error) {
    return {
      status: "error",
      message: mapSupabaseAuthError(error, "update_password").message,
    };
  }

  revalidatePath("/", "layout");
  redirect(`${DEFAULT_AUTH_REDIRECT}?passwordUpdated=1`);
}
