export const DEFAULT_AUTH_REDIRECT = "/onboarding";

export const PROTECTED_PATH_PREFIXES = [
  "/onboarding",
  "/account",
  "/join",
  "/h",
  "/dashboard",
] as const;

export const GUEST_ONLY_AUTH_PATHS = [
  "/login",
  "/register",
  "/forgot-password",
] as const;

export const RECOVERY_PROTECTED_PATH = "/reset-password";

export const AUTH_LOOP_PATHS = [
  "/login",
  "/register",
  "/forgot-password",
  "/auth/signout",
  "/auth/callback",
  "/auth/confirm",
] as const;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const FULL_NAME_MIN_LENGTH = 2;
export const FULL_NAME_MAX_LENGTH = 100;
export const EMAIL_MAX_LENGTH = 254;
