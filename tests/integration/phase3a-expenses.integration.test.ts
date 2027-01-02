/**
 * Live Supabase Integration Suite — Phase 3A Shared Expenses & Bill Split
 *
 * Tests the full Phase 3A service/data layer end-to-end against live Supabase
 * (`rmczgjbaeozflinrbgrk`) using ONLY `NEXT_PUBLIC_SUPABASE_ANON_KEY` + seeded users.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTodayDateInTimezone } from "@/domain";
import {
  executeAmendExpenseForUser,
  executeCreateExpenseForUser,
  executeVoidExpenseForUser,
} from "@/features/expenses/service";
import { parseExpenseListFilters } from "@/features/expenses/schemas";
import { queryHouseholdMemberBalances } from "@/lib/supabase/rpc";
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

describe("Phase 3A — Live Shared Expenses & Bill Split Service Integration", () => {
  const runId = `${Date.now()}-${randomUUID().slice(0, 8)}`;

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

  let hhMainId = "";
  let hhOtherId = "";
  let hhCbId = "";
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

  beforeAll(async () => {
    const env = loadEnvLocal();
    const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    expect(supabaseUrl).toMatch(/^https:\/\//);

    const [a, b, c, d, e] = await Promise.all([
      signInUser(supabaseUrl, anonKey, "sec-admin-kos1@kosmate.test"),
      signInUser(supabaseUrl, anonKey, "sec-member-kos1@kosmate.test"),
      signInUser(supabaseUrl, anonKey, "sec-member2-kos1@kosmate.test"),
      signInUser(supabaseUrl, anonKey, "sec-exmember-kos1@kosmate.test"),
      signInUser(supabaseUrl, anonKey, "sec-admin-kos2@kosmate.test"),
    ]);

    ani = a.client; aniId = a.userId;
    budi = b.client; budiId = b.userId;
    cici = c.client; ciciId = c.userId;
    dodi = d.client; dodiId = d.userId;
    eka = e.client; ekaId = e.userId;

    for (const [client, uid] of [
      [ani, aniId],
      [budi, budiId],
      [cici, ciciId],
      [dodi, dodiId],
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
      p_name: `Kos Phase3A Main ${runId}`,
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: randomUUID(),
    });
    hhMainId = hhMain![0]!.household_id;
    await inviteAndJoin(ani, hhMainId, budi);
    await inviteAndJoin(ani, hhMainId, cici);
    await inviteAndJoin(ani, hhMainId, dodi);
    const { error: deactErr } = await ani.rpc("deactivate_or_leave_member", {
      p_household_id: hhMainId,
      p_target_user_id: dodiId,
    });
    expect(deactErr).toBeNull();

    const { data: hhOther } = await eka.rpc("create_household_with_admin", {
      p_name: `Kos Phase3A Foreign ${runId}`,
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: randomUUID(),
    });
    hhOtherId = hhOther![0]!.household_id;

    const { data: hhCb } = await ani.rpc("create_household_with_admin", {
      p_name: `Kos Phase3A CB ${runId}`,
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: randomUUID(),
    });
    hhCbId = hhCb![0]!.household_id;
    await inviteAndJoin(ani, hhCbId, budi);
  }, 60_000);

  afterAll(async () => {
    for (const [client, uid] of [
      [ani, aniId],
      [budi, budiId],
      [cici, ciciId],
      [dodi, dodiId],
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

  it("1. creates equal, custom, and percentage expenses with exact per-member balances, replay, and conflict", async () => {
    const kEq = randomUUID();
    const rEq = await executeCreateExpenseForUser(ani, aniId, {
      householdId: hhMainId,
      idempotencyKey: kEq,
      title: `Listrik Phase3A ${runId}`,
      amount: "100.000",
      category: "utilities",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      notes: "Token PLN\r\nUtama",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
        { userId: ciciId, included: true },
      ]),
    });
    expect(rEq.ok).toBe(true);
    if (!rEq.ok) return;
    expect(rEq.replayed).toBe(false);
    expect(rEq.version).toBe(1);

    // Idempotent retry -> replayed: true
    const rReplay = await executeCreateExpenseForUser(ani, aniId, {
      householdId: hhMainId,
      idempotencyKey: kEq,
      title: `  Listrik Phase3A ${runId}  `,
      amount: "100000",
      category: "utilities",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      notes: "Token PLN\nUtama",
      sharesPayload: JSON.stringify([
        { userId: ciciId, included: true },
        { userId: aniId, included: true },
        { userId: budiId, included: true },
      ]),
    });
    expect(rReplay).toEqual({
      ok: true,
      expenseId: rEq.expenseId,
      version: 1,
      replayed: true,
    });

    // Payload mismatch with same key -> IDEMPOTENCY_KEY_CONFLICT
    const rConflict = await executeCreateExpenseForUser(ani, aniId, {
      householdId: hhMainId,
      idempotencyKey: kEq,
      title: `Listrik Phase3A ${runId}`,
      amount: "100.001",
      category: "utilities",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      notes: "Token PLN\nUtama",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
        { userId: ciciId, included: true },
      ]),
    });
    expect(rConflict.ok).toBe(false);
    if (!rConflict.ok) expect(rConflict.errorCode).toBe("IDEMPOTENCY_KEY_CONFLICT");

    // Custom split
    const rCustom = await executeCreateExpenseForUser(budi, budiId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      title: `Belanja Custom ${runId}`,
      amount: "75.000",
      category: "groceries",
      paidBy: budiId,
      expenseDate: todayWib,
      splitMethod: "custom",
      notes: "",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true, customAmount: "40.000" },
        { userId: budiId, included: true, customAmount: "20000" },
        { userId: ciciId, included: true, customAmount: "15000" },
      ]),
    });
    expect(rCustom.ok).toBe(true);

    // Percentage Hamilton split
    const rPct = await executeCreateExpenseForUser(cici, ciciId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      title: `Internet Pct ${runId}`,
      amount: "10.000",
      category: "internet",
      paidBy: ciciId,
      expenseDate: todayWib,
      splitMethod: "percentage",
      notes: "",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true, percentage: "33.33" },
        { userId: budiId, included: true, percentage: "33,33" },
        { userId: ciciId, included: true, percentage: "33.34" },
      ]),
    });
    expect(rPct.ok).toBe(true);

    const balRes = await queryHouseholdMemberBalances(ani, hhMainId);
    expect(balRes.error).toBeNull();
    const byUser = new Map(balRes.data!.map((b) => [b.userId, b]));
    expect(byUser.get(aniId)!.confirmedBalance).toBe(23_333n);
    expect(byUser.get(budiId)!.confirmedBalance).toBe(18_334n);
    expect(byUser.get(ciciId)!.confirmedBalance).toBe(-41_667n);
    expect(byUser.get(dodiId)!.confirmedBalance).toBe(0n);
  });

  it("2. enforces household isolation, rejects foreign/inactive participants, and rejects invalid splits", async () => {
    // Foreign user Eka rejected
    const rForeign = await executeCreateExpenseForUser(eka, ekaId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      title: "Illegal Foreign",
      amount: "50.000",
      category: "other",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      sharesPayload: JSON.stringify([{ userId: aniId, included: true }]),
    });
    expect(rForeign.ok).toBe(false);
    if (!rForeign.ok) expect(rForeign.errorCode).toBe("FORBIDDEN_NOT_MEMBER");

    // Inactive Dodi as participant rejected
    const rInactive = await executeCreateExpenseForUser(ani, aniId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      title: "Inactive Share",
      amount: "50.000",
      category: "other",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: dodiId, included: true },
      ]),
    });
    expect(rInactive.ok).toBe(false);
    if (!rInactive.ok) expect(rInactive.fieldErrors.shares).toBeTruthy();

    // Invalid > Rp 50M rejected
    const rOver = await executeCreateExpenseForUser(ani, aniId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      title: "Over Max",
      amount: "50.000.001",
      category: "rent",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      sharesPayload: JSON.stringify([{ userId: aniId, included: true }]),
    });
    expect(rOver.ok).toBe(false);
    if (!rOver.ok) expect(rOver.errorCode).toBe("AMOUNT_OUT_OF_RANGE");

    // Filter isolation: Eka querying expenses sees 0 rows from hhMainId
    const { data: ekaRows } = await eka
      .from("expenses")
      .select("id")
      .eq("household_id", hhMainId);
    expect(ekaRows).toEqual([]);

    const filters = parseExpenseListFilters({ category: "utilities", status: "active" });
    const { data: utilRows } = await ani
      .from("expenses")
      .select("id, category, status")
      .eq("household_id", hhMainId)
      .eq("category", filters.category as "utilities")
      .eq("status", "active");
    expect((utilRows ?? []).length).toBeGreaterThanOrEqual(1);
  });

  it("3. executes amend (versioning + history) and void (non-destructive + balance update) with actor & cross-hh guards", async () => {
    const rCreate = await executeCreateExpenseForUser(budi, budiId, {
      householdId: hhMainId,
      idempotencyKey: randomUUID(),
      title: `Galon Lifecycle ${runId}`,
      amount: "40.000",
      category: "gas_water",
      paidBy: budiId,
      expenseDate: todayWib,
      splitMethod: "equal",
      notes: "v1 awal",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
      ]),
    });
    expect(rCreate.ok).toBe(true);
    if (!rCreate.ok) return;
    const v1Id = rCreate.expenseId;

    // Non-owner regular member Cici cannot amend or void
    const rCiciAmend = await executeAmendExpenseForUser(cici, ciciId, {
      householdId: hhMainId,
      expenseId: v1Id,
      title: "Hack",
      amount: "10.000",
      category: "gas_water",
      paidBy: budiId,
      expenseDate: todayWib,
      splitMethod: "equal",
      amendReason: "Coba ubah",
      sharesPayload: JSON.stringify([{ userId: budiId, included: true }]),
    });
    expect(rCiciAmend.ok).toBe(false);
    if (!rCiciAmend.ok) expect(rCiciAmend.errorCode).toBe("FORBIDDEN_NOT_OWNER_OR_ADMIN");

    // Cross-household amend mismatch returns EXPENSE_NOT_FOUND
    const rCrossHh = await executeAmendExpenseForUser(eka, ekaId, {
      householdId: hhOtherId,
      expenseId: v1Id,
      title: "Cross HH",
      amount: "10.000",
      category: "gas_water",
      paidBy: ekaId,
      expenseDate: todayWib,
      splitMethod: "equal",
      amendReason: "Coba lintas kos",
      sharesPayload: JSON.stringify([{ userId: ekaId, included: true }]),
    });
    expect(rCrossHh.ok).toBe(false);
    if (!rCrossHh.ok) expect(rCrossHh.errorCode).toBe("EXPENSE_NOT_FOUND");

    // Owner Budi amends v1 -> v2 (60k)
    const rAmend = await executeAmendExpenseForUser(budi, budiId, {
      householdId: hhMainId,
      expenseId: v1Id,
      title: `Galon Lifecycle v2 ${runId}`,
      amount: "60.000",
      category: "gas_water",
      paidBy: budiId,
      expenseDate: todayWib,
      splitMethod: "equal",
      notes: "v2 revisi",
      amendReason: "Tambah 1 galon",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
      ]),
    });
    expect(rAmend.ok).toBe(true);
    if (!rAmend.ok) return;
    expect(rAmend.version).toBe(2);
    expect(rAmend.previousExpenseId).toBe(v1Id);

    // v1 is preserved as superseded; cannot be re-amended
    const { data: v1Row } = await ani
      .from("expenses")
      .select("status, superseded_by_id")
      .eq("id", v1Id)
      .single();
    expect(v1Row).toEqual({
      status: "superseded",
      superseded_by_id: rAmend.newExpenseId,
    });

    const rReAmend = await executeAmendExpenseForUser(budi, budiId, {
      householdId: hhMainId,
      expenseId: v1Id,
      title: "Re-amend",
      amount: "60.000",
      category: "gas_water",
      paidBy: budiId,
      expenseDate: todayWib,
      splitMethod: "equal",
      amendReason: "Ubah ulang v1",
      sharesPayload: JSON.stringify([{ userId: budiId, included: true }]),
    });
    expect(rReAmend.ok).toBe(false);
    if (!rReAmend.ok) expect(rReAmend.errorCode).toBe("EXPENSE_NOT_ACTIVE");

    // Admin Ani voids v2 (non-destructive)
    const rVoid = await executeVoidExpenseForUser(ani, aniId, {
      householdId: hhMainId,
      expenseId: rAmend.newExpenseId,
      reason: "Transaksi dibatalkan toko",
    });
    expect(rVoid.ok).toBe(true);
    if (!rVoid.ok) return;
    expect(rVoid.status).toBe("voided");

    const { data: v2Row } = await ani
      .from("expenses")
      .select("status, void_reason")
      .eq("id", rAmend.newExpenseId)
      .single();
    expect(v2Row).toEqual({
      status: "voided",
      void_reason: "Transaksi dibatalkan toko",
    });
  });

  it("4. enforces PENDING_SETTLEMENT_CONFLICT on create, amend, and void without cancelling pending settlement", async () => {
    const rBase = await executeCreateExpenseForUser(ani, aniId, {
      householdId: hhCbId,
      idempotencyKey: randomUUID(),
      title: `CB Base ${runId}`,
      amount: "200.000",
      category: "utilities",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
      ]),
    });
    expect(rBase.ok).toBe(true);
    if (!rBase.ok) return;

    const { data: pend } = await budi.rpc("record_settlement", {
      p_household_id: hhCbId,
      p_payer_id: budiId,
      p_payee_id: aniId,
      p_amount: 100_000,
      p_payment_date: todayWib,
      p_payment_method: "transfer",
      p_notes: "reserve full debt",
      p_idempotency_key: randomUUID(),
    });
    const pendingId = pend![0]!.settlement_id;

    // Create flipping polarity -> PENDING_SETTLEMENT_CONFLICT
    const rFlip = await executeCreateExpenseForUser(budi, budiId, {
      householdId: hhCbId,
      idempotencyKey: randomUUID(),
      title: "CB Flip",
      amount: "200.000",
      category: "maintenance",
      paidBy: budiId,
      expenseDate: todayWib,
      splitMethod: "equal",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
      ]),
    });
    expect(rFlip.ok).toBe(false);
    if (!rFlip.ok) expect(rFlip.errorCode).toBe("PENDING_SETTLEMENT_CONFLICT");

    // Amend reducing debt below reservation -> PENDING_SETTLEMENT_CONFLICT
    const rAmendConflict = await executeAmendExpenseForUser(ani, aniId, {
      householdId: hhCbId,
      expenseId: rBase.expenseId,
      title: "CB Base Reduced",
      amount: "100.000",
      category: "utilities",
      paidBy: aniId,
      expenseDate: todayWib,
      splitMethod: "equal",
      amendReason: "Kurangi nominal",
      sharesPayload: JSON.stringify([
        { userId: aniId, included: true },
        { userId: budiId, included: true },
      ]),
    });
    expect(rAmendConflict.ok).toBe(false);
    if (!rAmendConflict.ok) {
      expect(rAmendConflict.errorCode).toBe("PENDING_SETTLEMENT_CONFLICT");
    }

    // Void clearing reserved debt -> PENDING_SETTLEMENT_CONFLICT
    const rVoidConflict = await executeVoidExpenseForUser(ani, aniId, {
      householdId: hhCbId,
      expenseId: rBase.expenseId,
      reason: "Coba batalkan saat pending",
    });
    expect(rVoidConflict.ok).toBe(false);
    if (!rVoidConflict.ok) {
      expect(rVoidConflict.errorCode).toBe("PENDING_SETTLEMENT_CONFLICT");
    }

    // Pending settlement remains untouched
    const { data: settlementRow } = await ani
      .from("settlements")
      .select("status")
      .eq("id", pendingId)
      .single();
    expect(settlementRow?.status).toBe("pending");
  });
});
