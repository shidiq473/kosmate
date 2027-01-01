/**
 * Child-process worker for TRUE cross-instance household switching &
 * `profile_sensitive_details` fallback INSERT / 23505 recovery concurrency tests.
 * Runs in an independent Node.js OS process with its own memory & Supabase client.
 *
 * Expects JSON payload via process.argv[2]:
 * {
 *   email: string,
 *   password: string,
 *   targetHouseholdId: string,
 *   subpath?: string,
 *   simulateMissingRowInitialUpdate?: boolean,
 *   startAtEpochMs: number
 * }
 *
 * Prints a single-line JSON result to stdout:
 * { pid, elapsedMs, ok, reason, householdId, recovered23505, insertAttempted, insertErrorCode, error }
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  const content = readFileSync(envPath, "utf8");
  const result = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    result[line.slice(0, eqIdx).trim()] = line.slice(eqIdx + 1).trim();
  }
  return result;
}

async function waitUntil(targetEpochMs) {
  const remaining = targetEpochMs - Date.now();
  if (remaining > 0) {
    await new Promise((resolve) => setTimeout(resolve, remaining));
  }
}

function isUserPkConflict(error) {
  if (!error || error.code !== "23505") {
    return false;
  }
  const combined = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return (
    combined.includes("profile_sensitive_details_pkey") ||
    combined.includes("(user_id)")
  );
}

async function main() {
  const rawArg = process.argv[2];
  if (!rawArg) {
    process.stdout.write(
      JSON.stringify({
        pid: process.pid,
        ok: false,
        reason: "bad_arg",
        householdId: null,
        recovered23505: false,
        insertAttempted: false,
        insertErrorCode: null,
        error: { code: "BAD_ARG", message: "Missing JSON argument" },
      }) + "\n"
    );
    process.exit(1);
  }

  const input = JSON.parse(rawArg);
  const env = loadEnvLocal();
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

  let skippedInitialPatch = false;
  const customFetch = async (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const urlStr = typeof url === "string" ? url : url.toString();
    if (
      input.simulateMissingRowInitialUpdate &&
      !skippedInitialPatch &&
      method === "PATCH" &&
      urlStr.includes("/rest/v1/profile_sensitive_details")
    ) {
      skippedInitialPatch = true;
      return new Response("[]", {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return fetch(url, init);
  };

  const client = createClient(supabaseUrl, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: customFetch,
    },
  });

  const { data: authData, error: authErr } =
    await client.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    });

  if (authErr || !authData.user) {
    process.stdout.write(
      JSON.stringify({
        pid: process.pid,
        ok: false,
        reason: "auth_error",
        householdId: null,
        recovered23505: false,
        insertAttempted: false,
        insertErrorCode: null,
        error: {
          code: authErr?.code ?? "AUTH_ERROR",
          message: authErr?.message ?? "No user returned",
        },
      }) + "\n"
    );
    process.exit(1);
  }

  const userId = authData.user.id;
  await waitUntil(input.startAtEpochMs);

  const startedAt = Date.now();
  const [membershipResult, householdResult] = await Promise.all([
    client
      .from("household_members")
      .select("household_id, role, status")
      .eq("household_id", input.targetHouseholdId)
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle(),
    client
      .from("households")
      .select("id")
      .eq("id", input.targetHouseholdId)
      .maybeSingle(),
  ]);

  if (membershipResult.error || householdResult.error) {
    const firstErr = membershipResult.error ?? householdResult.error;
    process.stdout.write(
      JSON.stringify({
        pid: process.pid,
        elapsedMs: Date.now() - startedAt,
        ok: false,
        reason: firstErr?.code === "42501" ? "access_denied" : "database_error",
        householdId: null,
        recovered23505: false,
        insertAttempted: false,
        insertErrorCode: null,
        error: firstErr
          ? { code: firstErr.code ?? null, message: firstErr.message }
          : null,
      }) + "\n"
    );
    return;
  }

  if (
    !membershipResult.data ||
    !householdResult.data ||
    membershipResult.data.status !== "active"
  ) {
    process.stdout.write(
      JSON.stringify({
        pid: process.pid,
        elapsedMs: Date.now() - startedAt,
        ok: false,
        reason: "access_denied",
        householdId: null,
        recovered23505: false,
        insertAttempted: false,
        insertErrorCode: null,
        error: null,
      }) + "\n"
    );
    return;
  }

  const { data: updatedRows, error: updateError } = await client
    .from("profile_sensitive_details")
    .update({ active_household_id: input.targetHouseholdId })
    .eq("user_id", userId)
    .select("user_id");

  let prefError = updateError;
  let insertAttempted = false;
  let insertErrorCode = null;
  let recovered23505 = false;

  if (!prefError && (!updatedRows || updatedRows.length === 0)) {
    insertAttempted = true;
    const { error: insertError } = await client
      .from("profile_sensitive_details")
      .insert({
        user_id: userId,
        active_household_id: input.targetHouseholdId,
      });

    insertErrorCode = insertError?.code ?? null;

    if (insertError && isUserPkConflict(insertError)) {
      const { data: recoveredRows, error: recoveryError } = await client
        .from("profile_sensitive_details")
        .update({ active_household_id: input.targetHouseholdId })
        .eq("user_id", userId)
        .select("user_id");

      if (recoveryError) {
        prefError = recoveryError;
      } else if (!recoveredRows || recoveredRows.length === 0) {
        prefError = insertError;
      } else {
        recovered23505 = true;
        prefError = null;
      }
    } else {
      prefError = insertError;
    }
  }

  const elapsedMs = Date.now() - startedAt;
  if (prefError) {
    const message = prefError.message ?? "";
    const reason =
      message.includes("FORBIDDEN_ACTIVE_HOUSEHOLD") || prefError.code === "42501"
        ? "access_denied"
        : "database_error";
    process.stdout.write(
      JSON.stringify({
        pid: process.pid,
        elapsedMs,
        ok: false,
        reason,
        householdId: null,
        recovered23505,
        insertAttempted,
        insertErrorCode,
        error: { code: prefError.code ?? null, message },
      }) + "\n"
    );
    return;
  }

  process.stdout.write(
    JSON.stringify({
      pid: process.pid,
      elapsedMs,
      ok: true,
      reason: null,
      householdId: input.targetHouseholdId,
      recovered23505,
      insertAttempted,
      insertErrorCode,
      error: null,
    }) + "\n"
  );
}

main().catch((err) => {
  process.stdout.write(
    JSON.stringify({
      pid: process.pid,
      ok: false,
      reason: "exception",
      householdId: null,
      recovered23505: false,
      insertAttempted: false,
      insertErrorCode: null,
      error: { code: "EXCEPTION", message: err?.message ?? String(err) },
    }) + "\n"
  );
  process.exit(1);
});
