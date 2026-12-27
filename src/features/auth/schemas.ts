import { z } from "zod";
import {
  EMAIL_MAX_LENGTH,
  FULL_NAME_MAX_LENGTH,
  FULL_NAME_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "./constants";

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Email wajib diisi.")
  .max(EMAIL_MAX_LENGTH, "Email terlalu panjang.")
  .pipe(z.email({ error: "Format email tidak valid." }));

const newPasswordField = z
  .string()
  .min(
    PASSWORD_MIN_LENGTH,
    `Kata sandi minimal ${PASSWORD_MIN_LENGTH} karakter.`
  )
  .max(
    PASSWORD_MAX_LENGTH,
    `Kata sandi maksimal ${PASSWORD_MAX_LENGTH} karakter.`
  )
  .regex(/[A-Za-z]/, "Kata sandi harus mengandung minimal satu huruf.")
  .regex(/[0-9]/, "Kata sandi harus mengandung minimal satu angka.");

export const loginSchema = z.object({
  email: emailField,
  password: z
    .string()
    .min(1, "Kata sandi wajib diisi.")
    .max(128, "Kata sandi terlalu panjang."),
  next: z.string().optional(),
});

export const registerSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(
        FULL_NAME_MIN_LENGTH,
        `Nama tampilan minimal ${FULL_NAME_MIN_LENGTH} karakter.`
      )
      .max(
        FULL_NAME_MAX_LENGTH,
        `Nama tampilan maksimal ${FULL_NAME_MAX_LENGTH} karakter.`
      ),
    email: emailField,
    password: newPasswordField,
    confirmPassword: z.string().min(1, "Konfirmasi kata sandi wajib diisi."),
    next: z.string().optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Konfirmasi kata sandi tidak cocok.",
  });

export const forgotPasswordSchema = z.object({
  email: emailField,
});

export const resetPasswordSchema = z
  .object({
    password: newPasswordField,
    confirmPassword: z.string().min(1, "Konfirmasi kata sandi wajib diisi."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Konfirmasi kata sandi tidak cocok.",
  });

export const resendVerificationSchema = z.object({
  email: emailField,
});

export function extractFieldErrors(
  issues: readonly z.core.$ZodIssue[]
): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path[0];
    if (typeof key === "string" && !(key in fieldErrors)) {
      fieldErrors[key] = issue.message;
    }
  }
  return fieldErrors;
}

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
