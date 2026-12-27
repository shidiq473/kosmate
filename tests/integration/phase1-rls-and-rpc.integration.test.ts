/**
 * Integration test suite Phase 1 terhadap instance Supabase lokal/staging nyata.
 * Prasyarat sebelum menjalankan `npm.cmd run test:integration`:
 * jalankan `supabase/seed.sql` pada database lokal/staging (jangan di produksi)
 * agar 5 akun uji `sec-*@kosmate.test` tersedia.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/types/database.types";
import { calculateExpenseShares, getTodayDateInTimezone } from "@/domain";
import {
  queryHouseholdMemberBalances,
  rpcCompleteChoreAndScheduleNext,
  rpcGetHouseholdMemberDirectory,
  serializeSharesForExpenseRpc,
} from "@/lib/supabase/rpc";

function loadEnvLocal(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), ".env.local");
  const content = readFileSync(envPath, "utf8");
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    result[key] = val;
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
    throw new Error(`Login gagal untuk ${email}: ${error?.message ?? "unknown"}`);
  }
  return { client, userId: data.user.id };
}

function assertErrorContains(
  err: { message?: string; code?: string } | null,
  expected: string
) {
  expect(err, `Seharusnya gagal dengan "${expected}", namun tidak ada error`).not.toBeNull();
  const combined = `${err?.code ?? ""} ${err?.message ?? ""}`;
  expect(combined).toContain(expected);
}

describe("Phase 1 — Live Supabase RLS, 14 RPC & Financial Concurrency Integration Suite", () => {
  let supabaseUrl = "";
  let anonKey = "";
  let anonClient: SupabaseClient<Database>;

  let ani: SupabaseClient<Database>; // Admin Kos 1
  let budi: SupabaseClient<Database>; // Member Kos 1
  let cici: SupabaseClient<Database>; // Member 2 Kos 1
  let dodi: SupabaseClient<Database>; // Ex-Member Kos 1 (will join then deactivate)
  let eka: SupabaseClient<Database>; // Admin Kos 2

  let aniId = "";
  let budiId = "";
  let ciciId = "";
  let dodiId = "";
  let ekaId = "";

  let kos1Id = "";
  let kos2Id = "";
  let todayWib = "";

  beforeAll(async () => {
    const env = loadEnvLocal();
    supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    expect(supabaseUrl).toMatch(/^https:\/\//);
    expect(anonKey.length).toBeGreaterThan(10);

    anonClient = makeClient(supabaseUrl, anonKey);
    const [a, b, c, d, e] = await Promise.all([
      signInTestUser(supabaseUrl, anonKey, "sec-admin-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-member-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-member2-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-exmember-kos1@kosmate.test"),
      signInTestUser(supabaseUrl, anonKey, "sec-admin-kos2@kosmate.test"),
    ]);

    ani = a.client; aniId = a.userId;
    budi = b.client; budiId = b.userId;
    cici = c.client; ciciId = c.userId;
    dodi = d.client; dodiId = d.userId;
    eka = e.client; ekaId = e.userId;

    todayWib = getTodayDateInTimezone("Asia/Jakarta");

    // Set privacy settings for SEC-13 verification
    await ani
      .from("profile_sensitive_details")
      .update({
        phone: "081234567890",
        payment_info: "BCA 1234567890 a.n. Ani",
        phone_visibility: "private",
        payment_info_visibility: "counterparties_only",
      })
      .eq("user_id", aniId);

    // Create Kos 1 (Ani admin) & Kos 2 (Eka admin)
    const { data: hh1, error: hh1Err } = await ani.rpc("create_household_with_admin", {
      p_name: "KosMelati Phase1 Test",
      p_description: "Integration test household 1",
      p_address: "Jl. Test No. 1",
      p_timezone: "Asia/Jakarta",
    });
    expect(hh1Err).toBeNull();
    kos1Id = hh1![0]!.household_id;

    const { data: hh2, error: hh2Err } = await eka.rpc("create_household_with_admin", {
      p_name: "KosMawar Phase1 Test",
      p_timezone: "Asia/Jakarta",
    });
    expect(hh2Err).toBeNull();
    kos2Id = hh2![0]!.household_id;
    expect(kos2Id).not.toBe(kos1Id);
  });

  async function inviteAndJoin(
    adminClient: SupabaseClient<Database>,
    householdId: string,
    joinerClient: SupabaseClient<Database>,
    opts?: { invitedEmail?: string | null; maxUses?: number }
  ) {
    const rawCode = `KM-${randomBytes(4).toString("hex").toUpperCase()}`;
    const rawToken = randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

    const { error: invErr } = await adminClient.from("household_invitations").insert({
      household_id: householdId,
      code_hash: sha256Hex(rawCode),
      code_hint: `${rawCode.slice(0, 5)}-••`,
      token_hash: sha256Hex(rawToken),
      invited_email: opts?.invitedEmail ?? null,
      role: "member",
      status: "pending",
      max_uses: opts?.maxUses ?? 1,
      created_by: (await adminClient.auth.getUser()).data.user!.id,
      expires_at: expiresAt,
    });
    expect(invErr).toBeNull();

    return {
      rawCode,
      rawToken,
      acceptWith: async (client: SupabaseClient<Database>) =>
        client.rpc("accept_household_invitation", {
          p_token_hash: sha256Hex(rawToken),
        }),
      rawAccept: () =>
        joinerClient.rpc("accept_household_invitation", {
          p_code_hash: sha256Hex(rawCode),
        }),
    };
  }

  async function createNewTestHousehold(
    owner: SupabaseClient<Database>,
    label: string,
    members: { client: SupabaseClient<Database>; id: string }[]
  ): Promise<string> {
    const { data, error } = await owner.rpc("create_household_with_admin", {
      p_name: label,
      p_timezone: "Asia/Jakarta",
    });
    expect(error).toBeNull();
    const hhId = data![0]!.household_id;

    for (const m of members) {
      const inv = await inviteAndJoin(owner, hhId, m.client);
      const { error: jErr } = await inv.rawAccept();
      expect(jErr).toBeNull();
    }
    return hhId;
  }

  async function readBalances(client: SupabaseClient<Database>, hhId: string) {
    const { data, error } = await client
      .from("household_member_balances")
      .select("*")
      .eq("household_id", hhId);
    expect(error).toBeNull();
    const rows = data ?? [];
    const byUser = new Map(rows.map((r) => [r.user_id!, r]));
    const sumConfirmed = rows.reduce((acc, r) => acc + BigInt(r.confirmed_balance ?? 0), 0n);
    const sumProjected = rows.reduce((acc, r) => acc + BigInt(r.projected_balance ?? 0), 0n);
    expect(sumConfirmed).toBe(0n);
    expect(sumProjected).toBe(0n);
    return { rows, byUser };
  }

  it("SEC-14 & Invitation onboarding: rejects mismatched invited_email and admits valid members", async () => {
    const invRestricted = await inviteAndJoin(ani, kos1Id, budi, {
      invitedEmail: "sec-member-kos1@kosmate.test",
    });
    // Cici tries accepting Budi's email-locked invite -> FORBIDDEN_EMAIL_MISMATCH
    const { error: mismatchErr } = await invRestricted.acceptWith(cici);
    assertErrorContains(mismatchErr, "FORBIDDEN_EMAIL_MISMATCH");

    // Budi accepts successfully
    const { data: budiJoin, error: budiJoinErr } = await invRestricted.rawAccept();
    expect(budiJoinErr).toBeNull();
    expect(budiJoin![0]!.household_id).toBe(kos1Id);

    // Join Cici & Dodi into Kos 1
    const invCici = await inviteAndJoin(ani, kos1Id, cici);
    expect((await invCici.rawAccept()).error).toBeNull();
    const invDodi = await inviteAndJoin(ani, kos1Id, dodi);
    expect((await invDodi.rawAccept()).error).toBeNull();
  });

  it("SEC-01 & SEC-15: blocks anon access and blocks HTTP calls to private schema RPCs", async () => {
    const { error: tblErr } = await anonClient.from("households").select("*");
    assertErrorContains(tblErr, "42501");

    const { error: rpcErr } = await anonClient.rpc("get_household_member_directory", {
      p_household_id: kos1Id,
    });
    assertErrorContains(rpcErr, "42501");

    // SEC-15: private schema must NOT be exposed over PostgREST HTTP API
    const privateRes = await fetch(`${supabaseUrl}/rest/v1/rpc/is_household_member`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${(await ani.auth.getSession()).data.session!.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_household_id: kos1Id }),
    });
    expect([404, 403]).toContain(privateRes.status);

    const maxRes = await fetch(`${supabaseUrl}/rest/v1/rpc/max_transaction_amount_idr`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${(await ani.auth.getSession()).data.session!.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect([404, 403]).toContain(maxRes.status);
  });

  it("SEC-05, SEC-06, SEC-07, SEC-11: blocks direct privileged table writes and sensitive detail leaks", async () => {
    // SEC-05: member cannot self-promote via direct UPDATE
    const { error: roleErr } = await budi
      .from("household_members")
      .update({ role: "admin" })
      .eq("household_id", kos1Id)
      .eq("user_id", budiId);
    assertErrorContains(roleErr, "42501");

    // SEC-06: direct INSERT on financial & audit tables blocked
    const { error: expInsErr } = await budi.from("expenses").insert({
      household_id: kos1Id,
      title: "Fake Direct Expense",
      category: "other",
      amount: 10000,
      paid_by: budiId,
      split_method: "equal",
      expense_date: todayWib,
      root_expense_id: randomUUID(),
      created_by: budiId,
    });
    assertErrorContains(expInsErr, "42501");

    const { error: auditInsErr } = await budi.from("audit_logs").insert({
      household_id: kos1Id,
      actor_id: budiId,
      action: "fake.action",
      entity_type: "expense",
      entity_id: randomUUID(),
    });
    assertErrorContains(auditInsErr, "42501");

    // SEC-07: admin cannot DELETE permanently from expenses/settlements/invitations
    const { error: delExpErr } = await ani.from("expenses").delete().eq("household_id", kos1Id);
    assertErrorContains(delExpErr, "42501");
    const { error: delSetErr } = await ani.from("settlements").delete().eq("household_id", kos1Id);
    assertErrorContains(delSetErr, "42501");
    const { error: delInvErr } = await ani
      .from("household_invitations")
      .delete()
      .eq("household_id", kos1Id);
    assertErrorContains(delInvErr, "42501");

    // SEC-11: co-member cannot read another user's profile_sensitive_details directly
    const { data: leakedPsd, error: psdErr } = await budi
      .from("profile_sensitive_details")
      .select("*")
      .eq("user_id", aniId);
    expect(psdErr).toBeNull();
    expect(leakedPsd).toEqual([]);
  });

  it("SEC-02, SEC-03, SEC-04, SEC-08, SEC-09, SEC-10, SEC-12, SEC-13: enforces tenant isolation, actor checks, and masking", async () => {
    // Seed 1 expense in Kos 1 paid by Ani Rp 300.000 (Ani/Budi/Cici each 100.000; Dodi stays Rp 0)
    const { data: exp1, error: exp1Err } = await ani.rpc("create_expense_with_shares", {
      p_household_id: kos1Id,
      p_title: "Listrik Kos 1 v1",
      p_category: "utilities",
      p_amount: 300_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "Initial bill",
      p_shares: [
        { user_id: aniId, share_amount: "100000" },
        { user_id: budiId, share_amount: "100000" },
        { user_id: ciciId, share_amount: "100000" },
      ],
    });
    expect(exp1Err).toBeNull();
    const exp1Id = exp1![0]!.expense_id;

    // SEC-02: Eka (Kos 2) reads 0 rows across Kos 1 tables & balance view (and vice versa)
    const { data: ekaHh, error: ekaHhErr } = await eka
      .from("households")
      .select("id")
      .eq("id", kos1Id);
    expect(ekaHhErr).toBeNull();
    expect(ekaHh).toEqual([]);

    const { data: aniCrossHh, error: aniCrossHhErr } = await ani
      .from("households")
      .select("id")
      .eq("id", kos2Id);
    expect(aniCrossHhErr).toBeNull();
    expect(aniCrossHh).toEqual([]);

    for (const table of [
      "expenses",
      "expense_shares",
      "settlements",
      "chores",
      "chore_assignments",
      "audit_logs",
    ] as const) {
      const { data, error } = await eka.from(table).select("id").eq("household_id", kos1Id);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
    const { data: ekaBalances, error: ekaBalErr } = await eka
      .from("household_member_balances")
      .select("user_id")
      .eq("household_id", kos1Id);
    expect(ekaBalErr).toBeNull();
    expect(ekaBalances).toEqual([]);

    // SEC-03 & SEC-04: Eka calling Kos 1 RPCs gets FORBIDDEN_NOT_MEMBER
    assertErrorContains(
      (await eka.rpc("get_household_member_directory", { p_household_id: kos1Id })).error,
      "FORBIDDEN_NOT_MEMBER"
    );
    assertErrorContains(
      (
        await eka.rpc("create_expense_with_shares", {
          p_household_id: kos1Id,
          p_title: "Cross Tenant Attack",
          p_category: "other",
          p_amount: 1000,
          p_paid_by: ekaId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [{ user_id: ekaId, share_amount: "1000" }],
        })
      ).error,
      "FORBIDDEN_NOT_MEMBER"
    );
    assertErrorContains(
      (await eka.rpc("void_expense", { p_expense_id: exp1Id, p_reason: "cross tenant" })).error,
      "FORBIDDEN_NOT_MEMBER"
    );
    assertErrorContains(
      (
        await eka.rpc("update_household_member_role", {
          p_household_id: kos1Id,
          p_target_user_id: budiId,
          p_new_role: "admin",
        })
      ).error,
      "FORBIDDEN_NOT_MEMBER"
    );

    // SEC-08: Budi (non-owner member) cannot void or amend Ani's expense
    assertErrorContains(
      (await budi.rpc("void_expense", { p_expense_id: exp1Id, p_reason: "unauthorized void" }))
        .error,
      "FORBIDDEN_NOT_OWNER_OR_ADMIN"
    );

    // SEC-09: Cici cannot record settlement between Budi -> Ani
    assertErrorContains(
      (
        await cici.rpc("record_settlement", {
          p_household_id: kos1Id,
          p_payer_id: budiId,
          p_payee_id: aniId,
          p_amount: 50_000,
          p_payment_date: todayWib,
          p_payment_method: "transfer",
          p_notes: "proxy attempt",
          p_idempotency_key: randomUUID(),
        })
      ).error,
      "FORBIDDEN_ACTOR"
    );

    // SEC-13: Directory privacy masking (Ani phone=private, payment_info=counterparties_only)
    const { data: budiViewDir } = await budi.rpc("get_household_member_directory", {
      p_household_id: kos1Id,
    });
    const aniFromBudi = budiViewDir!.find((m) => m.user_id === aniId)!;
    expect(aniFromBudi.phone).toBeNull();
    expect(aniFromBudi.payment_info).toBe("BCA 1234567890 a.n. Ani"); // Budi owes Ani

    const { data: dodiViewDir } = await dodi.rpc("get_household_member_directory", {
      p_household_id: kos1Id,
    });
    const aniFromDodi = dodiViewDir!.find((m) => m.user_id === aniId)!;
    expect(aniFromDodi.phone).toBeNull();
    expect(aniFromDodi.payment_info).toBeNull(); // Dodi has Rp 0 balance (not counterparty)

    // Deactivate Dodi (balance = 0) & verify SEC-12
    const { error: deactErr } = await dodi.rpc("deactivate_or_leave_member", {
      p_household_id: kos1Id,
      p_target_user_id: dodiId,
    });
    expect(deactErr).toBeNull();
    assertErrorContains(
      (await dodi.rpc("get_household_member_directory", { p_household_id: kos1Id })).error,
      "FORBIDDEN_NOT_MEMBER"
    );

    // Cannot deactivate Budi while balance != 0
    assertErrorContains(
      (
        await ani.rpc("deactivate_or_leave_member", {
          p_household_id: kos1Id,
          p_target_user_id: budiId,
        })
      ).error,
      "NON_ZERO_BALANCE_OR_PENDING"
    );

    // Cannot demote the last admin (Ani)
    assertErrorContains(
      (
        await ani.rpc("update_household_member_role", {
          p_household_id: kos1Id,
          p_target_user_id: aniId,
          p_new_role: "member",
        })
      ).error,
      "LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE"
    );

    // SEC-10: Budi records pending settlement, tries self-confirming -> FORBIDDEN_NOT_PAYEE_OR_ADMIN
    const { data: setPending, error: setErr } = await budi.rpc("record_settlement", {
      p_household_id: kos1Id,
      p_payer_id: budiId,
      p_payee_id: aniId,
      p_amount: 100_000,
      p_payment_date: todayWib,
      p_payment_method: "transfer",
      p_notes: "bayar listrik",
      p_idempotency_key: randomUUID(),
    });
    expect(setErr).toBeNull();
    expect(setPending![0]!.status).toBe("pending");
    const pendingId = setPending![0]!.settlement_id;

    assertErrorContains(
      (await budi.rpc("confirm_settlement", { p_settlement_id: pendingId })).error,
      "FORBIDDEN_NOT_PAYEE_OR_ADMIN"
    );

    // SEC-18 & FIN-13: Remind rate limiting & escalation (without dropping reservation)
    assertErrorContains(
      (
        await cici.rpc("remind_or_escalate_pending_settlement", {
          p_settlement_id: pendingId,
          p_action: "remind",
        })
      ).error,
      "FORBIDDEN_ACTOR"
    );
    expect(
      (
        await budi.rpc("remind_or_escalate_pending_settlement", {
          p_settlement_id: pendingId,
          p_action: "remind",
        })
      ).error
    ).toBeNull();
    assertErrorContains(
      (
        await budi.rpc("remind_or_escalate_pending_settlement", {
          p_settlement_id: pendingId,
          p_action: "remind",
        })
      ).error,
      "REMIND_RATE_LIMITED"
    );
    expect(
      (
        await budi.rpc("remind_or_escalate_pending_settlement", {
          p_settlement_id: pendingId,
          p_action: "escalate",
          p_note: "Sudah lewat 72 jam mohon dicek admin",
        })
      ).error
    ).toBeNull();

    // Reservation must still be intact
    const balDuringPending = await readBalances(ani, kos1Id);
    expect(balDuringPending.byUser.get(budiId)!.pending_out).toBe(100_000);
    expect(balDuringPending.byUser.get(budiId)!.available_debt_to_settle).toBe(0);

    // FIN-10: void_expense blocked while pending reservation relies on it
    assertErrorContains(
      (await ani.rpc("void_expense", { p_expense_id: exp1Id, p_reason: "coba void" })).error,
      "PENDING_SETTLEMENT_CONFLICT"
    );

    // Ani confirms Budi's pending settlement -> completed
    const { data: confirmed, error: confErr } = await ani.rpc("confirm_settlement", {
      p_settlement_id: pendingId,
    });
    expect(confErr).toBeNull();
    expect(confirmed![0]!.status).toBe("completed");

    // FIN-09: amend_expense_with_shares v1 (300k) -> v2 (240k) after completed settlement
    const { data: amended, error: amendErr } = await ani.rpc("amend_expense_with_shares", {
      p_expense_id: exp1Id,
      p_title: "Listrik Kos 1 v2",
      p_category: "utilities",
      p_amount: 240_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "Koreksi meteran",
      p_amend_reason: "Nominal tagihan PLN turun",
      p_shares: [
        { user_id: aniId, share_amount: "80000" },
        { user_id: budiId, share_amount: "80000" },
        { user_id: ciciId, share_amount: "80000" },
      ],
    });
    expect(amendErr).toBeNull();
    expect(amended![0]!.version).toBe(2);

    const balAfterAmend = await readBalances(ani, kos1Id);
    expect(balAfterAmend.byUser.get(aniId)!.confirmed_balance).toBe(60_000);
    expect(balAfterAmend.byUser.get(budiId)!.confirmed_balance).toBe(20_000);
    expect(balAfterAmend.byUser.get(ciciId)!.confirmed_balance).toBe(-80_000);

    // FIN-12: reverse completed settlement once, reject second reversal
    const revKey = randomUUID();
    const { data: rev, error: revErr } = await ani.rpc("reverse_completed_settlement", {
      p_settlement_id: pendingId,
      p_reason: "Transfer batal dari bank",
      p_idempotency_key: revKey,
    });
    expect(revErr).toBeNull();
    expect(rev![0]!.reversal_settlement_id).toBeTruthy();

    assertErrorContains(
      (
        await ani.rpc("reverse_completed_settlement", {
          p_settlement_id: pendingId,
          p_reason: "Coba balik kedua kali",
          p_idempotency_key: randomUUID(),
        })
      ).error,
      "SETTLEMENT_ALREADY_REVERSED"
    );
    const balAfterRev = await readBalances(ani, kos1Id);
    expect(balAfterRev.byUser.get(aniId)!.confirmed_balance).toBe(160_000);
    expect(balAfterRev.byUser.get(budiId)!.confirmed_balance).toBe(-80_000);
    expect(balAfterRev.byUser.get(ciciId)!.confirmed_balance).toBe(-80_000);
  });

  it("FIN-06, FIN-07 & Chore RPC: enforces Rp 50M cap, future date guard, and recurring chore scheduling by non-admin", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos Cap & Chore Test", [
      { client: budi, id: budiId },
    ]);

    // Over Rp 50.000.000 rejected
    assertErrorContains(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Terlalu Besar",
          p_category: "rent",
          p_amount: 50_000_001,
          p_paid_by: aniId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [{ user_id: budiId, share_amount: "50000001" }],
        })
      ).error,
      "AMOUNT_OUT_OF_RANGE"
    );

    // Date > today + 1 day rejected
    assertErrorContains(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Tanggal Masa Depan",
          p_category: "other",
          p_amount: 10_000,
          p_paid_by: aniId,
          p_split_method: "equal",
          p_expense_date: "2099-01-01",
          p_notes: "",
          p_shares: [{ user_id: budiId, share_amount: "10000" }],
        })
      ).error,
      "ACCOUNTING_DATE_TOO_FAR_IN_FUTURE"
    );

    // Exact Rp 50.000.000 accepted
    const { error: maxOkErr } = await ani.rpc("create_expense_with_shares", {
      p_household_id: hhId,
      p_title: "Sewa Tahunan Maks",
      p_category: "rent",
      p_amount: 50_000_000,
      p_paid_by: aniId,
      p_split_method: "percentage",
      p_expense_date: todayWib,
      p_notes: "",
      p_shares: [
        { user_id: aniId, share_amount: "25000000", percentage_bps: 5000 },
        { user_id: budiId, share_amount: "25000000", percentage_bps: 5000 },
      ],
    });
    expect(maxOkErr).toBeNull();

    // Chore RPC #6: non-admin assigned member completes weekly chore & schedules next cycle
    const { data: chore, error: chErr } = await ani
      .from("chores")
      .insert({
        household_id: hhId,
        title: "Buang Sampah",
        frequency: "weekly",
        is_active: true,
        created_by: aniId,
      })
      .select("id")
      .single();
    expect(chErr).toBeNull();

    const { data: assign, error: asErr } = await ani
      .from("chore_assignments")
      .insert({
        household_id: hhId,
        chore_id: chore!.id,
        assigned_to: budiId,
        scheduled_date: todayWib,
        due_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        status: "pending",
      })
      .select("id")
      .single();
    expect(asErr).toBeNull();

    const { data: done, error: doneErr } = await budi.rpc("complete_chore_and_schedule_next", {
      p_assignment_id: assign!.id,
      p_notes: "Sudah dibuang",
    });
    expect(doneErr).toBeNull();
    expect(done![0]!.completed_assignment_id).toBe(assign!.id);
    expect(done![0]!.next_assignment_id).toBeTruthy();

    // Calling complete again must fail
    assertErrorContains(
      (await budi.rpc("complete_chore_and_schedule_next", { p_assignment_id: assign!.id })).error,
      "CHORE_ALREADY_COMPLETED"
    );
  });

  it("FIN-11 / SEC-16: two concurrent record_settlement calls cannot over-reserve the same balance", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos Concurrency Settlement", [
      { client: budi, id: budiId },
    ]);

    await ani.rpc("create_expense_with_shares", {
      p_household_id: hhId,
      p_title: "Galon & Gas",
      p_category: "gas_water",
      p_amount: 200_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "",
      p_shares: [
        { user_id: aniId, share_amount: "100000" },
        { user_id: budiId, share_amount: "100000" },
      ],
    });

    const [r1, r2] = await Promise.all([
      budi.rpc("record_settlement", {
        p_household_id: hhId,
        p_payer_id: budiId,
        p_payee_id: aniId,
        p_amount: 100_000,
        p_payment_date: todayWib,
        p_payment_method: "transfer",
        p_notes: "parallel-1",
        p_idempotency_key: randomUUID(),
      }),
      budi.rpc("record_settlement", {
        p_household_id: hhId,
        p_payer_id: budiId,
        p_payee_id: aniId,
        p_amount: 100_000,
        p_payment_date: todayWib,
        p_payment_method: "transfer",
        p_notes: "parallel-2",
        p_idempotency_key: randomUUID(),
      }),
    ]);

    const successes = [r1, r2].filter((r) => r.error === null);
    const failures = [r1, r2].filter((r) => r.error !== null);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    assertErrorContains(failures[0]!.error, "INSUFFICIENT_SETTLEABLE_BALANCE");

    const bal = await readBalances(ani, hhId);
    expect(bal.byUser.get(budiId)!.pending_out).toBe(100_000);
    expect(bal.byUser.get(budiId)!.available_debt_to_settle).toBe(0);
  });

  it("FIN-15, FIN-16, FIN-17: Conditional Blocking for create_expense_with_shares vs pending settlements", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos Conditional Blocking", [
      { client: budi, id: budiId },
      { client: cici, id: ciciId },
      { client: dodi, id: dodiId },
    ]);

    // Base: Ani pays 200k (Ani 100k, Budi 100k) -> Budi owes Ani 100k
    expect(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Base Wifi",
          p_category: "internet",
          p_amount: 200_000,
          p_paid_by: aniId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [
            { user_id: aniId, share_amount: "100000" },
            { user_id: budiId, share_amount: "100000" },
          ],
        })
      ).error
    ).toBeNull();

    // Budi reserves pending Rp 60.000 -> Ani (available debt = Rp 40.000)
    expect(
      (
        await budi.rpc("record_settlement", {
          p_household_id: hhId,
          p_payer_id: budiId,
          p_payee_id: aniId,
          p_amount: 60_000,
          p_payment_date: todayWib,
          p_payment_method: "transfer",
          p_notes: "cicilan 1",
          p_idempotency_key: randomUUID(),
        })
      ).error
    ).toBeNull();

    // FIN-15: Unrelated expense Cici/Dodi succeeds
    expect(
      (
        await cici.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Makan Cici Dodi",
          p_category: "groceries",
          p_amount: 120_000,
          p_paid_by: ciciId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [
            { user_id: ciciId, share_amount: "60000" },
            { user_id: dodiId, share_amount: "60000" },
          ],
        })
      ).error
    ).toBeNull();

    // FIN-16: Budi pays 80k split Ani/Budi -> Budi debt drops 100k -> 60k (still >= 60k pending!) -> SUCCEEDS
    expect(
      (
        await budi.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Sabun Bersama",
          p_category: "cleaning",
          p_amount: 80_000,
          p_paid_by: budiId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [
            { user_id: aniId, share_amount: "40000" },
            { user_id: budiId, share_amount: "40000" },
          ],
        })
      ).error
    ).toBeNull();

    // FIN-17a: Exceeding by Rp 1 must fail PENDING_SETTLEMENT_CONFLICT
    assertErrorContains(
      (
        await budi.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Lebih 1 Rupiah",
          p_category: "other",
          p_amount: 1,
          p_paid_by: budiId,
          p_split_method: "custom",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [{ user_id: aniId, share_amount: "1" }],
        })
      ).error,
      "PENDING_SETTLEMENT_CONFLICT"
    );

    // FIN-17b: Polarity flip must fail PENDING_SETTLEMENT_CONFLICT & leave pending untouched
    assertErrorContains(
      (
        await budi.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Balik Polaritas",
          p_category: "maintenance",
          p_amount: 200_000,
          p_paid_by: budiId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [
            { user_id: aniId, share_amount: "100000" },
            { user_id: budiId, share_amount: "100000" },
          ],
        })
      ).error,
      "PENDING_SETTLEMENT_CONFLICT"
    );

    const bal = await readBalances(ani, hhId);
    expect(bal.byUser.get(budiId)!.confirmed_balance).toBe(-60_000);
    expect(bal.byUser.get(budiId)!.pending_out).toBe(60_000);
    expect(bal.byUser.get(aniId)!.confirmed_balance).toBe(60_000);
    expect(bal.byUser.get(aniId)!.pending_in).toBe(60_000);
  });

  it("FIN-18: concurrent create_expense_with_shares || record_settlement serializes cleanly", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos FIN-18 Concurrent", [
      { client: budi, id: budiId },
    ]);

    await ani.rpc("create_expense_with_shares", {
      p_household_id: hhId,
      p_title: "Base 200k",
      p_category: "utilities",
      p_amount: 200_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "",
      p_shares: [
        { user_id: aniId, share_amount: "100000" },
        { user_id: budiId, share_amount: "100000" },
      ],
    });

    const [expRes, setRes] = await Promise.all([
      budi.rpc("create_expense_with_shares", {
        p_household_id: hhId,
        p_title: "Concurrent Flip",
        p_category: "maintenance",
        p_amount: 200_000,
        p_paid_by: budiId,
        p_split_method: "equal",
        p_expense_date: todayWib,
        p_notes: "",
        p_shares: [
          { user_id: aniId, share_amount: "100000" },
          { user_id: budiId, share_amount: "100000" },
        ],
      }),
      budi.rpc("record_settlement", {
        p_household_id: hhId,
        p_payer_id: budiId,
        p_payee_id: aniId,
        p_amount: 100_000,
        p_payment_date: todayWib,
        p_payment_method: "transfer",
        p_notes: "concurrent settle",
        p_idempotency_key: randomUUID(),
      }),
    ]);

    // Exactly one wins under the household advisory lock; the other gets a clean domain error
    const okCount = [expRes, setRes].filter((r) => r.error === null).length;
    expect(okCount).toBe(1);
    if (expRes.error !== null) {
      assertErrorContains(expRes.error, "PENDING_SETTLEMENT_CONFLICT");
    } else {
      assertErrorContains(setRes.error, "INSUFFICIENT_SETTLEABLE_BALANCE");
    }

    const { rows } = await readBalances(ani, hhId);
    for (const r of rows) {
      const conf = BigInt(r.confirmed_balance ?? 0);
      expect(BigInt(r.pending_out ?? 0) <= (conf < 0n ? -conf : 0n)).toBe(true);
      expect(BigInt(r.pending_in ?? 0) <= (conf > 0n ? conf : 0n)).toBe(true);
    }
  });

  it("FIN-19: concurrent create_expense_with_shares || confirm_settlement serializes cleanly", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos FIN-19 Concurrent", [
      { client: budi, id: budiId },
    ]);

    await ani.rpc("create_expense_with_shares", {
      p_household_id: hhId,
      p_title: "Base 200k",
      p_category: "utilities",
      p_amount: 200_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "",
      p_shares: [
        { user_id: aniId, share_amount: "100000" },
        { user_id: budiId, share_amount: "100000" },
      ],
    });

    const { data: pend } = await budi.rpc("record_settlement", {
      p_household_id: hhId,
      p_payer_id: budiId,
      p_payee_id: aniId,
      p_amount: 100_000,
      p_payment_date: todayWib,
      p_payment_method: "transfer",
      p_notes: "to confirm",
      p_idempotency_key: randomUUID(),
    });
    const pendingId = pend![0]!.settlement_id;

    const [expRes, confRes] = await Promise.all([
      budi.rpc("create_expense_with_shares", {
        p_household_id: hhId,
        p_title: "Concurrent With Confirm",
        p_category: "groceries",
        p_amount: 200_000,
        p_paid_by: budiId,
        p_split_method: "equal",
        p_expense_date: todayWib,
        p_notes: "",
        p_shares: [
          { user_id: aniId, share_amount: "100000" },
          { user_id: budiId, share_amount: "100000" },
        ],
      }),
      ani.rpc("confirm_settlement", { p_settlement_id: pendingId }),
    ]);

    // Confirm always succeeds; expense succeeds IFF confirm grabbed the lock first
    expect(confRes.error).toBeNull();
    const { rows, byUser } = await readBalances(ani, hhId);
    if (expRes.error === null) {
      expect(byUser.get(aniId)!.confirmed_balance).toBe(-100_000);
      expect(byUser.get(budiId)!.confirmed_balance).toBe(100_000);
    } else {
      assertErrorContains(expRes.error, "PENDING_SETTLEMENT_CONFLICT");
      expect(byUser.get(aniId)!.confirmed_balance).toBe(0);
      expect(byUser.get(budiId)!.confirmed_balance).toBe(0);
    }
    for (const r of rows) {
      expect(r.pending_out).toBe(0);
      expect(r.pending_in).toBe(0);
    }
  });

  // =========================================================================
  // PHASE 1.1 AUDIT HARDENING TESTS (AUD-TEST-01 .. AUD-TEST-08)
  // =========================================================================

  it("AUD-TEST-01: cancel_pending_settlement (RPC #12) enforces actor/reason rules and releases reservation", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos AUD-01 Cancel Pending", [
      { client: budi, id: budiId },
      { client: cici, id: ciciId },
      { client: dodi, id: dodiId },
    ]);

    // Base: Budi pays 200k split Budi/Cici -> Cici owes Budi 100k (Ani is unrelated admin)
    expect(
      (
        await budi.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Base Cancel Test",
          p_category: "groceries",
          p_amount: 200_000,
          p_paid_by: budiId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: serializeSharesForExpenseRpc(
            calculateExpenseShares({
              method: "equal",
              totalAmount: 200_000n,
              participantIds: [budiId, ciciId],
            })
          ),
        })
      ).error
    ).toBeNull();

    // Case (a): payer cancels without reason -> succeeds & releases reservation
    const { data: p1 } = await cici.rpc("record_settlement", {
      p_household_id: hhId,
      p_payer_id: ciciId,
      p_payee_id: budiId,
      p_amount: 40_000,
      p_payment_date: todayWib,
      p_payment_method: "transfer",
      p_notes: "cancel by payer",
      p_idempotency_key: randomUUID(),
    });
    const p1Id = p1![0]!.settlement_id;

    // Third-party non-admin member (Dodi) rejected
    assertErrorContains(
      (await dodi.rpc("cancel_pending_settlement", { p_settlement_id: p1Id, p_reason: "ikut campur" })).error,
      "FORBIDDEN_ACTOR"
    );

    const { data: c1, error: c1Err } = await cici.rpc("cancel_pending_settlement", {
      p_settlement_id: p1Id,
    });
    expect(c1Err).toBeNull();
    expect(c1![0]!.status).toBe("cancelled");

    // Confirm & second cancel after 'cancelled' must fail
    assertErrorContains(
      (await budi.rpc("confirm_settlement", { p_settlement_id: p1Id })).error,
      "SETTLEMENT_NOT_PENDING"
    );
    assertErrorContains(
      (await cici.rpc("cancel_pending_settlement", { p_settlement_id: p1Id })).error,
      "SETTLEMENT_NOT_PENDING"
    );

    // Reservation released
    const balAfterC1 = await readBalances(ani, hhId);
    expect(balAfterC1.byUser.get(ciciId)!.pending_out).toBe(0);
    expect(balAfterC1.byUser.get(ciciId)!.available_debt_to_settle).toBe(100_000);

    // Case (b): payee cancels -> reason required
    const { data: p2 } = await cici.rpc("record_settlement", {
      p_household_id: hhId,
      p_payer_id: ciciId,
      p_payee_id: budiId,
      p_amount: 50_000,
      p_payment_date: todayWib,
      p_payment_method: "transfer",
      p_notes: "cancel by payee",
      p_idempotency_key: randomUUID(),
    });
    const p2Id = p2![0]!.settlement_id;

    assertErrorContains(
      (await budi.rpc("cancel_pending_settlement", { p_settlement_id: p2Id })).error,
      "REASON_REQUIRED"
    );
    const { data: c2, error: c2Err } = await budi.rpc("cancel_pending_settlement", {
      p_settlement_id: p2Id,
      p_reason: "Dana belum masuk rekening",
    });
    expect(c2Err).toBeNull();
    expect(c2![0]!.status).toBe("cancelled");

    // Case (c): admin (neither payer nor payee) cancels -> reason required
    const { data: p3 } = await cici.rpc("record_settlement", {
      p_household_id: hhId,
      p_payer_id: ciciId,
      p_payee_id: budiId,
      p_amount: 30_000,
      p_payment_date: todayWib,
      p_payment_method: "transfer",
      p_notes: "cancel by admin",
      p_idempotency_key: randomUUID(),
    });
    const p3Id = p3![0]!.settlement_id;

    assertErrorContains(
      (await ani.rpc("cancel_pending_settlement", { p_settlement_id: p3Id })).error,
      "REASON_REQUIRED"
    );
    const { data: c3, error: c3Err } = await ani.rpc("cancel_pending_settlement", {
      p_settlement_id: p3Id,
      p_reason: "Resolusi sengketa admin",
    });
    expect(c3Err).toBeNull();
    expect(c3![0]!.status).toBe("cancelled");

    // Verify audit logs recorded all 3 cancellations
    const { data: cancelLogs } = await ani
      .from("audit_logs")
      .select("action, entity_id")
      .eq("household_id", hhId)
      .eq("action", "settlement.cancelled");
    expect(cancelLogs).toHaveLength(3);
  });

  it("AUD-TEST-02: HIGH-01 blocks direct UPDATE on chore_assignments, forged insert, and cross-household moves", async () => {
    const hhA = await createNewTestHousehold(ani, "Kos AUD-02 A", [
      { client: budi, id: budiId },
    ]);
    // Budi is ALSO admin of household B to verify cross-household move prevention
    const { data: hhBData } = await budi.rpc("create_household_with_admin", {
      p_name: "Kos AUD-02 B",
      p_timezone: "Asia/Jakarta",
    });
    const hhB = hhBData![0]!.household_id;

    const { data: choreA } = await ani
      .from("chores")
      .insert({
        household_id: hhA,
        title: "Sapu Teras A",
        frequency: "weekly",
        is_active: true,
        created_by: aniId,
      })
      .select("id")
      .single();

    // Admin cannot insert pre-completed assignment with forged completed_by
    assertErrorContains(
      (
        await ani.from("chore_assignments").insert({
          household_id: hhA,
          chore_id: choreA!.id,
          assigned_to: budiId,
          scheduled_date: todayWib,
          due_at: new Date(Date.now() + 86_400_000).toISOString(),
          status: "completed",
          completed_at: new Date().toISOString(),
          completed_by: budiId,
        })
      ).error,
      "INVALID_INITIAL_CHORE_STATE"
    );

    // Cross-household chore_id FK rejected even when actor is admin of hhB
    assertErrorContains(
      (
        await budi.from("chore_assignments").insert({
          household_id: hhB,
          chore_id: choreA!.id,
          assigned_to: budiId,
          scheduled_date: todayWib,
          due_at: new Date(Date.now() + 86_400_000).toISOString(),
          status: "pending",
        })
      ).error,
      "23503"
    );

    // Valid pending assignment created by admin Ani
    const { data: assignA, error: asErr } = await ani
      .from("chore_assignments")
      .insert({
        household_id: hhA,
        chore_id: choreA!.id,
        assigned_to: budiId,
        scheduled_date: todayWib,
        due_at: new Date(Date.now() + 86_400_000).toISOString(),
        status: "pending",
      })
      .select("id")
      .single();
    expect(asErr).toBeNull();

    // Direct UPDATE by member Budi (and even admin Ani!) is revoked (42501)
    assertErrorContains(
      (
        await budi
          .from("chore_assignments")
          .update({ scheduled_date: "2099-01-01" })
          .eq("id", assignA!.id)
      ).error,
      "42501"
    );
    assertErrorContains(
      (
        await budi
          .from("chore_assignments")
          .update({ household_id: hhB })
          .eq("id", assignA!.id)
      ).error,
      "42501"
    );
    assertErrorContains(
      (
        await ani
          .from("chore_assignments")
          .update({ status: "completed", completed_at: new Date().toISOString(), completed_by: budiId })
          .eq("id", assignA!.id)
      ).error,
      "42501"
    );

    // Legitimate completion via RPC #6 works seamlessly
    const rpcRes = await rpcCompleteChoreAndScheduleNext(budi, assignA!.id, "Berhasil via RPC");
    expect(rpcRes.error).toBeNull();
    expect(rpcRes.data!.completedAssignmentId).toBe(assignA!.id);
    expect(rpcRes.data!.nextAssignmentId).toBeTruthy();
  });

  it("AUD-TEST-03: HIGH-02 enforces DB-level equal, custom, and Hamilton percentage recalculation", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos AUD-03 Split Validation", [
      { client: budi, id: budiId },
      { client: cici, id: ciciId },
    ]);

    // Valid uneven equal: Rp 100.000 / 3 (33334, 33333, 33333 sorted user_id ASC)
    const validEq = serializeSharesForExpenseRpc(
      calculateExpenseShares({
        method: "equal",
        totalAmount: 100_000n,
        participantIds: [aniId, budiId, ciciId],
      })
    );
    const { data: eqCreated, error: eqErr } = await ani.rpc("create_expense_with_shares", {
      p_household_id: hhId,
      p_title: "Equal 100k/3 Valid",
      p_category: "utilities",
      p_amount: 100_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "",
      p_shares: validEq,
    });
    expect(eqErr).toBeNull();

    // Valid Rp 1 equal split across 3 members
    const validOneEq = serializeSharesForExpenseRpc(
      calculateExpenseShares({
        method: "equal",
        totalAmount: 1n,
        participantIds: [aniId, budiId, ciciId],
      })
    );
    expect(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Equal Rp 1 Valid",
          p_category: "other",
          p_amount: 1,
          p_paid_by: aniId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: validOneEq,
        })
      ).error
    ).toBeNull();

    // Spoofed equal (same SUM 100.000, unfair distribution) -> SHARE_CALCULATION_MISMATCH
    assertErrorContains(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Spoof Equal Unfair",
          p_category: "utilities",
          p_amount: 100_000,
          p_paid_by: aniId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [
            { user_id: aniId, share_amount: "0" },
            { user_id: budiId, share_amount: "50000" },
            { user_id: ciciId, share_amount: "50000" },
          ],
        })
      ).error,
      "SHARE_CALCULATION_MISMATCH"
    );

    // Spoofed equal remainder swapped (33333, 33334, 33333 instead of 33334, 33333, 33333)
    assertErrorContains(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Spoof Equal Remainder",
          p_category: "utilities",
          p_amount: 100_000,
          p_paid_by: aniId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [
            { user_id: aniId, share_amount: "33333" },
            { user_id: budiId, share_amount: "33334" },
            { user_id: ciciId, share_amount: "33333" },
          ],
        })
      ).error,
      "SHARE_CALCULATION_MISMATCH"
    );

    // Valid Hamilton percentage (Rp 10.000 at 3333/3333/3334 bps)
    const validPct = serializeSharesForExpenseRpc(
      calculateExpenseShares({
        method: "percentage",
        totalAmount: 10_000n,
        shares: [
          { userId: aniId, percentageBps: 3333n },
          { userId: budiId, percentageBps: 3333n },
          { userId: ciciId, percentageBps: 3334n },
        ],
      })
    );
    expect(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Pct Hamilton Valid",
          p_category: "groceries",
          p_amount: 10_000,
          p_paid_by: aniId,
          p_split_method: "percentage",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: validPct,
        })
      ).error
    ).toBeNull();

    // Valid Hamilton Rp 1 with 0 bps participant (must receive exact Rp 0)
    const validOnePct = serializeSharesForExpenseRpc(
      calculateExpenseShares({
        method: "percentage",
        totalAmount: 1n,
        shares: [
          { userId: aniId, percentageBps: 0n },
          { userId: budiId, percentageBps: 5000n },
          { userId: ciciId, percentageBps: 5000n },
        ],
      })
    );
    expect(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Pct Rp 1 Zero Bps",
          p_category: "other",
          p_amount: 1,
          p_paid_by: aniId,
          p_split_method: "percentage",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: validOnePct,
        })
      ).error
    ).toBeNull();

    // Spoofed percentage on create AND amend -> SHARE_CALCULATION_MISMATCH
    const spoofedPct = [
      { user_id: aniId, share_amount: "0", percentage_bps: 3333 },
      { user_id: budiId, share_amount: "5000", percentage_bps: 3333 },
      { user_id: ciciId, share_amount: "5000", percentage_bps: 3334 },
    ];
    assertErrorContains(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Spoof Pct Create",
          p_category: "other",
          p_amount: 10_000,
          p_paid_by: aniId,
          p_split_method: "percentage",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: spoofedPct,
        })
      ).error,
      "SHARE_CALCULATION_MISMATCH"
    );
    assertErrorContains(
      (
        await ani.rpc("amend_expense_with_shares", {
          p_expense_id: eqCreated![0]!.expense_id,
          p_title: "Spoof Pct Amend",
          p_category: "utilities",
          p_amount: 10_000,
          p_paid_by: aniId,
          p_split_method: "percentage",
          p_expense_date: todayWib,
          p_notes: "",
          p_amend_reason: "Coba spoofing amend",
          p_shares: spoofedPct,
        })
      ).error,
      "SHARE_CALCULATION_MISMATCH"
    );

    // Custom off by Rp 1 -> SHARE_SUM_MISMATCH
    assertErrorContains(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Custom Off By 1",
          p_category: "other",
          p_amount: 10_000,
          p_paid_by: aniId,
          p_split_method: "custom",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [
            { user_id: aniId, share_amount: "5000" },
            { user_id: budiId, share_amount: "5001" },
          ],
        })
      ).error,
      "SHARE_SUM_MISMATCH"
    );

    // percentage_bps supplied on equal/custom -> INVALID_SHARES_PAYLOAD
    assertErrorContains(
      (
        await ani.rpc("create_expense_with_shares", {
          p_household_id: hhId,
          p_title: "Stray BPS on Equal",
          p_category: "other",
          p_amount: 10_000,
          p_paid_by: aniId,
          p_split_method: "equal",
          p_expense_date: todayWib,
          p_notes: "",
          p_shares: [
            { user_id: aniId, share_amount: "5000", percentage_bps: 5000 },
            { user_id: budiId, share_amount: "5000", percentage_bps: 5000 },
          ],
        })
      ).error,
      "INVALID_SHARES_PAYLOAD"
    );
  });

  it("AUD-TEST-04: MEDIUM-02 validates IANA timezone and locks created_by on households", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos AUD-04 TZ Guard", []);

    assertErrorContains(
      (await ani.from("households").update({ timezone: "Mars/Olympus" }).eq("id", hhId)).error,
      "INVALID_TIMEZONE"
    );
    assertErrorContains(
      (await ani.from("households").update({ created_by: budiId }).eq("id", hhId)).error,
      "IMMUTABLE_HOUSEHOLD_IDENTITY"
    );

    const { error: okErr } = await ani
      .from("households")
      .update({ timezone: "Asia/Makassar" })
      .eq("id", hhId);
    expect(okErr).toBeNull();
  });

  it("AUD-TEST-05: MEDIUM-03 locks invitation hash/counters and terminal status transitions", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos AUD-05 Inv Guard", []);
    const rawCode = `KM-${randomBytes(4).toString("hex").toUpperCase()}`;
    const rawToken = randomBytes(24).toString("base64url");

    const { data: inv, error: insErr } = await ani
      .from("household_invitations")
      .insert({
        household_id: hhId,
        code_hash: sha256Hex(rawCode),
        code_hint: `${rawCode.slice(0, 5)}-••`,
        token_hash: sha256Hex(rawToken),
        role: "member",
        status: "pending",
        max_uses: 1,
        created_by: aniId,
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .select("id")
      .single();
    expect(insErr).toBeNull();

    // Tampering code_hash or max_uses blocked
    assertErrorContains(
      (
        await ani
          .from("household_invitations")
          .update({ status: "revoked", code_hash: sha256Hex("tampered") })
          .eq("id", inv!.id)
      ).error,
      "IMMUTABLE_INVITATION_FIELDS"
    );
    assertErrorContains(
      (
        await ani
          .from("household_invitations")
          .update({ status: "revoked", max_uses: 50 })
          .eq("id", inv!.id)
      ).error,
      "IMMUTABLE_INVITATION_FIELDS"
    );

    // Valid revocation populates revoked_by & revoked_at automatically
    const { data: revoked, error: revErr } = await ani
      .from("household_invitations")
      .update({ status: "revoked" })
      .eq("id", inv!.id)
      .select("status, revoked_by, revoked_at")
      .single();
    expect(revErr).toBeNull();
    expect(revoked!.status).toBe("revoked");
    expect(revoked!.revoked_by).toBe(aniId);
    expect(revoked!.revoked_at).toBeTruthy();

    // Reactivating revoked invitation back to pending must not modify any row (0 rows affected / rejected)
    const { data: reactivated } = await ani
      .from("household_invitations")
      .update({ status: "pending" })
      .eq("id", inv!.id)
      .select("id");
    expect(reactivated ?? []).toEqual([]);

    // Trying to accept revoked invitation fails
    assertErrorContains(
      (await budi.rpc("accept_household_invitation", { p_token_hash: sha256Hex(rawToken) })).error,
      "INVITATION_NOT_ACTIVE"
    );
  });

  it("AUD-TEST-06: record_settlement idempotency replay, conflict, and direct payee completion", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos AUD-06 Settlement Branches", [
      { client: budi, id: budiId },
    ]);

    await ani.rpc("create_expense_with_shares", {
      p_household_id: hhId,
      p_title: "Base 200k AUD-06",
      p_category: "utilities",
      p_amount: 200_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "",
      p_shares: serializeSharesForExpenseRpc(
        calculateExpenseShares({
          method: "equal",
          totalAmount: 200_000n,
          participantIds: [aniId, budiId],
        })
      ),
    });

    const idemKey = randomUUID();
    const first = await budi.rpc("record_settlement", {
      p_household_id: hhId,
      p_payer_id: budiId,
      p_payee_id: aniId,
      p_amount: 40_000,
      p_payment_date: todayWib,
      p_payment_method: "transfer",
      p_notes: "replay test",
      p_idempotency_key: idemKey,
    });
    expect(first.error).toBeNull();
    expect(first.data![0]!.replayed).toBe(false);

    // Replay with identical parameters returns same ID and replayed = true
    const replay = await budi.rpc("record_settlement", {
      p_household_id: hhId,
      p_payer_id: budiId,
      p_payee_id: aniId,
      p_amount: 40_000,
      p_payment_date: todayWib,
      p_payment_method: "transfer",
      p_notes: "replay test",
      p_idempotency_key: idemKey,
    });
    expect(replay.error).toBeNull();
    expect(replay.data![0]!.replayed).toBe(true);
    expect(replay.data![0]!.settlement_id).toBe(first.data![0]!.settlement_id);

    // Same idempotency_key with different amount rejected
    assertErrorContains(
      (
        await budi.rpc("record_settlement", {
          p_household_id: hhId,
          p_payer_id: budiId,
          p_payee_id: aniId,
          p_amount: 50_000,
          p_payment_date: todayWib,
          p_payment_method: "transfer",
          p_notes: "conflict",
          p_idempotency_key: idemKey,
        })
      ).error,
      "IDEMPOTENCY_KEY_CONFLICT"
    );

    // Direct recording by payee_id (Ani) immediately creates 'completed' settlement
    const direct = await ani.rpc("record_settlement", {
      p_household_id: hhId,
      p_payer_id: budiId,
      p_payee_id: aniId,
      p_amount: 60_000,
      p_payment_date: todayWib,
      p_payment_method: "cash",
      p_notes: "terima tunai",
      p_idempotency_key: randomUUID(),
    });
    expect(direct.error).toBeNull();
    expect(direct.data![0]!.status).toBe("completed");
    expect(direct.data![0]!.replayed).toBe(false);

    const bal = await readBalances(ani, hhId);
    expect(bal.byUser.get(budiId)!.confirmed_balance).toBe(-40_000);
    expect(bal.byUser.get(budiId)!.pending_out).toBe(40_000);
    expect(bal.byUser.get(budiId)!.projected_balance).toBe(0);
  });

  it("AUD-TEST-07: update_household_member_role positive multi-admin promotion/demotion & member guard", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos AUD-07 Roles", [
      { client: budi, id: budiId },
    ]);

    // Non-admin member cannot promote self
    assertErrorContains(
      (
        await budi.rpc("update_household_member_role", {
          p_household_id: hhId,
          p_target_user_id: budiId,
          p_new_role: "admin",
        })
      ).error,
      "FORBIDDEN_NOT_ADMIN"
    );

    // Admin promotes Budi -> admin
    const promo = await ani.rpc("update_household_member_role", {
      p_household_id: hhId,
      p_target_user_id: budiId,
      p_new_role: "admin",
    });
    expect(promo.error).toBeNull();
    expect(promo.data![0]!.role).toBe("admin");

    // With 2 active admins, Ani can demote herself to member
    const demo = await ani.rpc("update_household_member_role", {
      p_household_id: hhId,
      p_target_user_id: aniId,
      p_new_role: "member",
    });
    expect(demo.error).toBeNull();
    expect(demo.data![0]!.role).toBe("member");

    // Budi is now the last admin -> cannot demote himself
    assertErrorContains(
      (
        await budi.rpc("update_household_member_role", {
          p_household_id: hhId,
          p_target_user_id: budiId,
          p_new_role: "member",
        })
      ).error,
      "LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE"
    );
  });

  it("AUD-TEST-08: complete_chore_and_schedule_next inactive-assignee guard, once chore & typed wrappers (MEDIUM-04)", async () => {
    const hhId = await createNewTestHousehold(ani, "Kos AUD-08 Chore & Wrappers", [
      { client: dodi, id: dodiId },
    ]);

    // 'once' chore -> nextAssignmentId === null
    const { data: onceChore } = await ani
      .from("chores")
      .insert({
        household_id: hhId,
        title: "Bersihkan AC",
        frequency: "once",
        is_active: true,
        created_by: aniId,
      })
      .select("id")
      .single();
    const { data: onceAssign } = await ani
      .from("chore_assignments")
      .insert({
        household_id: hhId,
        chore_id: onceChore!.id,
        assigned_to: dodiId,
        scheduled_date: todayWib,
        due_at: new Date(Date.now() + 86_400_000).toISOString(),
        status: "pending",
      })
      .select("id")
      .single();

    // Cross-household user Eka blocked BEFORE row lock
    assertErrorContains(
      (await rpcCompleteChoreAndScheduleNext(eka, onceAssign!.id)).error,
      "FORBIDDEN_NOT_MEMBER"
    );

    const onceDone = await rpcCompleteChoreAndScheduleNext(dodi, onceAssign!.id);
    expect(onceDone.error).toBeNull();
    expect(onceDone.data!.nextAssignmentId).toBeNull();

    // Weekly chore assigned to Dodi, then Dodi deactivates -> admin completes -> NO next cycle created!
    const { data: weeklyChore } = await ani
      .from("chores")
      .insert({
        household_id: hhId,
        title: "Pel Lantai",
        frequency: "weekly",
        is_active: true,
        created_by: aniId,
      })
      .select("id")
      .single();
    const { data: weeklyAssign } = await ani
      .from("chore_assignments")
      .insert({
        household_id: hhId,
        chore_id: weeklyChore!.id,
        assigned_to: dodiId,
        scheduled_date: todayWib,
        due_at: new Date(Date.now() + 86_400_000).toISOString(),
        status: "pending",
      })
      .select("id")
      .single();

    expect(
      (await dodi.rpc("deactivate_or_leave_member", { p_household_id: hhId, p_target_user_id: dodiId })).error
    ).toBeNull();

    const inactiveDone = await rpcCompleteChoreAndScheduleNext(ani, weeklyAssign!.id, "Ditutup admin");
    expect(inactiveDone.error).toBeNull();
    expect(inactiveDone.data!.nextAssignmentId).toBeNull();

    // Strict typed wrappers MEDIUM-04 (directory masking null + BIGINT balance conversion)
    const dir = await rpcGetHouseholdMemberDirectory(ani, hhId);
    expect(dir.error).toBeNull();
    const dodiRow = dir.data!.find((r) => r.userId === dodiId)!;
    expect(dodiRow.status).toBe("inactive");
    expect(dodiRow.phone).toBeNull();
    expect(dodiRow.paymentInfo).toBeNull();

    const bals = await queryHouseholdMemberBalances(ani, hhId);
    expect(bals.error).toBeNull();
    expect(bals.data!.every((b) => typeof b.confirmedBalance === "bigint" && b.confirmedBalance === 0n)).toBe(true);
    expect(bals.data!.every((b) => b.confirmedBalanceStr === "0")).toBe(true);
  });
});
