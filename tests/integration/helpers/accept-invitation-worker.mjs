/**
 * Child-process worker for TRUE 2-process cross-instance invitation acceptance concurrency tests.
 * Runs in an independent Node.js OS process with its own Supabase client & JWT session.
 *
 * Expects JSON payload via process.argv[2]:
 * {
 *   email: string,
 *   password: string,
 *   tokenHash?: string | null,
 *   codeHash?: string | null,
 *   startAtEpochMs: number
 * }
 *
 * Prints a single-line JSON result to stdout:
 * { pid, elapsedMs, ok, householdId, role, error }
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

async function main() {
  const rawArg = process.argv[2];
  if (!rawArg) {
    process.stdout.write(
      JSON.stringify({
        pid: process.pid,
        ok: false,
        householdId: null,
        role: null,
        error: { code: "BAD_ARG", message: "Missing JSON argument" },
      }) + "\n"
    );
    process.exit(1);
  }

  const input = JSON.parse(rawArg);
  const env = loadEnvLocal();
  const client = createClient(
    env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    }
  );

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
        householdId: null,
        role: null,
        error: {
          code: authErr?.code ?? "AUTH_ERROR",
          message: authErr?.message ?? "No user returned",
        },
      }) + "\n"
    );
    process.exit(1);
  }

  await waitUntil(input.startAtEpochMs);

  const startedAt = Date.now();
  const { data, error } = await client.rpc("accept_household_invitation", {
    p_token_hash: input.tokenHash ?? undefined,
    p_code_hash: input.codeHash ?? undefined,
  });
  const elapsedMs = Date.now() - startedAt;

  if (error || !data || !data[0]?.household_id) {
    process.stdout.write(
      JSON.stringify({
        pid: process.pid,
        elapsedMs,
        ok: false,
        householdId: null,
        role: null,
        error: error
          ? { code: error.code ?? null, message: error.message }
          : { code: "EMPTY", message: "EMPTY_RPC_RESPONSE" },
      }) + "\n"
    );
    return;
  }

  process.stdout.write(
    JSON.stringify({
      pid: process.pid,
      elapsedMs,
      ok: true,
      householdId: data[0].household_id,
      role: data[0].role,
      error: null,
    }) + "\n"
  );
}

main().catch((err) => {
  process.stdout.write(
    JSON.stringify({
      pid: process.pid,
      ok: false,
      householdId: null,
      role: null,
      error: { code: "EXCEPTION", message: err?.message ?? String(err) },
    }) + "\n"
  );
  process.exit(1);
});
