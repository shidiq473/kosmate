/**
 * Live Supabase Integration Suite — Phase 3B Ledger, Debt Simplification & Settlements
 *
 * Tests the full Phase 3B service/data layer end-to-end against live Supabase
 * (`rmczgjbaeozflinrbgrk`) using ONLY `NEXT_PUBLIC_SUPABASE_ANON_KEY` + seeded users.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTodayDateInTimezone } from "@/domain";
import { executeCreateExpenseForUser } from "@/features/expenses/service";
import {
  executeCancelPendingSettlementForUser,
  executeConfirmSettlementForUser,
  executeRecordSettlementForUser,
  executeRemindOrEscalateSettlementForUser,
  executeReverseCompletedSettlementForUser,
} from "@/features/settlements/service";
import {
  queryHouseholdMemberBalances,
  rpcGetHouseholdMemberDirectory,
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

describe("Phase 3B — Live Settlements Service Integration & Financial Balance Verification", () => {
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
  let hhOtherId = "";
  let todayWib = "";
  const origActiveHh = new Map<string, string | null>();
  let origAniPaymentInfo: string | null = null;
  let origAniPaymentVis: Database["public"]["Enums"]["payment_visibility_type"] =
    "counterparties_only";

  async function inviteAndJoin(
    adminClient: SupabaseClient<Database>,
    hhId: string,
    joinerClient: SupabaseClient<Database>
  ) {
    const rawCode = `KM-${randomBytes(4).toString("hex").toUpperCase()}`;
    const rawToken = randomBytes(24).toString("base64url");
    const codeHash = sha256Hex(rawCode);
    const tokenHash = sha256Hex(rawToken);
    const { error: invErr } = await adminClient.rpc("create_household_invitation", {
      p_household_id: hhId,
      p_code_hash: codeHash,
      p_code_hint: `${rawCode.slice(0, 5)}-••`,
      p_token_hash: tokenHash,
      p_role: "member",
      p_expires_in_hours: 24,
    });
    expect(invErr).toBeNull();
    const { error: accErr } = await joinerClient.rpc("accept_household_invitation", {
      p_code_hash: codeHash,
    });
    expect(accErr).toBeNull();
  }

  async function getBalMap(hhId: string) {
    const res = await queryHouseholdMemberBalances(ani, hhId);
    expect(res.error).toBeNull();
    const rows = res.data!;
    const sumConf = rows.reduce((acc, r) => acc + r.confirmedBalance, 0n);
    const sumProj = rows.reduce((acc, r) => acc + r.projectedBalance, 0n);
    expect(sumConf).toBe(0n);
    expect(sumProj).toBe(0n);
    return new Map(rows.map((r) => [r.userId, r]));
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
        .select("active_household_id, payment_info, payment_info_visibility")
        .eq("user_id", uid)
        .maybeSingle();
      origActiveHh.set(uid, data?.active_household_id ?? null);
      if (uid === aniId && data) {
        origAniPaymentInfo = data.payment_info;
        origAniPaymentVis = data.payment_info_visibility;
      }
    }

    // Set Ani payment info to counterparties_only to verify privacy masking
    await ani
      .from("profile_sensitive_details")
      .update({
        payment_info: "BCA 1234567890 a.n. Ani Phase3B",
        payment_info_visibility: "counterparties_only",
      })
      .eq("user_id", aniId);

    todayWib = getTodayDateInTimezone("Asia/Jakarta");

    const { data: hhMain } = await ani.rpc("create_household_with_admin", {
      p_name: `Kos Phase3B Main ${runId}`,
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: randomUUID(),
    });
    hhMainId = hhMain![0]!.household_id;
    await inviteAndJoin(ani, hhMainId, budi);
    await inviteAndJoin(ani, hhMainId, cici);

    const { data: hhOther } = await eka.rpc("create_household_with_admin", {
      p_name: `Kos Phase3B Foreign ${runId}`,
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: randomUUID(),
    });
    hhOtherId = hhOther![0]!.household_id;

    // Seed expense: Ani pays 300k split equally Ani/Budi/Cici -> Ani +200k, Budi -100k, Cici -100k
    const rSeed = await executeCreateExpenseForUser(ani, aniId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      title: `Seed Listrik Phase3B ${runId}`,
      amount: "300.000",
      category: "utilities",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
        { userId: ciciId, included: true },
      ]),
    });
    expect(rSeed.ok).toBe(true);
  }, 60_000);

  afterAll(async () => {
    await ani
      .from("profile_sensitive_details")
      .update({
        payment_info: origAniPaymentInfo,
        payment_info_visibility: origAniPaymentVis,
      })
      .eq("user_id", aniId);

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

  it("1. handles payer pending record, idempotent replay at 0 capacity, conflict, remind/escalate, confirm, and exact balances", async () => {
    // Budi (counterparty debtor) can view Ani's payment_info
    const dirBudi = await rpcGetHouseholdMemberDirectory(budi, hhMainId);
    const aniInBudi = dirBudi.data?.find((d) => d.userId === aniId);
    expect(aniInBudi?.paymentInfo).toBe("BCA 1234567890 a.n. Ani Phase3B");

    const kPay = randomUUID();
    const rec = await executeRecordSettlementForUser(budi, budiId, {
      householdId: hhMainId,
      idempotencyKey: kPay,
      payerId: budiId,
      payeeId: aniId,
      amount: "100.000",
      paymentDate: todayWib,
      paymentMethod: "Transfer Bank",
      notes: "Pelunasan penuh",
    });
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;
    expect(rec.status).toBe("pending");
    expect(rec.replayed).toBe(false);

    // Balances: confirmed unchanged while pending reserves 100k
    const balPending = await getBalMap(hhMainId);
    expect(balPending.get(budiId)!.confirmedBalance).toBe(-100_000n);
    expect(balPending.get(budiId)!.pendingOut).toBe(100_000n);
    expect(balPending.get(budiId)!.availableDebtToSettle).toBe(0n);
    expect(balPending.get(aniId)!.confirmedBalance).toBe(200_000n);
    expect(balPending.get(aniId)!.pendingIn).toBe(100_000n);

    // Idempotent retry STILL returns replayed: true even though availableDebtToSettle === 0n
    const replay = await executeRecordSettlementForUser(budi, budiId, {
      householdId: hhMainId,
      idempotencyKey: kPay,
      payerId: budiId,
      payeeId: aniId,
      amount: "100000",
      paymentDate: todayWib,
      paymentMethod: "Transfer Bank",
      notes: "Pelunasan penuh",
    });
    expect(replay).toEqual({
      ok: true,
      settlementId: rec.settlementId,
      status: "pending",
      replayed: true,
    });

    // Same key with different payload -> IDEMPOTENCY_KEY_CONFLICT
    const conflict = await executeRecordSettlementForUser(budi, budiId, {
      householdId: hhMainId,
      idempotencyKey: kPay,
      payerId: budiId,
      payeeId: aniId,
      amount: "50.000",
      paymentDate: todayWib,
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.errorCode).toBe("IDEMPOTENCY_KEY_CONFLICT");

    // Remind (payer ok, immediate repeat rate-limited, 3rd-party Cici rejected)
    const rem1 = await executeRemindOrEscalateSettlementForUser(budi, budiId, {
      householdId: hhMainId,
      settlementId: rec.settlementId,
      action: "remind",
    });
    expect(rem1.ok).toBe(true);
    const rem2 = await executeRemindOrEscalateSettlementForUser(budi, budiId, {
      householdId: hhMainId,
      settlementId: rec.settlementId,
      action: "remind",
    });
    expect(rem2.ok).toBe(false);
    if (!rem2.ok) expect(rem2.errorCode).toBe("REMIND_RATE_LIMITED");
    const remCici = await executeRemindOrEscalateSettlementForUser(cici, ciciId, {
      householdId: hhMainId,
      settlementId: rec.settlementId,
      action: "escalate",
      note: "Ikut campur pihak ketiga",
    });
    expect(remCici.ok).toBe(false);
    if (!remCici.ok) expect(remCici.errorCode).toBe("FORBIDDEN_ACTOR");

    const esc = await executeRemindOrEscalateSettlementForUser(budi, budiId, {
      householdId: hhMainId,
      settlementId: rec.settlementId,
      action: "escalate",
      note: "Mohon bantu konfirmasi",
    });
    expect(esc.ok).toBe(true);

    // Payer cannot confirm own payment
    const confBudi = await executeConfirmSettlementForUser(budi, budiId, {
      householdId: hhMainId,
      settlementId: rec.settlementId,
    });
    expect(confBudi.ok).toBe(false);
    if (!confBudi.ok) expect(confBudi.errorCode).toBe("FORBIDDEN_NOT_PAYEE_OR_ADMIN");

    // Payee Ani confirms -> confirmedBalance updates exact bigint
    const confAni = await executeConfirmSettlementForUser(ani, aniId, {
      householdId: hhMainId,
      settlementId: rec.settlementId,
    });
    expect(confAni.ok).toBe(true);

    const balDone = await getBalMap(hhMainId);
    expect(balDone.get(budiId)!.confirmedBalance).toBe(0n);
    expect(balDone.get(budiId)!.pendingOut).toBe(0n);
    expect(balDone.get(aniId)!.confirmedBalance).toBe(100_000n);
    expect(balDone.get(aniId)!.pendingIn).toBe(0n);
  });

  it("2. handles cancel_pending_settlement, direct payee completion, non-destructive reversal, and PENDING_SETTLEMENT_CONFLICT", async () => {
    // Cici records 100k pending to Ani, then tests 3rd-party cancel rejection & payee cancel with reason
    const pendCici = await executeRecordSettlementForUser(cici, ciciId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      payerId: ciciId,
      payeeId: aniId,
      amount: "100.000",
      paymentDate: todayWib,
    });
    expect(pendCici.ok).toBe(true);
    if (!pendCici.ok) return;

    const cancBudi = await executeCancelPendingSettlementForUser(budi, budiId, {
      householdId: hhMainId,
      settlementId: pendCici.settlementId,
      reason: "Bukan pihak terkait",
    });
    expect(cancBudi.ok).toBe(false);
    if (!cancBudi.ok) expect(cancBudi.errorCode).toBe("FORBIDDEN_ACTOR");

    const cancNoReason = await executeCancelPendingSettlementForUser(ani, aniId, {
      householdId: hhMainId,
      settlementId: pendCici.settlementId,
      reason: "",
    });
    expect(cancNoReason.ok).toBe(false);
    if (!cancNoReason.ok) expect(cancNoReason.errorCode).toBe("REASON_REQUIRED");

    const cancAni = await executeCancelPendingSettlementForUser(ani, aniId, {
      householdId: hhMainId,
      settlementId: pendCici.settlementId,
      reason: "Dana belum masuk",
    });
    expect(cancAni.ok).toBe(true);

    // Payee Ani directly records 60k from Cici -> immediately completed
    const directRec = await executeRecordSettlementForUser(ani, aniId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      payerId: ciciId,
      payeeId: aniId,
      amount: "60.000",
      paymentDate: todayWib,
      paymentMethod: "Tunai",
    });
    expect(directRec.ok).toBe(true);
    if (!directRec.ok) return;
    expect(directRec.status).toBe("completed");

    // Reserve remaining 40k debt as pending Cici -> Ani
    const rem40 = await executeRecordSettlementForUser(cici, ciciId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      payerId: ciciId,
      payeeId: aniId,
      amount: "40.000",
      paymentDate: todayWib,
    });
    expect(rem40.ok).toBe(true);
    if (!rem40.ok) return;

    // Non-owner/member Cici cannot reverse
    const revCici = await executeReverseCompletedSettlementForUser(cici, ciciId, {
      householdId: hhMainId,
      settlementId: directRec.settlementId,
      idempotencyKey: randomUUID(),
      reason: "Coba reverse sendiri",
    });
    expect(revCici.ok).toBe(false);
    if (!revCici.ok) expect(revCici.errorCode).toBe("FORBIDDEN_NOT_PAYEE_OR_ADMIN");

    // Now reverse 60k while 40k pending is reserved:
    // After reversal Cici confirmed = -100k (pendingOut 40k <= 100k OK), Ani = +100k (pendingIn 40k <= 100k OK)
    const kRev = randomUUID();
    const revOk = await executeReverseCompletedSettlementForUser(ani, aniId, {
      householdId: hhMainId,
      settlementId: directRec.settlementId,
      idempotencyKey: kRev,
      reason: "Salah nominal tunai",
    });
    expect(revOk.ok).toBe(true);
    if (!revOk.ok) return;

    // Idempotent replay of reversal returns original reversal row
    const revReplay = await executeReverseCompletedSettlementForUser(ani, aniId, {
      householdId: hhMainId,
      settlementId: directRec.settlementId,
      idempotencyKey: kRev,
      reason: "Salah nominal tunai",
    });
    expect(revReplay.ok).toBe(true);
    if (revReplay.ok) {
      expect(revReplay.reversalSettlementId).toBe(revOk.reversalSettlementId);
    }

    // Reversal with DIFFERENT key fails SETTLEMENT_ALREADY_REVERSED
    const revDup = await executeReverseCompletedSettlementForUser(ani, aniId, {
      householdId: hhMainId,
      settlementId: directRec.settlementId,
      idempotencyKey: randomUUID(),
      reason: "Coba reverse lagi",
    });
    expect(revDup.ok).toBe(false);
    if (!revDup.ok) expect(revDup.errorCode).toBe("SETTLEMENT_ALREADY_REVERSED");

    const balAfterRev = await getBalMap(hhMainId);
    expect(balAfterRev.get(ciciId)!.confirmedBalance).toBe(-100_000n);
    expect(balAfterRev.get(ciciId)!.pendingOut).toBe(40_000n);
    expect(balAfterRev.get(aniId)!.confirmedBalance).toBe(100_000n);

    // Cross-household isolation: Eka blocked
    const ekaCross = await executeConfirmSettlementForUser(eka, ekaId, {
      householdId: hhOtherId,
      settlementId: rem40.settlementId,
    });
    expect(ekaCross.ok).toBe(false);
    if (!ekaCross.ok) expect(ekaCross.errorCode).toBe("SETTLEMENT_NOT_FOUND");

    // Overpayment rejected
    const overPay = await executeRecordSettlementForUser(cici, ciciId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      payerId: ciciId,
      payeeId: aniId,
      amount: "60.001",
      paymentDate: todayWib,
    });
    expect(overPay.ok).toBe(false);
    if (!overPay.ok) expect(overPay.errorCode).toBe("INSUFFICIENT_SETTLEABLE_BALANCE");

    // Self-settlement rejected
    const selfPay = await executeRecordSettlementForUser(ani, aniId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      payerId: aniId,
      payeeId: aniId,
      amount: "1.000",
      paymentDate: todayWib,
    });
    expect(selfPay.ok).toBe(false);
    if (!selfPay.ok) expect(selfPay.errorCode).toBe("INVALID_SETTLEMENT_PARTIES");
  });

  it("3. enforces PENDING_SETTLEMENT_CONFLICT on reversal and hides counterparties_only payment_info once settled", async () => {
    const { data: hhConf } = await ani.rpc("create_household_with_admin", {
      p_name: `Kos Phase3B Conflict ${runId}`,
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: randomUUID(),
    });
    const hhConfId = hhConf![0]!.household_id;
    await inviteAndJoin(ani, hhConfId, budi);
    await inviteAndJoin(ani, hhConfId, cici);

    // 1. Ani pays 300k split equally Ani/Budi/Cici -> Ani +200k, Budi -100k, Cici -100k
    const seed = await executeCreateExpenseForUser(ani, aniId, {
      householdId: hhConfId,
      idempotencyKey: randomUUID(),
      title: `Seed Conflict ${runId}`,
      amount: "300.000",
      category: "utilities",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
        { userId: ciciId, included: true },
      ]),
    });
    expect(seed.ok).toBe(true);

    // 2. Budi -> Ani 100k direct completed (S1) -> Ani +100k, Budi 0, Cici -100k
    const s1 = await executeRecordSettlementForUser(ani, aniId, {
      householdId: hhConfId,
      idempotencyKey: randomUUID(),
      payerId: budiId,
      payeeId: aniId,
      amount: "100.000",
      paymentDate: todayWib,
      paymentMethod: "Transfer Bank",
    });
    expect(s1.ok).toBe(true);
    if (!s1.ok) return;

    // 3. Budi is now 0 balance (no longer debtor counterparty to Ani) -> Ani's counterparties_only payment_info is masked
    const dirBudiSettled = await rpcGetHouseholdMemberDirectory(budi, hhConfId);
    const aniMaskedForBudi = dirBudiSettled.data?.find((d) => d.userId === aniId);
    expect(aniMaskedForBudi?.paymentInfo ?? null).toBeNull();

    // 4. Budi pays 200k split equally Ani/Budi -> Ani 0, Budi +100k, Cici -100k
    const exp2 = await executeCreateExpenseForUser(budi, budiId, {
      householdId: hhConfId,
      idempotencyKey: randomUUID(),
      title: `Expense Budi ${runId}`,
      amount: "200.000",
      category: "groceries",
      paidBy: budiId,
      expenseDate: todayWib,
      splitMethod: "equal",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
      ]),
    });
    expect(exp2.ok).toBe(true);

    // 5. Cici -> Budi 100k pending (P1) -> Cici pendingOut 100k, Budi pendingIn 100k
    const p1 = await executeRecordSettlementForUser(cici, ciciId, {
      householdId: hhConfId,
      idempotencyKey: randomUUID(),
      payerId: ciciId,
      payeeId: budiId,
      amount: "100.000",
      paymentDate: todayWib,
    });
    expect(p1.ok).toBe(true);
    if (!p1.ok) return;

    // 6. Reversing S1 would drop Budi confirmed balance from +100k to 0, violating Budi's pendingIn=100k
    const revBlocked = await executeReverseCompletedSettlementForUser(ani, aniId, {
      householdId: hhConfId,
      settlementId: s1.settlementId,
      idempotencyKey: randomUUID(),
      reason: "Coba reverse saat ada pending bergantung",
    });
    expect(revBlocked.ok).toBe(false);
    if (!revBlocked.ok) {
      expect(revBlocked.errorCode).toBe("PENDING_SETTLEMENT_CONFLICT");
    }

    // 7. Verify neither S1 nor P1 was altered or auto-cancelled, and balances stay exact
    const balIntact = await getBalMap(hhConfId);
    expect(balIntact.get(aniId)!.confirmedBalance).toBe(0n);
    expect(balIntact.get(budiId)!.confirmedBalance).toBe(100_000n);
    expect(balIntact.get(budiId)!.pendingIn).toBe(100_000n);
    expect(balIntact.get(ciciId)!.confirmedBalance).toBe(-100_000n);
    expect(balIntact.get(ciciId)!.pendingOut).toBe(100_000n);
  });
});
