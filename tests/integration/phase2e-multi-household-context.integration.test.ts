/**
 * Integration test Phase 2E — Live Supabase Multi-Household Discovery,
 * Active Preference Healing, Ex-Member Exclusion, Switching, and Multi-Tab Isolation.
 *
 * Menggunakan `anonClient` dan akun uji dari `supabase/seed.sql`.
 * Catatan cleanup: `public.audit_logs` bersifat immutable dan TIDAK disentuh/dihapus.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateInvitationSecrets } from "@/features/households/invitation-crypto";
import { listUserActiveHouseholds } from "@/features/households/queries";
import { executeSwitchHouseholdForUser } from "@/features/households/service";
import {
  rpcAcceptHouseholdInvitation,
  rpcCreateHouseholdInvitation,
  rpcCreateHouseholdWithAdmin,
  rpcGetHouseholdMemberDirectory,
} from "@/lib/supabase/rpc";
import type { Database } from "@/types/database.types";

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

function makeClient(
  url: string,
  anonKey: string,
  customFetch?: typeof fetch
): SupabaseClient<Database> {
  return createClient<Database>(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    ...(customFetch ? { global: { fetch: customFetch } } : {}),
  });
}

function makeFirstPatchEmptyFetch(): typeof fetch {
  let skipped = false;
  return async (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const urlStr = typeof url === "string" ? url : url.toString();
    if (
      !skipped &&
      method === "PATCH" &&
      urlStr.includes("/rest/v1/profile_sensitive_details")
    ) {
      skipped = true;
      return new Response("[]", {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return fetch(url, init);
  };
}

function makeInsertErrorFetch(code: string, message: string): typeof fetch {
  let skipped = false;
  return async (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const urlStr = typeof url === "string" ? url : url.toString();
    if (urlStr.includes("/rest/v1/profile_sensitive_details")) {
      if (!skipped && method === "PATCH") {
        skipped = true;
        return new Response("[]", {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }
      if (method === "POST") {
        return new Response(
          JSON.stringify({ code, message, details: null, hint: null }),
          {
            status: 500,
            headers: { "content-type": "application/json; charset=utf-8" },
          }
        );
      }
    }
    return fetch(url, init);
  };
}

interface SwitchWorkerResult {
  pid: number;
  elapsedMs?: number;
  ok: boolean;
  reason: string | null;
  householdId: string | null;
  recovered23505: boolean;
  insertAttempted: boolean;
  insertErrorCode: string | null;
  error: { code: string | null; message: string } | null;
}

function spawnSwitchWorker(payload: {
  email: string;
  password: string;
  targetHouseholdId: string;
  subpath?: string;
  simulateMissingRowInitialUpdate?: boolean;
  startAtEpochMs: number;
}): Promise<SwitchWorkerResult> {
  const workerPath = path.resolve(
    process.cwd(),
    "tests/integration/helpers/switch-household-worker.mjs"
  );
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workerPath, JSON.stringify(payload)], {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
    });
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
        reject(new Error(`Switch worker exited ${code} without output. stderr=${stderr}`));
        return;
      }
      try {
        resolve(JSON.parse(line) as SwitchWorkerResult);
      } catch (err) {
        reject(new Error(`Invalid JSON from switch worker: ${line} (${String(err)})`));
      }
    });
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

function assertErrorContains(
  err: { message?: string; code?: string } | null | undefined,
  expected: string
) {
  expect(err, `Expected error containing "${expected}"`).toBeTruthy();
  const combined = `${err?.code ?? ""} ${err?.message ?? ""}`;
  expect(combined).toContain(expected);
}

describe("Phase 2E — Live Multi-Household URL Context, Switching & Isolation", () => {
  let supabaseUrl = "";
  let anonKey = "";
  let aniTab1: SupabaseClient<Database>;
  let aniTab2: SupabaseClient<Database>;
  let dodi: SupabaseClient<Database>;
  let eka: SupabaseClient<Database>;

  let aniId = "";
  let dodiId = "";
  let ekaId = "";

  const savedActive = new Map<string, string | null>();
  let kosAlphaId = "";
  let kosBetaId = "";
  let kosGammaId = "";
  const kosAlphaName = `Kos Alpha 2E ${Date.now()}-${randomUUID().slice(0, 6)}`;
  const kosBetaName = `Kos Beta 2E ${Date.now()}-${randomUUID().slice(0, 6)}`;
  const kosGammaName = `Kos Gamma 2E ${Date.now()}-${randomUUID().slice(0, 6)}`;

  beforeAll(async () => {
    const env = loadEnvLocal();
    supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

    const [a1, a2, d, e] = await Promise.all([
      signInTestUser(supabaseUrl, anonKey, "sec-admin-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-admin-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-exmember-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-admin-kos2@kosmate.test"),
    ]);

    aniTab1 = a1.client;
    aniTab2 = a2.client;
    aniId = a1.userId;
    dodi = d.client;
    dodiId = d.userId;
    eka = e.client;
    ekaId = e.userId;

    for (const acc of [
      { client: aniTab1, id: aniId },
      { client: dodi, id: dodiId },
      { client: eka, id: ekaId },
    ]) {
      const { data } = await acc.client
        .from("profile_sensitive_details")
        .select("active_household_id")
        .eq("user_id", acc.id)
        .maybeSingle();
      savedActive.set(acc.id, data?.active_household_id ?? null);
    }

    // Kos Alpha: Ani = admin
    const hhAlpha = await rpcCreateHouseholdWithAdmin(aniTab1, {
      name: kosAlphaName,
      timezone: "Asia/Jakarta",
      address: "Jl. Alpha Unik 2E",
      idempotencyKey: randomUUID(),
    });
    expect(hhAlpha.error).toBeNull();
    kosAlphaId = hhAlpha.data!.householdId;

    // Kos Beta: Eka = admin, Ani = member
    const hhBeta = await rpcCreateHouseholdWithAdmin(eka, {
      name: kosBetaName,
      timezone: "Asia/Makassar",
      address: "Jl. Beta Unik 2E",
      idempotencyKey: randomUUID(),
    });
    expect(hhBeta.error).toBeNull();
    kosBetaId = hhBeta.data!.householdId;

    const aniBetaSecrets = generateInvitationSecrets("http://localhost:3000");
    expect(
      (
        await rpcCreateHouseholdInvitation(eka, {
          householdId: kosBetaId,
          codeHash: aniBetaSecrets.codeHash,
          codeHint: aniBetaSecrets.codeHint,
          tokenHash: aniBetaSecrets.tokenHash,
          role: "member",
          expiresInHours: 24,
        })
      ).error
    ).toBeNull();
    expect(
      (
        await rpcAcceptHouseholdInvitation(aniTab2, {
          tokenHash: aniBetaSecrets.tokenHash,
        })
      ).error
    ).toBeNull();

    // Kos Gamma: Eka = admin (foreign to Ani & Dodi)
    const hhGamma = await rpcCreateHouseholdWithAdmin(eka, {
      name: kosGammaName,
      timezone: "Asia/Jayapura",
      address: "Jl. Gamma Rahasia 2E",
      idempotencyKey: randomUUID(),
    });
    expect(hhGamma.error).toBeNull();
    kosGammaId = hhGamma.data!.householdId;
  });

  afterAll(async () => {
    for (const acc of [
      { client: aniTab1, id: aniId },
      { client: dodi, id: dodiId },
      { client: eka, id: ekaId },
    ]) {
      if (acc.client && acc.id) {
        await acc.client
          .from("profile_sensitive_details")
          .update({ active_household_id: savedActive.get(acc.id) ?? null })
          .eq("user_id", acc.id);
      }
    }
  });

  it("1. discovery menampilkan seluruh household aktif beserta role per-household dan menyembunyikan household asing", async () => {
    const aniList = await listUserActiveHouseholds(aniTab1, aniId);
    const alpha = aniList.find((h) => h.householdId === kosAlphaId);
    const beta = aniList.find((h) => h.householdId === kosBetaId);
    const gamma = aniList.find((h) => h.householdId === kosGammaId);

    expect(alpha?.role).toBe("admin");
    expect(alpha?.name).toBe(kosAlphaName);
    expect(beta?.role).toBe("member");
    expect(beta?.name).toBe(kosBetaName);
    expect(gamma).toBeUndefined();
  });

  it("2. mantan anggota (inactive) tidak melihat household lama, active_household_id direset, dan switch ditolak", async () => {
    // Dodi joins Kos Alpha
    const dodiSecrets = generateInvitationSecrets("http://localhost:3000");
    expect(
      (
        await rpcCreateHouseholdInvitation(aniTab1, {
          householdId: kosAlphaId,
          codeHash: dodiSecrets.codeHash,
          codeHint: dodiSecrets.codeHint,
          tokenHash: dodiSecrets.tokenHash,
          role: "member",
          expiresInHours: 24,
        })
      ).error
    ).toBeNull();
    expect(
      (
        await rpcAcceptHouseholdInvitation(dodi, {
          tokenHash: dodiSecrets.tokenHash,
        })
      ).error
    ).toBeNull();

    // Confirm Dodi sees Kos Alpha and can switch to it
    const beforeLeave = await listUserActiveHouseholds(dodi, dodiId);
    expect(beforeLeave.some((h) => h.householdId === kosAlphaId)).toBe(true);
    const okSwitch = await executeSwitchHouseholdForUser(dodi, dodiId, {
      targetHouseholdId: kosAlphaId,
      subpath: "",
    });
    expect(okSwitch.ok).toBe(true);

    // Dodi leaves Kos Alpha (balance = 0, pending = 0)
    const { error: leaveErr } = await dodi.rpc("deactivate_or_leave_member", {
      p_household_id: kosAlphaId,
      p_target_user_id: dodiId,
    });
    expect(leaveErr).toBeNull();

    // Preference cleared by deactivate_or_leave_member
    const { data: psdAfter } = await dodi
      .from("profile_sensitive_details")
      .select("active_household_id")
      .eq("user_id", dodiId)
      .maybeSingle();
    expect(psdAfter?.active_household_id).toBeNull();

    // Disappears from active discovery list
    const afterLeave = await listUserActiveHouseholds(dodi, dodiId);
    expect(afterLeave.some((h) => h.householdId === kosAlphaId)).toBe(false);

    // Direct RLS SELECT returns 0 rows
    const { data: hhCheck } = await dodi
      .from("households")
      .select("id")
      .eq("id", kosAlphaId);
    expect(hhCheck).toEqual([]);

    // Setting active_household_id to inactive or foreign household rejected by DB trigger
    assertErrorContains(
      (
        await dodi
          .from("profile_sensitive_details")
          .update({ active_household_id: kosAlphaId })
          .eq("user_id", dodiId)
      ).error,
      "FORBIDDEN_ACTIVE_HOUSEHOLD"
    );
    assertErrorContains(
      (
        await dodi
          .from("profile_sensitive_details")
          .update({ active_household_id: kosGammaId })
          .eq("user_id", dodiId)
      ).error,
      "FORBIDDEN_ACTIVE_HOUSEHOLD"
    );

    // Switch service rejects both inactive & foreign households
    const deniedInactive = await executeSwitchHouseholdForUser(dodi, dodiId, {
      targetHouseholdId: kosAlphaId,
      subpath: "",
    });
    expect(deniedInactive).toEqual({ ok: false, reason: "access_denied" });

    const deniedForeign = await executeSwitchHouseholdForUser(dodi, dodiId, {
      targetHouseholdId: kosGammaId,
      subpath: "/members",
    });
    expect(deniedForeign).toEqual({ ok: false, reason: "access_denied" });
  });

  it("3. switching & multi-tab isolation: perubahan preferensi di Tab 2 tidak mengubah otorisasi Tab 1", async () => {
    // Tab 1 switches to Kos Alpha (admin)
    const s1 = await executeSwitchHouseholdForUser(aniTab1, aniId, {
      targetHouseholdId: kosAlphaId,
      subpath: "",
    });
    expect(s1).toEqual({
      ok: true,
      householdId: kosAlphaId,
      destinationPath: `/h/${kosAlphaId}`,
    });

    // Tab 2 switches active_household_id preference to Kos Beta (member)
    const s2 = await executeSwitchHouseholdForUser(aniTab2, aniId, {
      targetHouseholdId: kosBetaId,
      subpath: "/members",
    });
    expect(s2).toEqual({
      ok: true,
      householdId: kosBetaId,
      destinationPath: `/h/${kosBetaId}/members`,
    });

    const { data: psd } = await aniTab1
      .from("profile_sensitive_details")
      .select("active_household_id")
      .eq("user_id", aniId)
      .maybeSingle();
    expect(psd?.active_household_id).toBe(kosBetaId);

    // Tab 1 STILL exercises admin rights on Kos Alpha despite preference pointing to Kos Beta!
    const alphaInv = generateInvitationSecrets("http://localhost:3000");
    const alphaInvRes = await rpcCreateHouseholdInvitation(aniTab1, {
      householdId: kosAlphaId,
      codeHash: alphaInv.codeHash,
      codeHint: alphaInv.codeHint,
      tokenHash: alphaInv.tokenHash,
      role: "member",
      expiresInHours: 24,
    });
    expect(alphaInvRes.error).toBeNull();

    // Tab 2 CANNOT escalate to admin on Kos Beta despite being admin on Kos Alpha!
    const betaInv = generateInvitationSecrets("http://localhost:3000");
    assertErrorContains(
      (
        await rpcCreateHouseholdInvitation(aniTab2, {
          householdId: kosBetaId,
          codeHash: betaInv.codeHash,
          codeHint: betaInv.codeHint,
          tokenHash: betaInv.tokenHash,
          role: "member",
          expiresInHours: 24,
        })
      ).error,
      "FORBIDDEN_ADMIN_ONLY"
    );

    // Direct household update on Kos Beta by member Ani affects 0 rows
    const { data: updRows } = await aniTab2
      .from("households")
      .update({ name: "Forged Name" })
      .eq("id", kosBetaId)
      .select("id");
    expect(updRows ?? []).toEqual([]);

    // Foreign Kos Gamma remains strictly blocked
    const gammaSwitch = await executeSwitchHouseholdForUser(aniTab1, aniId, {
      targetHouseholdId: kosGammaId,
      subpath: "",
    });
    expect(gammaSwitch).toEqual({ ok: false, reason: "access_denied" });
  });

  it("4. konkurensi lintas-proses & recovery live 23505 pada profile_sensitive_details_pkey (AUD-2E-01, NV-2E-01)", async () => {
    // 4a. Dua proses OS independen menuju household yang SAMA saat initial PATCH tampak 0 baris
    const startSame = Date.now() + 2500;
    const [same1, same2] = await Promise.all([
      spawnSwitchWorker({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
        targetHouseholdId: kosAlphaId,
        simulateMissingRowInitialUpdate: true,
        startAtEpochMs: startSame,
      }),
      spawnSwitchWorker({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
        targetHouseholdId: kosAlphaId,
        simulateMissingRowInitialUpdate: true,
        startAtEpochMs: startSame,
      }),
    ]);

    expect(same1.pid).not.toBe(same2.pid);
    expect(same1.ok, JSON.stringify(same1)).toBe(true);
    expect(same2.ok, JSON.stringify(same2)).toBe(true);
    expect(same1.insertAttempted).toBe(true);
    expect(same2.insertAttempted).toBe(true);
    expect(same1.insertErrorCode).toBe("23505");
    expect(same2.insertErrorCode).toBe("23505");
    expect(same1.recovered23505).toBe(true);
    expect(same2.recovered23505).toBe(true);

    const { data: psdSame } = await aniTab1
      .from("profile_sensitive_details")
      .select("active_household_id")
      .eq("user_id", aniId)
      .single();
    expect(psdSame?.active_household_id).toBe(kosAlphaId);

    // 4b. Dua proses OS independen menuju household BERBEDA yang sama-sama aktif
    const startDiff = Date.now() + 2500;
    const [diff1, diff2] = await Promise.all([
      spawnSwitchWorker({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
        targetHouseholdId: kosAlphaId,
        simulateMissingRowInitialUpdate: true,
        startAtEpochMs: startDiff,
      }),
      spawnSwitchWorker({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
        targetHouseholdId: kosBetaId,
        simulateMissingRowInitialUpdate: true,
        startAtEpochMs: startDiff,
      }),
    ]);

    expect(diff1.pid).not.toBe(diff2.pid);
    expect(diff1.ok, JSON.stringify(diff1)).toBe(true);
    expect(diff2.ok, JSON.stringify(diff2)).toBe(true);
    expect(diff1.recovered23505).toBe(true);
    expect(diff2.recovered23505).toBe(true);

    const { data: psdDiff } = await aniTab1
      .from("profile_sensitive_details")
      .select("active_household_id")
      .eq("user_id", aniId)
      .single();
    expect([kosAlphaId, kosBetaId]).toContain(psdDiff?.active_household_id);

    // 4c. Service TS langsung (executeSwitchHouseholdForUser) dengan 2 client live independen
    const liveRecoveryA = makeClient(supabaseUrl, anonKey, makeFirstPatchEmptyFetch());
    const liveRecoveryB = makeClient(supabaseUrl, anonKey, makeFirstPatchEmptyFetch());
    await Promise.all([
      liveRecoveryA.auth.signInWithPassword({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
      }),
      liveRecoveryB.auth.signInWithPassword({
        email: "sec-admin-kos1@kosmate.test",
        password: "KosMateTest!2026",
      }),
    ]);
    const [svcSameA, svcSameB] = await Promise.all([
      executeSwitchHouseholdForUser(liveRecoveryA, aniId, {
        targetHouseholdId: kosAlphaId,
        subpath: "",
      }),
      executeSwitchHouseholdForUser(liveRecoveryB, aniId, {
        targetHouseholdId: kosBetaId,
        subpath: "/members",
      }),
    ]);
    expect(svcSameA.ok).toBe(true);
    expect(svcSameB.ok).toBe(true);

    // Foreign household ditolak access_denied
    const foreignRes = await executeSwitchHouseholdForUser(liveRecoveryA, aniId, {
      targetHouseholdId: kosGammaId,
      subpath: "",
    });
    expect(foreignRes).toEqual({ ok: false, reason: "access_denied" });

    // Error non-23505 (57014) dipetakan ke database_error (bukan access_denied)
    const timeoutClient = makeClient(
      supabaseUrl,
      anonKey,
      makeInsertErrorFetch("57014", "canceling statement due to statement timeout")
    );
    await timeoutClient.auth.signInWithPassword({
      email: "sec-admin-kos1@kosmate.test",
      password: "KosMateTest!2026",
    });
    const timeoutRes = await executeSwitchHouseholdForUser(timeoutClient, aniId, {
      targetHouseholdId: kosAlphaId,
      subpath: "",
    });
    expect(timeoutRes.ok).toBe(false);
    if (!timeoutRes.ok) {
      expect(timeoutRes.reason).toBe("database_error");
      expect(timeoutRes.message).not.toMatch(/57014|statement timeout/i);
    }
  }, 30_000);

  it("5. pasca-switching Kos Alpha -> Kos Beta tidak ada data undangan, alamat, atau privilege Alpha yang terbawa (NV-2E-02)", async () => {
    const alphaInv = generateInvitationSecrets("http://localhost:3000");
    const invCreated = await rpcCreateHouseholdInvitation(aniTab1, {
      householdId: kosAlphaId,
      codeHash: alphaInv.codeHash,
      codeHint: alphaInv.codeHint,
      tokenHash: alphaInv.tokenHash,
      role: "member",
      expiresInHours: 24,
    });
    expect(invCreated.error).toBeNull();

    const switched = await executeSwitchHouseholdForUser(aniTab1, aniId, {
      targetHouseholdId: kosBetaId,
      subpath: "/members",
    });
    expect(switched).toEqual({
      ok: true,
      householdId: kosBetaId,
      destinationPath: `/h/${kosBetaId}/members`,
    });

    const [{ data: betaHousehold }, { data: betaInvitations }, betaDirectory] =
      await Promise.all([
        aniTab1
          .from("households")
          .select("id, name, address, timezone")
          .eq("id", kosBetaId)
          .single(),
        aniTab1
          .from("household_invitations")
          .select("id, household_id, code_hint")
          .eq("household_id", kosBetaId),
        rpcGetHouseholdMemberDirectory(aniTab1, kosBetaId),
      ]);

    expect(betaHousehold).toMatchObject({
      id: kosBetaId,
      name: kosBetaName,
      address: "Jl. Beta Unik 2E",
      timezone: "Asia/Makassar",
    });
    expect(betaHousehold?.address).not.toContain("Alpha");
    // Ani hanya member di Kos Beta -> RLS inv_select_admin mengembalikan 0 baris
    expect(betaInvitations ?? []).toEqual([]);
    expect(betaDirectory.error).toBeNull();
    const aniInBeta = betaDirectory.data!.find((m) => m.userId === aniId);
    expect(aniInBeta?.role).toBe("member");
  });
});
