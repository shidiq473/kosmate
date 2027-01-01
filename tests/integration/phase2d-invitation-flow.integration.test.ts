/**
 * Integration test Phase 2D — Live Supabase Invitation Flow,
 * Authorization, Token Hashing Security, Privacy-Strict Preview,
 * Database Guards (migration 00010), and TRUE 2-Process Concurrency.
 *
 * Menggunakan `anonClient` dan 5 akun uji dari `supabase/seed.sql`.
 * Catatan cleanup: `public.audit_logs` bersifat immutable dan TIDAK disentuh/dihapus.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateInvitationSecrets,
  hashInvitationCode,
  hashInvitationToken,
} from "@/features/households/invitation-crypto";
import {
  rpcAcceptHouseholdInvitation,
  rpcCreateHouseholdInvitation,
  rpcCreateHouseholdWithAdmin,
  rpcPreviewHouseholdInvitation,
  rpcRevokeHouseholdInvitation,
} from "@/lib/supabase/rpc";
import type { Database } from "@/types/database.types";

interface AcceptWorkerResult {
  pid: number;
  elapsedMs?: number;
  ok: boolean;
  householdId: string | null;
  role: string | null;
  error: { code: string | null; message: string } | null;
}

const WORKER_SCRIPT = path.resolve(
  process.cwd(),
  "tests/integration/helpers/accept-invitation-worker.mjs"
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

function spawnAcceptWorker(payload: {
  email: string;
  password: string;
  tokenHash?: string | null;
  codeHash?: string | null;
  startAtEpochMs: number;
}): Promise<AcceptWorkerResult> {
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
        resolve(JSON.parse(line) as AcceptWorkerResult);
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

describe("Phase 2D — Live Invitation Flow, Security, Guards & 2-Process Concurrency", () => {
  let anonClient: SupabaseClient<Database>;
  let ani: SupabaseClient<Database>;
  let budi: SupabaseClient<Database>;
  let cici: SupabaseClient<Database>;
  let dodi: SupabaseClient<Database>;
  let eka: SupabaseClient<Database>;

  let aniId = "";
  let budiId = "";
  let ciciId = "";
  let dodiId = "";
  let ekaId = "";

  const savedActiveHouseholds = new Map<string, string | null>();
  let kos1Id = "";
  let kos1Name = "";
  let kos2Id = "";

  beforeAll(async () => {
    const env = loadEnvLocal();
    const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    anonClient = makeClient(supabaseUrl, anonKey);

    const [a, b, c, d, e] = await Promise.all([
      signInTestUser(supabaseUrl, anonKey, "sec-admin-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-member-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-member2-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-exmember-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-admin-kos2@kosmate.test"),
    ]);
    ani = a.client;
    aniId = a.userId;
    budi = b.client;
    budiId = b.userId;
    cici = c.client;
    ciciId = c.userId;
    dodi = d.client;
    dodiId = d.userId;
    eka = e.client;
    ekaId = e.userId;

    const accounts = [
      { client: ani, id: aniId },
      { client: budi, id: budiId },
      { client: cici, id: ciciId },
      { client: dodi, id: dodiId },
      { client: eka, id: ekaId },
    ];
    for (const acc of accounts) {
      const { data } = await acc.client
        .from("profile_sensitive_details")
        .select("active_household_id")
        .eq("user_id", acc.id)
        .maybeSingle();
      savedActiveHouseholds.set(acc.id, data?.active_household_id ?? null);
    }

    kos1Name = `Kos InvFlow ${Date.now()}-${randomUUID().slice(0, 6)}`;
    const hh1 = await rpcCreateHouseholdWithAdmin(ani, {
      name: kos1Name,
      timezone: "Asia/Makassar",
      idempotencyKey: randomUUID(),
    });
    expect(hh1.error).toBeNull();
    kos1Id = hh1.data!.householdId;

    const hh2 = await rpcCreateHouseholdWithAdmin(eka, {
      name: `Kos Foreign ${Date.now()}-${randomUUID().slice(0, 6)}`,
      timezone: "Asia/Jakarta",
      idempotencyKey: randomUUID(),
    });
    expect(hh2.error).toBeNull();
    kos2Id = hh2.data!.householdId;

    // Admit Budi as regular member in kos1Id for authorization tests
    const budiSecrets = generateInvitationSecrets("http://localhost:3000");
    const budiInv = await rpcCreateHouseholdInvitation(ani, {
      householdId: kos1Id,
      codeHash: budiSecrets.codeHash,
      codeHint: budiSecrets.codeHint,
      tokenHash: budiSecrets.tokenHash,
      role: "member",
      expiresInHours: 24,
    });
    expect(budiInv.error).toBeNull();
    const budiJoin = await rpcAcceptHouseholdInvitation(budi, {
      tokenHash: budiSecrets.tokenHash,
    });
    expect(budiJoin.error).toBeNull();
  });

  afterAll(async () => {
    const accounts = [
      { client: ani, id: aniId },
      { client: budi, id: budiId },
      { client: cici, id: ciciId },
      { client: dodi, id: dodiId },
      { client: eka, id: ekaId },
    ];
    for (const acc of accounts) {
      if (acc.client && acc.id) {
        await acc.client
          .from("profile_sensitive_details")
          .update({ active_household_id: savedActiveHouseholds.get(acc.id) ?? null })
          .eq("user_id", acc.id);
      }
    }
  });

  it("1. memblokir akses guest (anon) pada seluruh RPC & tabel invitation (42501)", async () => {
    const s = generateInvitationSecrets("http://localhost:3000");

    assertErrorContains(
      (await anonClient.from("household_invitations").select("*")).error,
      "42501"
    );
    assertErrorContains(
      (
        await rpcCreateHouseholdInvitation(anonClient, {
          householdId: kos1Id,
          codeHash: s.codeHash,
          codeHint: s.codeHint,
          tokenHash: s.tokenHash,
          role: "member",
          expiresInHours: 24,
        })
      ).error,
      "42501"
    );
    assertErrorContains(
      (await rpcPreviewHouseholdInvitation(anonClient, { tokenHash: s.tokenHash }))
        .error,
      "42501"
    );
    assertErrorContains(
      (await rpcAcceptHouseholdInvitation(anonClient, { tokenHash: s.tokenHash }))
        .error,
      "42501"
    );
    assertErrorContains(
      (await rpcRevokeHouseholdInvitation(anonClient, kos1Id, randomUUID())).error,
      "42501"
    );
  });

  it("2. membatasi pembuatan, pembacaan, dan pencabutan undangan khusus Admin household terkait", async () => {
    const adminSecrets = generateInvitationSecrets("http://localhost:3000");
    const created = await rpcCreateHouseholdInvitation(ani, {
      householdId: kos1Id,
      codeHash: adminSecrets.codeHash,
      codeHint: adminSecrets.codeHint,
      tokenHash: adminSecrets.tokenHash,
      role: "member",
      expiresInHours: 72,
    });
    expect(created.error).toBeNull();
    const invId = created.data!.invitationId;

    // Member biasa (Budi) & Admin household lain (Eka) tidak boleh create/read/revoke undangan kos1
    const otherSecrets = generateInvitationSecrets("http://localhost:3000");
    assertErrorContains(
      (
        await rpcCreateHouseholdInvitation(budi, {
          householdId: kos1Id,
          codeHash: otherSecrets.codeHash,
          codeHint: otherSecrets.codeHint,
          tokenHash: otherSecrets.tokenHash,
          role: "member",
          expiresInHours: 24,
        })
      ).error,
      "FORBIDDEN_ADMIN_ONLY"
    );
    assertErrorContains(
      (
        await rpcCreateHouseholdInvitation(eka, {
          householdId: kos1Id,
          codeHash: otherSecrets.codeHash,
          codeHint: otherSecrets.codeHint,
          tokenHash: otherSecrets.tokenHash,
          role: "admin",
          expiresInHours: 24,
        })
      ).error,
      "FORBIDDEN_ADMIN_ONLY"
    );

    const { data: budiList } = await budi
      .from("household_invitations")
      .select("id")
      .eq("household_id", kos1Id);
    expect(budiList).toEqual([]);

    const { data: ekaList } = await eka
      .from("household_invitations")
      .select("id")
      .eq("household_id", kos1Id);
    expect(ekaList).toEqual([]);

    assertErrorContains(
      (await rpcRevokeHouseholdInvitation(budi, kos1Id, invId)).error,
      "FORBIDDEN_ADMIN_ONLY"
    );
    assertErrorContains(
      (await rpcRevokeHouseholdInvitation(eka, kos1Id, invId)).error,
      "FORBIDDEN_ADMIN_ONLY"
    );
    // Cross-household ID mismatch even when Eka passes her own householdId kos2Id
    assertErrorContains(
      (await rpcRevokeHouseholdInvitation(eka, kos2Id, invId)).error,
      "INVITATION_NOT_FOUND"
    );

    // Inviting an already active member email is rejected
    const dupEmailSecrets = generateInvitationSecrets("http://localhost:3000");
    assertErrorContains(
      (
        await rpcCreateHouseholdInvitation(ani, {
          householdId: kos1Id,
          codeHash: dupEmailSecrets.codeHash,
          codeHint: dupEmailSecrets.codeHint,
          tokenHash: dupEmailSecrets.tokenHash,
          role: "member",
          invitedEmail: "sec-member-kos1@kosmate.test",
          expiresInHours: 24,
        })
      ).error,
      "INVITEE_ALREADY_ACTIVE_MEMBER"
    );

    // Admin Ani successfully revokes the invitation
    const revoked = await rpcRevokeHouseholdInvitation(ani, kos1Id, invId);
    expect(revoked.error).toBeNull();
    expect(revoked.data?.status).toBe("revoked");

    // Preview & accept on revoked invitation fail safely with zero leaked metadata
    const revPreview = await rpcPreviewHouseholdInvitation(cici, {
      tokenHash: adminSecrets.tokenHash,
    });
    expect(revPreview.error).toBeNull();
    expect(revPreview.data).toMatchObject({
      previewStatus: "revoked",
      householdId: null,
      householdName: null,
      inviterName: null,
    });
    assertErrorContains(
      (
        await rpcAcceptHouseholdInvitation(cici, {
          tokenHash: adminSecrets.tokenHash,
        })
      ).error,
      "INVITATION_REVOKED"
    );
  });

  it("3. menegakkan single-use, batas expiry 30 hari, serta tidak menyimpan raw token/code di DB atau audit_logs", async () => {
    const badMaxUses = generateInvitationSecrets("http://localhost:3000");
    assertErrorContains(
      (
        await ani.from("household_invitations").insert({
          household_id: kos1Id,
          code_hash: badMaxUses.codeHash,
          code_hint: badMaxUses.codeHint,
          token_hash: badMaxUses.tokenHash,
          role: "member",
          status: "pending",
          max_uses: 2,
          created_by: aniId,
          expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        })
      ).error,
      "SINGLE_USE_INVITATION_REQUIRED"
    );

    const badExpiry = generateInvitationSecrets("http://localhost:3000");
    assertErrorContains(
      (
        await ani.from("household_invitations").insert({
          household_id: kos1Id,
          code_hash: badExpiry.codeHash,
          code_hint: badExpiry.codeHint,
          token_hash: badExpiry.tokenHash,
          role: "member",
          status: "pending",
          max_uses: 1,
          created_by: aniId,
          expires_at: new Date(Date.now() + 45 * 86_400_000).toISOString(),
        })
      ).error,
      "INVITATION_EXPIRY_OUT_OF_RANGE"
    );

    // Valid invite created via RPC — check zero plaintext stored in table or audit logs
    const s = generateInvitationSecrets("http://localhost:3000");
    const ok = await rpcCreateHouseholdInvitation(ani, {
      householdId: kos1Id,
      codeHash: s.codeHash,
      codeHint: s.codeHint,
      tokenHash: s.tokenHash,
      role: "member",
      expiresInHours: 168,
    });
    expect(ok.error).toBeNull();

    const { data: invRow } = await ani
      .from("household_invitations")
      .select("*")
      .eq("id", ok.data!.invitationId)
      .single();
    const invJson = JSON.stringify(invRow);
    expect(invJson).not.toContain(s.rawToken);
    expect(invJson).not.toContain(s.rawCode);
    expect(invRow?.code_hash).toBe(hashInvitationCode(s.rawCode));
    expect(invRow?.token_hash).toBe(hashInvitationToken(s.rawToken));

    const { data: audits } = await ani
      .from("audit_logs")
      .select("action, after_state")
      .eq("entity_id", ok.data!.invitationId);
    const auditJson = JSON.stringify(audits);
    expect(auditJson).not.toContain(s.rawToken);
    expect(auditJson).not.toContain(s.rawCode);
  });

  it("4. preview_household_invitation menjaga privasi untuk not_found, email_mismatch, valid (tanpa household_id), dan already_member", async () => {
    // not_found
    const nf = await rpcPreviewHouseholdInvitation(cici, {
      tokenHash: hashInvitationToken("nonexistent-token-value-12345678901234567890"),
    });
    expect(nf.data).toMatchObject({
      previewStatus: "not_found",
      householdId: null,
      householdName: null,
      inviterName: null,
    });

    // email-restricted to Cici
    const ciciOnly = generateInvitationSecrets("http://localhost:3000");
    const created = await rpcCreateHouseholdInvitation(ani, {
      householdId: kos1Id,
      codeHash: ciciOnly.codeHash,
      codeHint: ciciOnly.codeHint,
      tokenHash: ciciOnly.tokenHash,
      role: "member",
      invitedEmail: "sec-member2-kos1@kosmate.test",
      expiresInHours: 24,
    });
    expect(created.error).toBeNull();

    // Dodi gets email_mismatch with ZERO household metadata leaked
    const dodiPreview = await rpcPreviewHouseholdInvitation(dodi, {
      tokenHash: ciciOnly.tokenHash,
    });
    expect(dodiPreview.data).toEqual({
      previewStatus: "email_mismatch",
      householdId: null,
      householdName: null,
      householdTimezone: null,
      assignedRole: null,
      inviterName: null,
      expiresAt: null,
      emailRestricted: true,
    });

    // Cici gets valid preview WITHOUT internal household_id
    const ciciPreview = await rpcPreviewHouseholdInvitation(cici, {
      codeHash: ciciOnly.codeHash,
    });
    expect(ciciPreview.data).toMatchObject({
      previewStatus: "valid",
      householdId: null,
      householdName: kos1Name,
      householdTimezone: "Asia/Makassar",
      assignedRole: "member",
      emailRestricted: true,
    });

    // Already-active member (Budi) opening open invite sees already_member
    const openInv = generateInvitationSecrets("http://localhost:3000");
    await rpcCreateHouseholdInvitation(ani, {
      householdId: kos1Id,
      codeHash: openInv.codeHash,
      codeHint: openInv.codeHint,
      tokenHash: openInv.tokenHash,
      role: "member",
      expiresInHours: 24,
    });
    const budiPreview = await rpcPreviewHouseholdInvitation(budi, {
      tokenHash: openInv.tokenHash,
    });
    expect(budiPreview.data).toMatchObject({
      previewStatus: "already_member",
      householdId: kos1Id,
      householdName: kos1Name,
    });
  });

  it("5. konkurensi 2 proses OS terpisah: 2 user berebut 1 token single-use -> tepat 1 sukses, 1 INVITATION_ALREADY_USED", async () => {
    const raceHh = await rpcCreateHouseholdWithAdmin(ani, {
      name: `Kos Race1 ${Date.now()}-${randomUUID().slice(0, 6)}`,
      timezone: "Asia/Jakarta",
      idempotencyKey: randomUUID(),
    });
    expect(raceHh.error).toBeNull();
    const raceHhId = raceHh.data!.householdId;

    const sharedInv = generateInvitationSecrets("http://localhost:3000");
    const created = await rpcCreateHouseholdInvitation(ani, {
      householdId: raceHhId,
      codeHash: sharedInv.codeHash,
      codeHint: sharedInv.codeHint,
      tokenHash: sharedInv.tokenHash,
      role: "member",
      expiresInHours: 24,
    });
    expect(created.error).toBeNull();

    const startAtEpochMs = Date.now() + 2500;
    const [wCici, wDodi] = await Promise.all([
      spawnAcceptWorker({
        email: "sec-member2-kos1@kosmate.test",
        password: "KosMateTest!2026",
        tokenHash: sharedInv.tokenHash,
        startAtEpochMs,
      }),
      spawnAcceptWorker({
        email: "sec-exmember-kos1@kosmate.test",
        password: "KosMateTest!2026",
        tokenHash: sharedInv.tokenHash,
        startAtEpochMs,
      }),
    ]);

    expect(wCici.pid).not.toBe(wDodi.pid);
    const successes = [wCici, wDodi].filter((w) => w.ok);
    const failures = [wCici, wDodi].filter((w) => !w.ok);
    expect(successes).toHaveLength(1);
    expect(successes[0]!.householdId).toBe(raceHhId);
    expect(successes[0]!.role).toBe("member");
    expect(failures).toHaveLength(1);
    expect(failures[0]!.error?.message).toContain("INVITATION_ALREADY_USED");

    const { data: invRow } = await ani
      .from("household_invitations")
      .select("status, use_count")
      .eq("id", created.data!.invitationId)
      .single();
    expect(invRow).toEqual({ status: "accepted", use_count: 1 });

    // Reusing accepted token fails INVITATION_ALREADY_USED
    assertErrorContains(
      (
        await rpcAcceptHouseholdInvitation(budi, {
          tokenHash: sharedInv.tokenHash,
        })
      ).error,
      "INVITATION_ALREADY_USED"
    );

    const { data: members } = await ani
      .from("household_members")
      .select("user_id")
      .eq("household_id", raceHhId);
    expect(members).toHaveLength(2); // Ani + 1 winner
  }, 30_000);

  it("6. konkurensi 2 proses OS terpisah: 1 user memakai 2 token valid ke household sama -> tepat 1 sukses, 1 ALREADY_HOUSEHOLD_MEMBER", async () => {
    const raceHh = await rpcCreateHouseholdWithAdmin(ani, {
      name: `Kos Race2 ${Date.now()}-${randomUUID().slice(0, 6)}`,
      timezone: "Asia/Jakarta",
      idempotencyKey: randomUUID(),
    });
    expect(raceHh.error).toBeNull();
    const raceHhId = raceHh.data!.householdId;

    const invA = generateInvitationSecrets("http://localhost:3000");
    const invB = generateInvitationSecrets("http://localhost:3000");
    const [cA, cB] = await Promise.all([
      rpcCreateHouseholdInvitation(ani, {
        householdId: raceHhId,
        codeHash: invA.codeHash,
        codeHint: invA.codeHint,
        tokenHash: invA.tokenHash,
        role: "member",
        expiresInHours: 24,
      }),
      rpcCreateHouseholdInvitation(ani, {
        householdId: raceHhId,
        codeHash: invB.codeHash,
        codeHint: invB.codeHint,
        tokenHash: invB.tokenHash,
        role: "member",
        expiresInHours: 24,
      }),
    ]);
    expect(cA.error).toBeNull();
    expect(cB.error).toBeNull();

    const startAtEpochMs = Date.now() + 2500;
    const [w1, w2] = await Promise.all([
      spawnAcceptWorker({
        email: "sec-exmember-kos1@kosmate.test",
        password: "KosMateTest!2026",
        tokenHash: invA.tokenHash,
        startAtEpochMs,
      }),
      spawnAcceptWorker({
        email: "sec-exmember-kos1@kosmate.test",
        password: "KosMateTest!2026",
        tokenHash: invB.tokenHash,
        startAtEpochMs,
      }),
    ]);

    expect(w1.pid).not.toBe(w2.pid);
    const successes = [w1, w2].filter((w) => w.ok);
    const failures = [w1, w2].filter((w) => !w.ok);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.error?.message).toContain("ALREADY_HOUSEHOLD_MEMBER");

    // Verify 1 accepted + 1 still pending (not burned by failed attempt)
    const { data: rows } = await ani
      .from("household_invitations")
      .select("status")
      .in("id", [cA.data!.invitationId, cB.data!.invitationId]);
    expect(rows?.map((r) => r.status).sort()).toEqual(["accepted", "pending"]);

    // Exactly 1 membership row for Dodi
    const { data: dodiMems } = await ani
      .from("household_members")
      .select("user_id")
      .eq("household_id", raceHhId)
      .eq("user_id", dodiId);
    expect(dodiMems).toHaveLength(1);

    // Cross-household check: Eka sees 0 rows in raceHhId
    const { data: ekaMems } = await eka
      .from("household_members")
      .select("user_id")
      .eq("household_id", raceHhId);
    expect(ekaMems).toEqual([]);
  }, 30_000);
});
