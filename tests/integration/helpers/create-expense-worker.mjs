/**
 * Child-process worker for TRUE cross-instance `create_expense_with_shares`
 * concurrency tests (`EXP-IDEM-05` & `EXP-IDEM-06`) using a two-phase IPC
 * READY -> RELEASE readiness barrier.
 *
 * Uses ONLY `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
 * NEVER reads or uses `SUPABASE_SERVICE_ROLE_KEY`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const RELEASE_TIMEOUT_MS = 15_000;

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

function sendIpc(message) {
  if (typeof process.send === "function" && process.connected) {
    process.send(message);
  }
}

function emitFinalAndExit(payload, exitCode) {
  sendIpc(payload);
  process.stdout.write(JSON.stringify(payload) + "\n");
  if (typeof process.disconnect === "function" && process.connected) {
    process.disconnect();
  }
  process.exit(exitCode);
}

function waitForRelease() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`RELEASE_TIMEOUT_AFTER_${RELEASE_TIMEOUT_MS}MS`));
    }, RELEASE_TIMEOUT_MS);

    const onMessage = (msg) => {
      if (msg && typeof msg === "object" && msg.type === "RELEASE") {
        clearTimeout(timer);
        process.off("message", onMessage);
        resolve(msg);
      }
    };

    process.on("message", onMessage);
  });
}

async function main() {
  if (typeof process.send !== "function") {
    throw new Error("IPC_CHANNEL_REQUIRED");
  }

  const rawArg = process.argv[2];
  if (!rawArg) {
    throw new Error("MISSING_JSON_ARGUMENT");
  }

  const input = JSON.parse(rawArg);
  const env = loadEnvLocal();
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

  if (!supabaseUrl || !anonKey) {
    throw new Error("MISSING_PUBLIC_SUPABASE_ENV");
  }

  const client = createClient(supabaseUrl, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });

  const { data: authData, error: authErr } =
    await client.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    });

  if (authErr || !authData.user) {
    emitFinalAndExit(
      {
        type: "RESULT",
        pid: process.pid,
        readyAtEpochMs: null,
        readyAtIso: null,
        requestStartedAtEpochMs: null,
        requestStartedAtIso: null,
        requestEndedAtEpochMs: null,
        requestEndedAtIso: null,
        elapsedMs: null,
        ok: false,
        expenseId: null,
        version: null,
        replayed: false,
        error: {
          code: authErr?.code ?? "AUTH_ERROR",
          message: authErr?.message ?? "No user returned",
        },
      },
      1
    );
    return;
  }

  const readyAtEpochMs = Date.now();
  const readyAtIso = new Date(readyAtEpochMs).toISOString();
  sendIpc({
    type: "READY",
    pid: process.pid,
    readyAtEpochMs,
    readyAtIso,
  });

  await waitForRelease();

  const requestStartedAtEpochMs = Date.now();
  const requestStartedAtIso = new Date(requestStartedAtEpochMs).toISOString();

  const { data, error } = await client.rpc(
    "create_expense_with_shares",
    input.rpcArgs
  );

  const requestEndedAtEpochMs = Date.now();
  const requestEndedAtIso = new Date(requestEndedAtEpochMs).toISOString();
  const elapsedMs = requestEndedAtEpochMs - requestStartedAtEpochMs;

  if (error || !data || !data[0]?.expense_id) {
    emitFinalAndExit(
      {
        type: "RESULT",
        pid: process.pid,
        readyAtEpochMs,
        readyAtIso,
        requestStartedAtEpochMs,
        requestStartedAtIso,
        requestEndedAtEpochMs,
        requestEndedAtIso,
        elapsedMs,
        ok: false,
        expenseId: null,
        version: null,
        replayed: false,
        error: error
          ? { code: error.code ?? null, message: error.message }
          : { code: "EMPTY", message: "EMPTY_RPC_RESPONSE" },
      },
      0
    );
    return;
  }

  emitFinalAndExit(
    {
      type: "RESULT",
      pid: process.pid,
      readyAtEpochMs,
      readyAtIso,
      requestStartedAtEpochMs,
      requestStartedAtIso,
      requestEndedAtEpochMs,
      requestEndedAtIso,
      elapsedMs,
      ok: true,
      expenseId: data[0].expense_id,
      version: data[0].version,
      replayed: Boolean(data[0].replayed),
      error: null,
    },
    0
  );
}

main().catch((err) => {
  emitFinalAndExit(
    {
      type: "RESULT",
      pid: process.pid,
      readyAtEpochMs: null,
      readyAtIso: null,
      requestStartedAtEpochMs: null,
      requestStartedAtIso: null,
      requestEndedAtEpochMs: null,
      requestEndedAtIso: null,
      elapsedMs: null,
      ok: false,
      expenseId: null,
      version: null,
      replayed: false,
      error: { code: "EXCEPTION", message: err?.message ?? String(err) },
    },
    1
  );
});
