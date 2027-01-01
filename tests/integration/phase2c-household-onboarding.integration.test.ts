/**
 * Integration test Phase 2C (Remediated) — Live Supabase Household Onboarding,
 * Database-Level Idempotency, Payload Fingerprint Conflict, 2-Process Cross-Instance
 * Concurrency, 60s Duplicate Suppression, Atomicity & RLS Isolation.
 *
 * Menggunakan `anonClient` dan akun uji `sec-admin-kos1@kosmate.test` (Ani) +
 * `sec-admin-kos2@kosmate.test` (Eka) dari `supabase/seed.sql`.
 * Catatan cleanup: `public.audit_logs` bersifat immutable dan TIDAK disentuh/dihapus.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetHouseholdIdempotencyStateForTests } from "@/features/households/idempotency";
import { executeCreateHouseholdForUser } from "@/features/households/service";
import { rpcCreateHouseholdWithAdmin } from "@/lib/supabase/rpc";
import type { Database } from "@/types/database.types";

interface WorkerResult {
  pid: number;
  elapsedMs?: number;
  ok: boolean;
  householdId: string | null;
  replayed: boolean;
  error: { code: string | null; message: string } | null;
}

const WORKER_SCRIPT = path.resolve(
  process.cwd(),
  "tests/integration/helpers/create-household-worker.mjs"
);

function loadEnvLocal(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), ".env.local");
  const content = readFileSync(envPath, "utf8");
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    result[line.slice(0, eqIdx).trim()] = line.slice(eqIdx + 1).trim();
  }
  return result;
}

function makeClient(url: string, anonKey: string): SupabaseClient<Database> {
  return createClient<Database>(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

async function signInTestUser(
  url: string,
  anonKey: string,
  email: string
): Promise<{ client: SupabaseClient<Database>; userId: string }> {
  const client = makeClient(url, anonKey);
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password: "KosMateTest!2026",
  });
  if (error || !data.user) {
    throw new Error(`Failed signing in ${email}: ${error?.message ?? "no user"}`);
  }
  return { client, userId: data.user.id };
}

function spawnHouseholdWorker(payload: {
  email: string;
  password: string;
  name: string;
  description?: string | null;
  address?: string | null;
  timezone: string;
  idempotencyKey?: string | null;
  startAtEpochMs: number;
}): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [WORKER_SCRIPT, JSON.stringify(payload)],
      {
        cwd: process.cwd(),
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop();
      if (!line) {
        reject(new Error(`Worker exited ${code} without JSON stdout. stderr=${stderr}`));
        return;
      }
      try {
        resolve(JSON.parse(line) as WorkerResult);
      } catch (err) {
        reject(new Error(`Invalid JSON from worker: ${line}. err=${String(err)}`));
      }
    });
  });
}

function assertErrorContains(
  err: { message?: string; code?: string } | null | undefined,
  expected: string
) {
  expect(err, `Expected error containing "${expected}"`).toBeTruthy();
  const combined = `${err?.code ?? ""} ${err?.message ?? ""}`;
  expect(combined).toContain(expected);
}

describe("Phase 2C — Live Household Onboarding, DB Idempotency & Cross-Instance Concurrency", () => {
  let anonClient: SupabaseClient<Database>;
  let ani: SupabaseClient<Database>;
  let eka: SupabaseClient<Database>;
  let aniId = "";
  let ekaId = "";
  let originalAniActiveHouseholdId: string | null = null;
  let originalEkaActiveHouseholdId: string | null = null;
  let createdHouseholdId = "";

  beforeAll(async () => {
    resetHouseholdIdempotencyStateForTests();
    const env = loadEnvLocal();
    const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    expect(supabaseUrl).toMatch(/^https:\/\//);
    expect(anonKey.length).toBeGreaterThan(10);

    anonClient = makeClient(supabaseUrl, anonKey);
    const [a, e] = await Promise.all([
      signInTestUser(supabaseUrl, anonKey, "sec-admin-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-admin-kos2@kosmate.test"),
    ]);
    ani = a.client;
    aniId = a.userId;
    eka = e.client;
    ekaId = e.userId;

    const [{ data: aniPsd }, { data: ekaPsd }] = await Promise.all([
      ani
        .from("profile_sensitive_details")
        .select("active_household_id")
        .eq("user_id", aniId)
        .maybeSingle(),
      eka
        .from("profile_sensitive_details")
        .select("active_household_id")
        .eq("user_id", ekaId)
        .maybeSingle(),
    ]);
    originalAniActiveHouseholdId = aniPsd?.active_household_id ?? null;
    originalEkaActiveHouseholdId = ekaPsd?.active_household_id ?? null;
  });

  afterAll(async () => {
    resetHouseholdIdempotencyStateForTests();
    if (ani && aniId) {
      await ani
        .from("profile_sensitive_details")
        .update({ active_household_id: originalAniActiveHouseholdId })
        .eq("user_id", aniId);
    }
    if (eka && ekaId) {
      await eka
        .from("profile_sensitive_details")
        .update({ active_household_id: originalEkaActiveHouseholdId })
        .eq("user_id", ekaId);
    }
  });

  it("1. menolak pembuatan household oleh pengguna belum login (anon)", async () => {
    const rpcRes = await rpcCreateHouseholdWithAdmin(anonClient, {
      name: "Kos Anon Illegal",
      timezone: "Asia/Jakarta",
      idempotencyKey: randomUUID(),
    });
    assertErrorContains(rpcRes.error, "42501");

    const { error: directInsErr } = await anonClient.from("households").insert({
      name: "Kos Anon Direct",
      timezone: "Asia/Jakarta",
      created_by: aniId,
    });
    assertErrorContains(directInsErr, "42501");
  });

  it("2. idempotency key sama + payload sama (termasuk retry pasca-commit tanpa cache) mengembalikan household_id sama", async () => {
    const uniqueName = `Kos Idem ${Date.now()}-${randomUUID().slice(0, 6)}`;
    const idempotencyKey = randomUUID();

    // First call creates household
    const r1 = await executeCreateHouseholdForUser(ani, aniId, {
      name: uniqueName,
      timezone: "Asia/Makassar",
      address: "Jl. Sam Ratulangi No. 12",
      description: "Kos bersama mahasiswa Phase 2C",
      idempotencyKey,
    });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.replayed).toBe(false);
    createdHouseholdId = r1.householdId;

    // Simulate post-commit timeout + cold server instance (wipe local cache!)
    resetHouseholdIdempotencyStateForTests();

    const r2 = await executeCreateHouseholdForUser(ani, aniId, {
      name: `  ${uniqueName.replace(" ", "   ")}  `,
      timezone: "Asia/Makassar",
      address: "Jl. Sam Ratulangi No. 12",
      description: "Kos bersama mahasiswa Phase 2C",
      idempotencyKey,
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.householdId).toBe(createdHouseholdId);
    expect(r2.replayed).toBe(true);

    // Direct PostgREST RPC replay also returns same household_id & replayed=true
    const r3 = await rpcCreateHouseholdWithAdmin(ani, {
      name: uniqueName,
      timezone: "Asia/Makassar",
      address: "Jl. Sam Ratulangi No. 12",
      description: "Kos bersama mahasiswa Phase 2C",
      idempotencyKey,
    });
    expect(r3.error).toBeNull();
    expect(r3.data).toEqual({
      householdId: createdHouseholdId,
      replayed: true,
    });

    // Verify exactly 1 household, 1 admin member, 1 audit log
    const { data: hhRows } = await ani
      .from("households")
      .select("id, name, description, address, timezone, created_by")
      .eq("id", createdHouseholdId);
    expect(hhRows).toHaveLength(1);
    expect(hhRows![0]).toMatchObject({
      id: createdHouseholdId,
      name: uniqueName,
      timezone: "Asia/Makassar",
      address: "Jl. Sam Ratulangi No. 12",
      description: "Kos bersama mahasiswa Phase 2C",
      created_by: aniId,
    });

    const { data: memberRows } = await ani
      .from("household_members")
      .select("role, status, left_at")
      .eq("household_id", createdHouseholdId);
    expect(memberRows).toHaveLength(1);
    expect(memberRows![0]).toMatchObject({
      role: "admin",
      status: "active",
      left_at: null,
    });

    const { data: auditRows } = await ani
      .from("audit_logs")
      .select("action, actor_id, entity_type, entity_id")
      .eq("household_id", createdHouseholdId)
      .eq("action", "household.created");
    expect(auditRows).toHaveLength(1);
  });

  it("3. key sama dengan payload berbeda (name/timezone/address/description) ditolak IDEMPOTENCY_KEY_CONFLICT", async () => {
    const baseName = `Kos Conflict ${Date.now()}-${randomUUID().slice(0, 6)}`;
    const key = randomUUID();

    const ok = await rpcCreateHouseholdWithAdmin(ani, {
      name: baseName,
      timezone: "Asia/Jakarta",
      address: "Jl. Awal",
      description: "Desc awal",
      idempotencyKey: key,
    });
    expect(ok.error).toBeNull();

    // Direct RPC mismatch checks (bypassing service cache completely)
    assertErrorContains(
      (
        await rpcCreateHouseholdWithAdmin(ani, {
          name: `${baseName} Beda`,
          timezone: "Asia/Jakarta",
          address: "Jl. Awal",
          description: "Desc awal",
          idempotencyKey: key,
        })
      ).error,
      "IDEMPOTENCY_KEY_CONFLICT"
    );

    assertErrorContains(
      (
        await rpcCreateHouseholdWithAdmin(ani, {
          name: baseName,
          timezone: "Asia/Jayapura",
          address: "Jl. Awal",
          description: "Desc awal",
          idempotencyKey: key,
        })
      ).error,
      "IDEMPOTENCY_KEY_CONFLICT"
    );

    assertErrorContains(
      (
        await rpcCreateHouseholdWithAdmin(ani, {
          name: baseName,
          timezone: "Asia/Jakarta",
          address: "Jl. Berbeda",
          description: "Desc awal",
          idempotencyKey: key,
        })
      ).error,
      "IDEMPOTENCY_KEY_CONFLICT"
    );

    assertErrorContains(
      (
        await rpcCreateHouseholdWithAdmin(ani, {
          name: baseName,
          timezone: "Asia/Jakarta",
          address: "Jl. Awal",
          description: "Desc berbeda",
          idempotencyKey: key,
        })
      ).error,
      "IDEMPOTENCY_KEY_CONFLICT"
    );
  });

  it("4. dua request paralel lintas-proses (2 OS Node.js process berbeda) dengan key sama menghasilkan tepat 1 household", async () => {
    const name = `Kos 2ProcSameKey ${Date.now()}-${randomUUID().slice(0, 6)}`;
    const sharedKey = randomUUID();
    const startAtEpochMs = Date.now() + 2500;

    const [w1, w2] = await Promise.all([
      spawnHouseholdWorker({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
        name,
        timezone: "Asia/Jakarta",
        address: "Jl. Konkurensi 1",
        description: "Test 2 proses OS key sama",
        idempotencyKey: sharedKey,
        startAtEpochMs,
      }),
      spawnHouseholdWorker({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
        name,
        timezone: "Asia/Jakarta",
        address: "Jl. Konkurensi 1",
        description: "Test 2 proses OS key sama",
        idempotencyKey: sharedKey,
        startAtEpochMs,
      }),
    ]);

    expect(w1.pid).not.toBe(w2.pid);
    expect(w1.ok, JSON.stringify(w1)).toBe(true);
    expect(w2.ok, JSON.stringify(w2)).toBe(true);
    expect(w1.householdId).toBe(w2.householdId);
    expect([w1.replayed, w2.replayed].sort()).toEqual([false, true]);

    const { data: rows } = await ani
      .from("households")
      .select("id")
      .eq("created_by", aniId)
      .eq("name", name);
    expect(rows).toHaveLength(1);
  }, 30_000);

  it("5. dua request paralel lintas-proses dengan key BERBEDA & payload duplikat mengikuti duplicate suppression 60 detik; payload berbeda tetap berhasil", async () => {
    const name = `Kos 2ProcDedup ${Date.now()}-${randomUUID().slice(0, 6)}`;
    const startAtEpochMs = Date.now() + 2500;

    const [w1, w2] = await Promise.all([
      spawnHouseholdWorker({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
        name,
        timezone: "Asia/Jakarta",
        address: "Jl. Dedup 60",
        description: "Uji suppression",
        idempotencyKey: randomUUID(),
        startAtEpochMs,
      }),
      spawnHouseholdWorker({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
        name: `  ${name.toUpperCase()}  `,
        timezone: "Asia/Jakarta",
        address: "jl. dedup 60",
        description: "uji suppression",
        idempotencyKey: randomUUID(),
        startAtEpochMs,
      }),
    ]);

    expect(w1.pid).not.toBe(w2.pid);
    const successes = [w1, w2].filter((w) => w.ok);
    const failures = [w1, w2].filter((w) => !w.ok);
    expect(successes).toHaveLength(1);
    expect(successes[0]!.replayed).toBe(false);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.error?.message).toContain("DUPLICATE_HOUSEHOLD_REQUEST");

    // Direct RPC without idempotency key also blocked by 60s duplicate suppression
    assertErrorContains(
      (
        await rpcCreateHouseholdWithAdmin(ani, {
          name,
          timezone: "Asia/Jakarta",
          address: "Jl. Dedup 60",
          description: "Uji suppression",
        })
      ).error,
      "DUPLICATE_HOUSEHOLD_REQUEST"
    );

    // Intentionally different payload (different address/timezone) succeeds immediately
    const distinct = await rpcCreateHouseholdWithAdmin(ani, {
      name,
      timezone: "Asia/Makassar",
      address: "Jl. Dedup Cabang Makassar",
      description: "Cabang berbeda",
      idempotencyKey: randomUUID(),
    });
    expect(distinct.error).toBeNull();
    expect(distinct.data?.replayed).toBe(false);
    expect(distinct.data?.householdId).not.toBe(successes[0]!.householdId);

    const { data: rows } = await ani
      .from("households")
      .select("id")
      .eq("created_by", aniId)
      .ilike("name", name);
    expect(rows).toHaveLength(2);
  }, 30_000);

  it("6. dua user berbeda (Ani & Eka) dapat memakai idempotencyKey UUID identik tanpa saling mengunci atau mencampur hasil", async () => {
    const sharedUuid = randomUUID();
    const sharedName = `Kos MultiUser ${Date.now()}-${randomUUID().slice(0, 6)}`;

    const [aniRes, ekaRes] = await Promise.all([
      rpcCreateHouseholdWithAdmin(ani, {
        name: sharedName,
        timezone: "Asia/Jakarta",
        idempotencyKey: sharedUuid,
      }),
      rpcCreateHouseholdWithAdmin(eka, {
        name: sharedName,
        timezone: "Asia/Jakarta",
        idempotencyKey: sharedUuid,
      }),
    ]);

    expect(aniRes.error).toBeNull();
    expect(ekaRes.error).toBeNull();
    expect(aniRes.data?.replayed).toBe(false);
    expect(ekaRes.data?.replayed).toBe(false);
    expect(aniRes.data?.householdId).not.toBe(ekaRes.data?.householdId);
  });

  it("7. kegagalan transaksi (CHECK constraint) tidak meninggalkan household maupun idempotency record parsial", async () => {
    const atomicKey = randomUUID();
    const atomicName = `Kos Atomic ${Date.now()}-${randomUUID().slice(0, 6)}`;

    // Fails CHECK constraint address <= 300
    assertErrorContains(
      (
        await rpcCreateHouseholdWithAdmin(ani, {
          name: atomicName,
          timezone: "Asia/Jakarta",
          address: "X".repeat(305),
          idempotencyKey: atomicKey,
        })
      ).error,
      "23514"
    );

    // Ensure no partial household created
    const { data: partial } = await ani
      .from("households")
      .select("id")
      .eq("created_by", aniId)
      .eq("name", atomicName);
    expect(partial).toEqual([]);

    // Reusing the SAME key with valid payload must succeed as brand-new (replayed: false)
    const retryValid = await rpcCreateHouseholdWithAdmin(ani, {
      name: atomicName,
      timezone: "Asia/Jakarta",
      address: "Jl. Valid Setelah Rollback",
      idempotencyKey: atomicKey,
    });
    expect(retryValid.error).toBeNull();
    expect(retryValid.data?.replayed).toBe(false);
  });

  it("8. memblokir manipulasi kepemilikan/role langsung, input tidak valid di DB, serta isolasi RLS lintas household", async () => {
    expect(createdHouseholdId).toBeTruthy();

    assertErrorContains(
      (
        await ani.from("households").insert({
          name: "Forged Direct Household",
          timezone: "Asia/Jakarta",
          created_by: ekaId,
        })
      ).error,
      "42501"
    );

    assertErrorContains(
      (
        await eka.from("household_members").insert({
          household_id: createdHouseholdId,
          user_id: ekaId,
          role: "admin",
          status: "active",
        })
      ).error,
      "42501"
    );

    assertErrorContains(
      (
        await ani
          .from("households")
          .update({ created_by: ekaId })
          .eq("id", createdHouseholdId)
      ).error,
      "IMMUTABLE_HOUSEHOLD_IDENTITY"
    );

    assertErrorContains(
      (
        await rpcCreateHouseholdWithAdmin(ani, {
          name: "A",
          timezone: "Asia/Jakarta",
        })
      ).error,
      "INVALID_HOUSEHOLD_NAME"
    );

    assertErrorContains(
      (
        await rpcCreateHouseholdWithAdmin(ani, {
          name: "Kos Bad TZ",
          timezone: "Mars/Olympus",
        })
      ).error,
      "INVALID_TIMEZONE"
    );

    assertErrorContains(
      (
        await rpcCreateHouseholdWithAdmin(ani, {
          name: "Kos Bad Desc",
          timezone: "Asia/Jakarta",
          description: "D".repeat(505),
        })
      ).error,
      "23514"
    );

    // Cross-household RLS isolation: Eka sees 0 rows in Ani's household
    const { data: ekaHh } = await eka
      .from("households")
      .select("id")
      .eq("id", createdHouseholdId);
    expect(ekaHh).toEqual([]);

    const { data: ekaMem } = await eka
      .from("household_members")
      .select("user_id")
      .eq("household_id", createdHouseholdId);
    expect(ekaMem).toEqual([]);

    const { data: ekaAudit } = await eka
      .from("audit_logs")
      .select("id")
      .eq("household_id", createdHouseholdId);
    expect(ekaAudit).toEqual([]);
  });
});
