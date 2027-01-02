/**
 * Live Supabase Integration Suite — Phase 3C Household Settings & Member Lifecycle
 *
 * Tests household settings updates, timezone/RLS guards, member role transitions,
 * soft-deactivation/leave rules, post-exit RLS lockout, ledger integrity, and
 * Phase 2D invitation compatibility against live Supabase (`rmczgjbaeozflinrbgrk`)
 * using ONLY `NEXT_PUBLIC_SUPABASE_ANON_KEY` + seeded test accounts.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTodayDateInTimezone } from "@/domain";
import { executeCreateExpenseForUser } from "@/features/expenses/service";
import {
  executeDeactivateOrLeaveMemberForUser,
  executeUpdateHouseholdMemberRoleForUser,
  executeUpdateHouseholdSettingsForUser,
} from "@/features/households/lifecycle-service";
import { executeRecordSettlementForUser } from "@/features/settlements/service";
import {
  queryHouseholdMemberBalances,
  rpcCreateHouseholdInvitation,
  rpcGetHouseholdMemberDirectory,
  rpcRevokeHouseholdInvitation,
} from "@/lib/supabase/rpc";
import type { Database } from "@/types/database.types";

const TEST_PASSWORD = "KosMateTest!2026";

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

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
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

async function signInUser(
  url: string,
  anonKey: string,
  email: string
): Promise<{ client: SupabaseClient<Database>; userId: string }> {
  const client = makeClient(url, anonKey);
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password: TEST_PASSWORD,
  });
  if (error || !data.user) {
    throw new Error(`Sign-in failed for ${email}: ${error?.message ?? "no user"}`);
  }
  return { client, userId: data.user.id };
}

describe("Phase 3C — Live Household Settings & Member Lifecycle Integration", () => {
  const runId = `${Date.now()}-${randomUUID().slice(0, 8)}`;

  let ani: SupabaseClient<Database>;
  let budi: SupabaseClient<Database>;
  let cici: SupabaseClient<Database>;
  let eka: SupabaseClient<Database>;

  let aniId = "";
  let budiId = "";
  let ciciId = "";
  let ekaId = "";

  let hhMainId = "";
  let hhBudiOtherId = "";
  let todayWib = "";
  const origActiveHh = new Map<string, string | null>();

  async function inviteAndJoin(
    adminClient: SupabaseClient<Database>,
    hhId: string,
    joinerClient: SupabaseClient<Database>
  ) {
    const rawCode = `KM-${randomBytes(4).toString("hex").toUpperCase()}`;
    const rawToken = randomBytes(24).toString("base64url");
    const codeHash = sha256Hex(rawCode);
    const tokenHash = sha256Hex(rawToken);
    const { error: invErr } = await adminClient.rpc(
      "create_household_invitation",
      {
        p_household_id: hhId,
        p_code_hash: codeHash,
        p_code_hint: `${rawCode.slice(0, 5)}-••`,
        p_token_hash: tokenHash,
        p_role: "member",
        p_expires_in_hours: 24,
      }
    );
    expect(invErr).toBeNull();
    const { error: accErr } = await joinerClient.rpc(
      "accept_household_invitation",
      {
        p_code_hash: codeHash,
      }
    );
    expect(accErr).toBeNull();
  }

  beforeAll(async () => {
    const env = loadEnvLocal();
    const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    expect(supabaseUrl).toMatch(/^https:\/\//);

    const [a, b, c, e] = await Promise.all([
      signInUser(supabaseUrl, anonKey, "sec-admin-kos1@kosmate.test"),
      signInUser(supabaseUrl, anonKey, "sec-member-kos1@kosmate.test"),
      signInUser(supabaseUrl, anonKey, "sec-member2-kos1@kosmate.test"),
      signInUser(supabaseUrl, anonKey, "sec-admin-kos2@kosmate.test"),
    ]);

    ani = a.client; aniId = a.userId;
    budi = b.client; budiId = b.userId;
    cici = c.client; ciciId = c.userId;
    eka = e.client; ekaId = e.userId;

    for (const [client, uid] of [
      [ani, aniId],
      [budi, budiId],
      [cici, ciciId],
      [eka, ekaId],
    ] as const) {
      const { data } = await client
        .from("profile_sensitive_details")
        .select("active_household_id")
        .eq("user_id", uid)
        .maybeSingle();
      origActiveHh.set(uid, data?.active_household_id ?? null);
    }

    todayWib = getTodayDateInTimezone("Asia/Jakarta");

    const { data: hhMain } = await ani.rpc("create_household_with_admin", {
      p_name: `Kos Phase3C Main ${runId}`,
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: randomUUID(),
    });
    hhMainId = hhMain![0]!.household_id;
    await inviteAndJoin(ani, hhMainId, budi);
    await inviteAndJoin(ani, hhMainId, cici);

    // Secondary active household for Budi to verify post-leave redirect target
    const { data: hhBudiOther } = await budi.rpc("create_household_with_admin", {
      p_name: `Kos Phase3C Budi Alt ${runId}`,
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: randomUUID(),
    });
    hhBudiOtherId = hhBudiOther![0]!.household_id;
  }, 60_000);

  afterAll(async () => {
    for (const [client, uid] of [
      [ani, aniId],
      [budi, budiId],
      [cici, ciciId],
      [eka, ekaId],
    ] as const) {
      if (client && uid && origActiveHh.has(uid)) {
        await client
          .from("profile_sensitive_details")
          .update({ active_household_id: origActiveHh.get(uid) ?? null })
          .eq("user_id", uid);
      }
    }
  });

  it("1. allows admin to update household settings, blocks non-admin and cross-household users, and rejects invalid timezones", async () => {
    const newName = `Kos Phase3C Updated ${runId}`;
    const updOk = await executeUpdateHouseholdSettingsForUser(ani, aniId, {
      householdId: hhMainId,
      name: newName,
      timezone: "Asia/Makassar",
      address: "Jl. Phase 3C No. 88",
      description: "Aturan kas bersama diperbarui",
    });
    expect(updOk.ok).toBe(true);

    const { data: fetched } = await ani
      .from("households")
      .select("name, timezone, address, description")
      .eq("id", hhMainId)
      .single();
    expect(fetched).toEqual({
      name: newName,
      timezone: "Asia/Makassar",
      address: "Jl. Phase 3C No. 88",
      description: "Aturan kas bersama diperbarui",
    });

    // Restore Asia/Jakarta for subsequent date checks
    const restoreTz = await executeUpdateHouseholdSettingsForUser(ani, aniId, {
      householdId: hhMainId,
      name: newName,
      timezone: "Asia/Jakarta",
      address: "Jl. Phase 3C No. 88",
      description: "Aturan kas bersama diperbarui",
    });
    expect(restoreTz.ok).toBe(true);

    // Non-admin member rejected
    const memberTry = await executeUpdateHouseholdSettingsForUser(budi, budiId, {
      householdId: hhMainId,
      name: "Dibajak Member",
      timezone: "Asia/Jakarta",
      address: "",
      description: "",
    });
    expect(memberTry.ok).toBe(false);
    if (!memberTry.ok) expect(memberTry.errorCode).toBe("FORBIDDEN_NOT_ADMIN");

    // Cross-household user Eka rejected
    const crossTry = await executeUpdateHouseholdSettingsForUser(eka, ekaId, {
      householdId: hhMainId,
      name: "Dibajak Eka",
      timezone: "Asia/Jakarta",
      address: "",
      description: "",
    });
    expect(crossTry.ok).toBe(false);
    if (!crossTry.ok) expect(crossTry.errorCode).toBe("FORBIDDEN_NOT_MEMBER");

    // Invalid timezone rejected by service Zod validation AND direct DB trigger
    const badTzSvc = await executeUpdateHouseholdSettingsForUser(ani, aniId, {
      householdId: hhMainId,
      name: newName,
      timezone: "Mars/Olympus",
      address: "",
      description: "",
    });
    expect(badTzSvc.ok).toBe(false);
    if (!badTzSvc.ok) expect(badTzSvc.fieldErrors.timezone).toBeTruthy();

    const { error: badTzDb } = await ani
      .from("households")
      .update({ timezone: "Mars/Olympus" })
      .eq("id", hhMainId);
    expect(badTzDb?.message).toContain("INVALID_TIMEZONE");
  });

  it("2. enforces role transitions, rejects non-admin caller, and protects the last active admin", async () => {
    // Member Budi cannot promote himself
    const budiSelfPromote = await executeUpdateHouseholdMemberRoleForUser(budi, {
      householdId: hhMainId,
      targetUserId: budiId,
      newRole: "admin",
    });
    expect(budiSelfPromote.ok).toBe(false);
    if (!budiSelfPromote.ok) {
      expect(budiSelfPromote.errorCode).toBe("FORBIDDEN_NOT_ADMIN");
    }

    // Sole admin Ani cannot demote herself
    const soleDemote = await executeUpdateHouseholdMemberRoleForUser(ani, {
      householdId: hhMainId,
      targetUserId: aniId,
      newRole: "member",
    });
    expect(soleDemote.ok).toBe(false);
    if (!soleDemote.ok) {
      expect(soleDemote.errorCode).toBe("LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE");
    }

    // Promote Budi -> 2 admins -> demote Ani succeeds -> Ani promoted back -> Budi demoted back
    const promoteBudi = await executeUpdateHouseholdMemberRoleForUser(ani, {
      householdId: hhMainId,
      targetUserId: budiId,
      newRole: "admin",
    });
    expect(promoteBudi).toEqual({
      ok: true,
      householdId: hhMainId,
      userId: budiId,
      role: "admin",
    });

    const demoteAni = await executeUpdateHouseholdMemberRoleForUser(budi, {
      householdId: hhMainId,
      targetUserId: aniId,
      newRole: "member",
    });
    expect(demoteAni).toEqual({
      ok: true,
      householdId: hhMainId,
      userId: aniId,
      role: "member",
    });

    // Budi is now sole admin -> cannot demote self
    const budiSoleDemote = await executeUpdateHouseholdMemberRoleForUser(budi, {
      householdId: hhMainId,
      targetUserId: budiId,
      newRole: "member",
    });
    expect(budiSoleDemote.ok).toBe(false);
    if (!budiSoleDemote.ok) {
      expect(budiSoleDemote.errorCode).toBe("LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE");
    }

    // Restore Ani as sole admin
    expect(
      (
        await executeUpdateHouseholdMemberRoleForUser(budi, {
          householdId: hhMainId,
          targetUserId: aniId,
          newRole: "admin",
        })
      ).ok
    ).toBe(true);
    expect(
      (
        await executeUpdateHouseholdMemberRoleForUser(ani, {
          householdId: hhMainId,
          targetUserId: budiId,
          newRole: "member",
        })
      ).ok
    ).toBe(true);
  });

  it("3. enforces zero-balance/pending exit guards, locks out deactivated users via RLS, preserves ledger, and keeps Phase 2D invitations working", async () => {
    // Sole admin Ani cannot leave
    const soleLeave = await executeDeactivateOrLeaveMemberForUser(ani, aniId, {
      householdId: hhMainId,
      targetUserId: aniId,
    });
    expect(soleLeave.ok).toBe(false);
    if (!soleLeave.ok) {
      expect(soleLeave.errorCode).toBe("LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE");
    }

    // Seed expense: Ani pays 100k split equally Ani/Budi -> Budi -50k, Ani +50k
    const exp = await executeCreateExpenseForUser(ani, aniId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      title: `Listrik Phase3C ${runId}`,
      amount: "100.000",
      category: "utilities",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
      ]),
    });
    expect(exp.ok).toBe(true);

    // Budi cannot leave while balance is -50k
    const leaveNonZero = await executeDeactivateOrLeaveMemberForUser(budi, budiId, {
      householdId: hhMainId,
      targetUserId: budiId,
    });
    expect(leaveNonZero.ok).toBe(false);
    if (!leaveNonZero.ok) {
      expect(leaveNonZero.errorCode).toBe("NON_ZERO_BALANCE_OR_PENDING");
    }

    // Budi records 50k pending -> still blocked due to pending settlement
    const pend = await executeRecordSettlementForUser(budi, budiId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      payerId: budiId,
      payeeId: aniId,
      amount: "50.000",
      paymentDate: todayWib,
    });
    expect(pend.ok).toBe(true);
    if (!pend.ok) return;

    const leavePending = await executeDeactivateOrLeaveMemberForUser(budi, budiId, {
      householdId: hhMainId,
      targetUserId: budiId,
    });
    expect(leavePending.ok).toBe(false);
    if (!leavePending.ok) {
      expect(leavePending.errorCode).toBe("NON_ZERO_BALANCE_OR_PENDING");
    }

    // Ani confirms 50k -> Budi is now Rp 0 with 0 pending -> Budi leaves safely!
    const { error: confErr } = await ani.rpc("confirm_settlement", {
      p_settlement_id: pend.settlementId,
    });
    expect(confErr).toBeNull();

    const budiLeave = await executeDeactivateOrLeaveMemberForUser(budi, budiId, {
      householdId: hhMainId,
      targetUserId: budiId,
    });
    expect(budiLeave.ok).toBe(true);
    if (budiLeave.ok) {
      expect(budiLeave.mode).toBe("left_self");
      expect(budiLeave.redirectTo).toBe(`/h/${hhBudiOtherId}?left=1`);
    }

    // Post-exit RLS lockout: Budi cannot read hhMainId or directory anymore
    const { data: budiSeeHh } = await budi
      .from("households")
      .select("id")
      .eq("id", hhMainId);
    expect(budiSeeHh).toEqual([]);
    const budiDir = await rpcGetHouseholdMemberDirectory(budi, hhMainId);
    expect(budiDir.data).toBeNull();
    expect(budiDir.error?.message).toContain("FORBIDDEN_NOT_MEMBER");

    // Budi remains visible as inactive in Ani's view with left_at populated and masked PII
    const { data: budiRow } = await ani
      .from("household_members")
      .select("status, left_at")
      .eq("household_id", hhMainId)
      .eq("user_id", budiId)
      .single();
    expect(budiRow?.status).toBe("inactive");
    expect(budiRow?.left_at).toBeTruthy();

    const aniDir = await rpcGetHouseholdMemberDirectory(ani, hhMainId);
    const budiDirEntry = aniDir.data?.find((m) => m.userId === budiId);
    expect(budiDirEntry?.status).toBe("inactive");
    expect(budiDirEntry?.phone).toBeNull();
    expect(budiDirEntry?.paymentInfo).toBeNull();

    // Admin Ani soft-deactivates Cici (Rp 0 balance, no pending)
    const ciciDeact = await executeDeactivateOrLeaveMemberForUser(ani, aniId, {
      householdId: hhMainId,
      targetUserId: ciciId,
    });
    expect(ciciDeact.ok).toBe(true);
    if (ciciDeact.ok) {
      expect(ciciDeact.mode).toBe("deactivated_other");
      expect(ciciDeact.redirectTo).toBeNull();
    }

    // Ledger invariant SUM(confirmed_balance) === 0n remains intact
    const balRes = await queryHouseholdMemberBalances(ani, hhMainId);
    expect(balRes.error).toBeNull();
    const sumConf = balRes.data!.reduce((acc, r) => acc + r.confirmedBalance, 0n);
    expect(sumConf).toBe(0n);

    // Phase 2D invitation create/revoke regression check
    const rawCode = `KM-${randomBytes(4).toString("hex").toUpperCase()}`;
    const rawToken = randomBytes(24).toString("base64url");
    const invCreated = await rpcCreateHouseholdInvitation(ani, {
      householdId: hhMainId,
      codeHash: sha256Hex(rawCode),
      codeHint: `${rawCode.slice(0, 5)}-••`,
      tokenHash: sha256Hex(rawToken),
      role: "member",
      expiresInHours: 24,
    });
    expect(invCreated.error).toBeNull();
    const invRevoked = await rpcRevokeHouseholdInvitation(
      ani,
      hhMainId,
      invCreated.data!.invitationId
    );
    expect(invRevoked.error).toBeNull();
    expect(invRevoked.data?.status).toBe("revoked");
  });
});
