/**
 * Live Supabase Integration Suite — Phase 3A DB-GAP-01
 * (`EXP-IDEM-01` .. `EXP-IDEM-14`, including `03A` & `03B`).
 *
 * Verifies cross-instance expense creation idempotency implemented in
 * `supabase/migrations/00011_phase3_expense_idempotency.sql`:
 * - Uses dynamic `randomUUID()` keys per run (zero hardcoded UUIDs).
 * - Uses ONLY `NEXT_PUBLIC_SUPABASE_ANON_KEY` + seeded user sessions.
 * - Uses two independent OS Node.js processes with IPC READY -> RELEASE barrier.
 * - Verifies per-member financial balance deltas (`bigint`) against exact shares.
 * - Emits `[DBGAP01_EVIDENCE]` JSON for Layer-1 read-only SQL verification.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  calculateExpenseShares,
  getTodayDateInTimezone,
  MAX_TRANSACTION_AMOUNT_IDR,
} from "@/domain";
import {
  queryHouseholdMemberBalances,
  serializeSharesForExpenseRpc,
  type HouseholdMemberBalanceRecord,
} from "@/lib/supabase/rpc";
import type { Database, Json } from "@/types/database.types";
import { computeExpensePayloadFingerprintTs } from "../helpers/expense-fingerprint-reference";

const TEST_PASSWORD = "KosMateTest!2026";
const BARRIER_TIMEOUT_MS = 15_000;
const WORKER_SCRIPT = path.resolve(
  process.cwd(),
  "tests/integration/helpers/create-expense-worker.mjs"
);

interface ExpenseWorkerReady {
  type: "READY";
  pid: number;
  readyAtEpochMs: number;
  readyAtIso: string;
}

interface ExpenseWorkerResult {
  type: "RESULT";
  pid: number;
  readyAtEpochMs: number | null;
  readyAtIso: string | null;
  requestStartedAtEpochMs: number | null;
  requestStartedAtIso: string | null;
  requestEndedAtEpochMs: number | null;
  requestEndedAtIso: string | null;
  elapsedMs: number | null;
  ok: boolean;
  expenseId: string | null;
  version: number | null;
  replayed: boolean;
  error: { code: string | null; message: string } | null;
}

interface CreateExpenseRpcArgs {
  p_household_id: string;
  p_title: string;
  p_category: Database["public"]["Enums"]["expense_category"];
  p_amount: number;
  p_paid_by: string;
  p_split_method: Database["public"]["Enums"]["split_method_type"];
  p_expense_date: string;
  p_notes: string;
  p_shares: Json;
  p_idempotency_key?: string;
}

interface ShareDeltaEntry {
  userId: string;
  shareAmount: bigint;
}

interface BalanceSnapshotRow {
  userId: string;
  totalPaid: string;
  totalShare: string;
  confirmedBalance: string;
  pendingOut: string;
  pendingIn: string;
  projectedBalance: string;
}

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

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function assertErrorContains(
  err: { message?: string | null; code?: string | null } | null | undefined,
  expected: string
) {
  expect(err, `Expected error containing "${expected}"`).toBeTruthy();
  const combined = `${err?.code ?? ""} ${err?.message ?? ""}`;
  expect(combined).toContain(expected);
}

function serializeBalanceMap(
  balances: readonly HouseholdMemberBalanceRecord[]
): BalanceSnapshotRow[] {
  return [...balances]
    .sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))
    .map((b) => ({
      userId: b.userId,
      totalPaid: b.totalPaidStr,
      totalShare: b.totalShareStr,
      confirmedBalance: b.confirmedBalanceStr,
      pendingOut: b.pendingOutStr,
      pendingIn: b.pendingInStr,
      projectedBalance: b.projectedBalanceStr,
    }));
}

function assertAccountingIdentities(
  balances: readonly HouseholdMemberBalanceRecord[]
) {
  let sumConfirmed = 0n;
  let sumProjected = 0n;
  for (const b of balances) {
    const expectedConfirmed =
      b.totalPaid - b.totalShare + b.totalCompletedOut - b.totalCompletedIn;
    expect(b.confirmedBalance).toBe(expectedConfirmed);

    const expectedProjected = b.confirmedBalance + b.pendingOut - b.pendingIn;
    expect(b.projectedBalance).toBe(expectedProjected);

    const debtMag = b.confirmedBalance < 0n ? -b.confirmedBalance : 0n;
    const creditMag = b.confirmedBalance > 0n ? b.confirmedBalance : 0n;
    expect(b.availableDebtToSettle).toBe(debtMag - b.pendingOut);
    expect(b.availableCreditToReceive).toBe(creditMag - b.pendingIn);

    sumConfirmed += b.confirmedBalance;
    sumProjected += b.projectedBalance;
  }
  expect(sumConfirmed).toBe(0n);
  expect(sumProjected).toBe(0n);
}

function assertPerMemberBalanceDelta(
  before: readonly HouseholdMemberBalanceRecord[],
  after: readonly HouseholdMemberBalanceRecord[],
  expectedDeltas: {
    paidBy: string;
    amount: bigint;
    shares: readonly ShareDeltaEntry[];
  }[]
) {
  assertAccountingIdentities(before);
  assertAccountingIdentities(after);

  const beforeMap = new Map(before.map((r) => [r.userId, r]));
  const afterMap = new Map(after.map((r) => [r.userId, r]));

  const expectedPaid = new Map<string, bigint>();
  const expectedShare = new Map<string, bigint>();
  for (const tx of expectedDeltas) {
    expectedPaid.set(tx.paidBy, (expectedPaid.get(tx.paidBy) ?? 0n) + tx.amount);
    for (const s of tx.shares) {
      expectedShare.set(
        s.userId,
        (expectedShare.get(s.userId) ?? 0n) + s.shareAmount
      );
    }
  }

  for (const [uid, afterRow] of afterMap) {
    const beforeRow = beforeMap.get(uid);
    expect(beforeRow, `Missing before balance row for ${uid}`).toBeDefined();
    const dPaid = expectedPaid.get(uid) ?? 0n;
    const dShare = expectedShare.get(uid) ?? 0n;
    const dNet = dPaid - dShare;

    expect(afterRow.totalPaid - beforeRow!.totalPaid).toBe(dPaid);
    expect(afterRow.totalShare - beforeRow!.totalShare).toBe(dShare);
    expect(afterRow.confirmedBalance - beforeRow!.confirmedBalance).toBe(dNet);
    expect(afterRow.projectedBalance - beforeRow!.projectedBalance).toBe(dNet);
  }
}

async function runTwoExpenseWorkersWithBarrier(
  payloads: [
    { email: string; password: string; rpcArgs: CreateExpenseRpcArgs },
    { email: string; password: string; rpcArgs: CreateExpenseRpcArgs },
  ]
): Promise<{
  parentPid: number;
  releaseAtEpochMs: number;
  releaseAtIso: string;
  results: [ExpenseWorkerResult, ExpenseWorkerResult];
}> {
  return new Promise((resolve, reject) => {
    const children: ChildProcess[] = [];
    const ready: (ExpenseWorkerReady | null)[] = [null, null];
    const results: (ExpenseWorkerResult | null)[] = [null, null];
    let released = false;
    let settled = false;
    let releaseAtEpochMs = 0;
    let releaseAtIso = "";

    const cleanupKillAll = () => {
      for (const child of children) {
        if (!child.killed && child.exitCode === null) {
          child.kill("SIGKILL");
        }
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(barrierTimer);
      clearTimeout(completionTimer);
      cleanupKillAll();
      reject(err);
    };

    const barrierTimer = setTimeout(() => {
      if (!released) {
        fail(
          new Error(
            `BARRIER_TIMEOUT_AFTER_${BARRIER_TIMEOUT_MS}MS (ready=${ready.filter(Boolean).length}/2)`
          )
        );
      }
    }, BARRIER_TIMEOUT_MS);

    const completionTimer = setTimeout(() => {
      fail(
        new Error(
          `WORKER_COMPLETION_TIMEOUT (results=${results.filter(Boolean).length}/2)`
        )
      );
    }, BARRIER_TIMEOUT_MS + 15_000);

    payloads.forEach((payload, idx) => {
      const child = spawn(
        process.execPath,
        [WORKER_SCRIPT, JSON.stringify(payload)],
        {
          cwd: process.cwd(),
          stdio: ["ignore", "pipe", "pipe", "ipc"],
        }
      );
      children[idx] = child;

      let stderr = "";
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
      });

      child.on("error", (err) => {
        fail(new Error(`Worker ${idx} spawn error: ${err.message}`));
      });

      child.on("message", (msg: unknown) => {
        if (!msg || typeof msg !== "object") return;
        const m = msg as { type?: string };
        if (m.type === "READY") {
          ready[idx] = msg as ExpenseWorkerReady;
          if (!released && ready[0] && ready[1]) {
            released = true;
            clearTimeout(barrierTimer);
            releaseAtEpochMs = Date.now();
            releaseAtIso = new Date(releaseAtEpochMs).toISOString();
            for (const c of children) {
              if (c.connected) {
                c.send({ type: "RELEASE", releaseAtEpochMs });
              }
            }
          }
        } else if (m.type === "RESULT") {
          results[idx] = msg as ExpenseWorkerResult;
          if (results[0] && results[1] && !settled) {
            settled = true;
            clearTimeout(barrierTimer);
            clearTimeout(completionTimer);
            resolve({
              parentPid: process.pid,
              releaseAtEpochMs,
              releaseAtIso,
              results: [results[0], results[1]],
            });
          }
        }
      });

      child.on("close", (code) => {
        if (!results[idx]) {
          fail(
            new Error(
              `Worker ${idx} exited early (code=${code}, released=${released}). stderr=${stderr}`
            )
          );
        }
      });
    });
  });
}

async function rawRpcPost(
  supabaseUrl: string,
  anonKey: string,
  accessToken: string,
  rawBody: string
): Promise<{ status: number; bodyText: string; parsed: Record<string, unknown> | null }> {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/rpc/create_expense_with_shares`,
    {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: rawBody,
    }
  );
  const bodyText = await res.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    const json = JSON.parse(bodyText);
    if (json && typeof json === "object" && !Array.isArray(json)) {
      parsed = json as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }
  return { status: res.status, bodyText, parsed };
}

async function readBalances(
  client: SupabaseClient<Database>,
  hhId: string
): Promise<HouseholdMemberBalanceRecord[]> {
  const res = await queryHouseholdMemberBalances(client, hhId);
  expect(res.error).toBeNull();
  expect(res.data).not.toBeNull();
  return res.data!;
}

async function countTableRows(
  client: SupabaseClient<Database>,
  table: "expenses" | "expense_shares" | "audit_logs",
  filters: Record<string, string>
): Promise<number> {
  let query = client.from(table).select("id", { count: "exact", head: true });
  for (const [col, val] of Object.entries(filters)) {
    query = query.eq(col as never, val);
  }
  const { count, error } = await query;
  expect(error).toBeNull();
  return count ?? 0;
}

describe("Phase 3A DB-GAP-01 — Live Expense Idempotency Verification (EXP-IDEM-01..14)", () => {
  const runId = `${Date.now()}-${randomUUID().slice(0, 8)}`;

  let supabaseUrl = "";
  let anonKey = "";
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

  let mainHhId = "";
  let secondHhId = "";
  let foreignHhId = "";
  let cbHhId = "";
  let todayWib = "";

  const origActiveHh = new Map<string, string | null>();

  // Dynamic keys shared across sequential tests in this run
  const kEq = randomUUID();
  const kCustom = randomUUID();
  const kPct = randomUUID();
  const kRollbackAuditSplit = randomUUID();
  const kBadSplitRetry = randomUUID();
  const kRollbackAuditCb = randomUUID();
  const kCbRetry = randomUUID();

  let eqExpenseId = "";
  let customExpenseId = "";
  let pctExpenseId = "";
  let eqBaseArgs: CreateExpenseRpcArgs;
  let customBaseArgs: CreateExpenseRpcArgs;
  let pctBaseArgs: CreateExpenseRpcArgs;
  let eqSharesDomain: ReturnType<typeof calculateExpenseShares>;
  let pctSharesDomain: ReturnType<typeof calculateExpenseShares>;

  // Evidence object emitted for direct Layer-1 SQL verification & report
  const evidence: {
    runId: string;
    households: Record<string, string>;
    users: Record<string, string>;
    todayWib: string;
    fingerprintChecks: {
      label: string;
      householdId: string;
      userId: string;
      idempotencyKey: string;
      expenseId: string;
      tsFingerprint: string;
    }[];
    rollbackAuditKeys: {
      label: string;
      householdId: string;
      userId: string;
      idempotencyKey: string;
      title: string;
    }[];
    concurrency: Record<string, unknown>;
    balanceSnapshots: Record<string, unknown>;
    lifecycle: Record<string, unknown>;
  } = {
    runId,
    households: {},
    users: {},
    todayWib: "",
    fingerprintChecks: [],
    rollbackAuditKeys: [],
    concurrency: {},
    balanceSnapshots: {},
    lifecycle: {},
  };

  async function inviteAndJoin(
    adminClient: SupabaseClient<Database>,
    hhId: string,
    joinerClient: SupabaseClient<Database>
  ) {
    const rawCode = `KM-${randomBytes(4).toString("hex").toUpperCase()}`;
    const rawToken = randomBytes(24).toString("base64url");
    const codeHash = sha256Hex(rawCode);
    const tokenHash = sha256Hex(rawToken);
    const { data: invData, error: invErr } = await adminClient.rpc(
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
    expect(invData?.[0]?.invitation_id).toBeTruthy();

    const { error: accErr } = await joinerClient.rpc("accept_household_invitation", {
      p_code_hash: codeHash,
    });
    expect(accErr).toBeNull();
  }

  beforeAll(async () => {
    const env = loadEnvLocal();
    supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    expect(supabaseUrl).toMatch(/^https:\/\//);
    expect(anonKey.length).toBeGreaterThan(10);

    anonClient = makeClient(supabaseUrl, anonKey);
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

    const users: [SupabaseClient<Database>, string][] = [
      [ani, aniId],
      [budi, budiId],
      [cici, ciciId],
      [dodi, dodiId],
      [eka, ekaId],
    ];
    for (const [client, uid] of users) {
      const { data } = await client
        .from("profile_sensitive_details")
        .select("active_household_id")
        .eq("user_id", uid)
        .maybeSingle();
      origActiveHh.set(uid, data?.active_household_id ?? null);
    }

    todayWib = getTodayDateInTimezone("Asia/Jakarta");
    evidence.todayWib = todayWib;
    evidence.users = { aniId, budiId, ciciId, dodiId, ekaId };

    // Create fresh isolated households for this run
    const { data: hhMain, error: hhMainErr } = await ani.rpc(
      "create_household_with_admin",
      {
        p_name: `Kos DBGAP01 Main ${runId}`,
        p_timezone: "Asia/Jakarta",
        p_idempotency_key: randomUUID(),
      }
    );
    expect(hhMainErr).toBeNull();
    mainHhId = hhMain![0]!.household_id;

    await inviteAndJoin(ani, mainHhId, budi);
    await inviteAndJoin(ani, mainHhId, cici);
    await inviteAndJoin(ani, mainHhId, dodi);

    // Deactivate Dodi so Dodi is a true inactive ex-member in mainHhId
    const { error: deactErr } = await ani.rpc("deactivate_or_leave_member", {
      p_household_id: mainHhId,
      p_target_user_id: dodiId,
    });
    expect(deactErr).toBeNull();

    const { data: hhSecond, error: hhSecondErr } = await ani.rpc(
      "create_household_with_admin",
      {
        p_name: `Kos DBGAP01 Second ${runId}`,
        p_timezone: "Asia/Jakarta",
        p_idempotency_key: randomUUID(),
      }
    );
    expect(hhSecondErr).toBeNull();
    secondHhId = hhSecond![0]!.household_id;

    const { data: hhForeign, error: hhForeignErr } = await eka.rpc(
      "create_household_with_admin",
      {
        p_name: `Kos DBGAP01 Foreign ${runId}`,
        p_timezone: "Asia/Jakarta",
        p_idempotency_key: randomUUID(),
      }
    );
    expect(hhForeignErr).toBeNull();
    foreignHhId = hhForeign![0]!.household_id;

    const { data: hhCb, error: hhCbErr } = await ani.rpc(
      "create_household_with_admin",
      {
        p_name: `Kos DBGAP01 CB ${runId}`,
        p_timezone: "Asia/Jakarta",
        p_idempotency_key: randomUUID(),
      }
    );
    expect(hhCbErr).toBeNull();
    cbHhId = hhCb![0]!.household_id;
    await inviteAndJoin(ani, cbHhId, budi);

    evidence.households = { mainHhId, secondHhId, foreignHhId, cbHhId };

    // Build canonical base payloads for EXP-IDEM-01..03
    eqSharesDomain = calculateExpenseShares({
      method: "equal",
      totalAmount: 100_000n,
      participantIds: [aniId, budiId, ciciId],
    });
    eqBaseArgs = {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-01 Equal ${runId}`,
      p_category: "utilities",
      p_amount: 100_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "Listrik lantai 1\nBulan berjalan",
      p_shares: serializeSharesForExpenseRpc(eqSharesDomain),
      p_idempotency_key: kEq,
    };

    customBaseArgs = {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-01 Custom ${runId}`,
      p_category: "groceries",
      p_amount: 75_000,
      p_paid_by: budiId,
      p_split_method: "custom",
      p_expense_date: todayWib,
      p_notes: "Belanja dapur",
      p_shares: [
        { user_id: aniId, share_amount: "40000" },
        { user_id: budiId, share_amount: "20000" },
        { user_id: ciciId, share_amount: "15000" },
      ],
      p_idempotency_key: kCustom,
    };

    pctSharesDomain = calculateExpenseShares({
      method: "percentage",
      totalAmount: 10_000n,
      shares: [
        { userId: aniId, percentageBps: 3333n },
        { userId: budiId, percentageBps: 3333n },
        { userId: ciciId, percentageBps: 3334n },
      ],
    });
    pctBaseArgs = {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-01 Pct ${runId}`,
      p_category: "internet",
      p_amount: 10_000,
      p_paid_by: ciciId,
      p_split_method: "percentage",
      p_expense_date: todayWib,
      p_notes: "WiFi Hamilton",
      p_shares: serializeSharesForExpenseRpc(pctSharesDomain),
      p_idempotency_key: kPct,
    };
  }, 60_000);

  afterAll(async () => {
    const restoreTargets: [SupabaseClient<Database>, string][] = [
      [ani, aniId],
      [budi, budiId],
      [cici, ciciId],
      [dodi, dodiId],
      [eka, ekaId],
    ];
    for (const [client, uid] of restoreTargets) {
      if (client && uid && origActiveHh.has(uid)) {
        await client
          .from("profile_sensitive_details")
          .update({ active_household_id: origActiveHh.get(uid) ?? null })
          .eq("user_id", uid);
      }
    }
    console.log(`[DBGAP01_EVIDENCE]${JSON.stringify(evidence)}`);
  });

  it("EXP-IDEM-01: first request succeeds for equal, custom, and percentage splits with exact per-member balance delta", async () => {
    const beforeBal = await readBalances(ani, mainHhId);

    const rEq = await ani.rpc("create_expense_with_shares", eqBaseArgs);
    expect(rEq.error).toBeNull();
    expect(rEq.data).toHaveLength(1);
    expect(rEq.data![0]!.version).toBe(1);
    expect(rEq.data![0]!.replayed).toBe(false);
    eqExpenseId = rEq.data![0]!.expense_id;

    const rCustom = await ani.rpc("create_expense_with_shares", customBaseArgs);
    expect(rCustom.error).toBeNull();
    expect(rCustom.data![0]!.version).toBe(1);
    expect(rCustom.data![0]!.replayed).toBe(false);
    customExpenseId = rCustom.data![0]!.expense_id;

    const rPct = await ani.rpc("create_expense_with_shares", pctBaseArgs);
    expect(rPct.error).toBeNull();
    expect(rPct.data![0]!.version).toBe(1);
    expect(rPct.data![0]!.replayed).toBe(false);
    pctExpenseId = rPct.data![0]!.expense_id;

    const afterBal = await readBalances(ani, mainHhId);
    assertPerMemberBalanceDelta(beforeBal, afterBal, [
      {
        paidBy: aniId,
        amount: 100_000n,
        shares: eqSharesDomain.map((s) => ({
          userId: s.userId,
          shareAmount: s.shareAmount,
        })),
      },
      {
        paidBy: budiId,
        amount: 75_000n,
        shares: [
          { userId: aniId, shareAmount: 40_000n },
          { userId: budiId, shareAmount: 20_000n },
          { userId: ciciId, shareAmount: 15_000n },
        ],
      },
      {
        paidBy: ciciId,
        amount: 10_000n,
        shares: pctSharesDomain.map((s) => ({
          userId: s.userId,
          shareAmount: s.shareAmount,
        })),
      },
    ]);

    // Verify audit log recorded has_idempotency_key = true
    const { data: logs, error: logErr } = await ani
      .from("audit_logs")
      .select("entity_id, action, after_state")
      .eq("household_id", mainHhId)
      .in("entity_id", [eqExpenseId, customExpenseId, pctExpenseId]);
    expect(logErr).toBeNull();
    expect(logs).toHaveLength(3);
    for (const l of logs ?? []) {
      expect(l.action).toBe("expense.created");
      expect((l.after_state as Record<string, unknown>)?.has_idempotency_key).toBe(
        true
      );
    }

    evidence.balanceSnapshots["EXP-IDEM-01"] = {
      before: serializeBalanceMap(beforeBal),
      after: serializeBalanceMap(afterBal),
    };
    evidence.fingerprintChecks.push(
      {
        label: "EXP-IDEM-01-equal",
        householdId: mainHhId,
        userId: aniId,
        idempotencyKey: kEq,
        expenseId: eqExpenseId,
        tsFingerprint: computeExpensePayloadFingerprintTs({
          householdId: eqBaseArgs.p_household_id,
          title: eqBaseArgs.p_title,
          category: eqBaseArgs.p_category,
          amount: eqBaseArgs.p_amount,
          paidBy: eqBaseArgs.p_paid_by,
          splitMethod: eqBaseArgs.p_split_method,
          expenseDate: eqBaseArgs.p_expense_date,
          notes: eqBaseArgs.p_notes,
          shares: eqBaseArgs.p_shares,
        }),
      },
      {
        label: "EXP-IDEM-01-custom",
        householdId: mainHhId,
        userId: aniId,
        idempotencyKey: kCustom,
        expenseId: customExpenseId,
        tsFingerprint: computeExpensePayloadFingerprintTs({
          householdId: customBaseArgs.p_household_id,
          title: customBaseArgs.p_title,
          category: customBaseArgs.p_category,
          amount: customBaseArgs.p_amount,
          paidBy: customBaseArgs.p_paid_by,
          splitMethod: customBaseArgs.p_split_method,
          expenseDate: customBaseArgs.p_expense_date,
          notes: customBaseArgs.p_notes,
          shares: customBaseArgs.p_shares,
        }),
      },
      {
        label: "EXP-IDEM-01-percentage",
        householdId: mainHhId,
        userId: aniId,
        idempotencyKey: kPct,
        expenseId: pctExpenseId,
        tsFingerprint: computeExpensePayloadFingerprintTs({
          householdId: pctBaseArgs.p_household_id,
          title: pctBaseArgs.p_title,
          category: pctBaseArgs.p_category,
          amount: pctBaseArgs.p_amount,
          paidBy: pctBaseArgs.p_paid_by,
          splitMethod: pctBaseArgs.p_split_method,
          expenseDate: pctBaseArgs.p_expense_date,
          notes: pctBaseArgs.p_notes,
          shares: pctBaseArgs.p_shares,
        }),
      }
    );
  });

  it("EXP-IDEM-02: retries with identical payload and non-semantic variations replay safely without DB growth", async () => {
    const expBefore = await countTableRows(ani, "expenses", {
      household_id: mainHhId,
    });
    const sharesBefore = await countTableRows(ani, "expense_shares", {
      household_id: mainHhId,
    });
    const auditBefore = await countTableRows(ani, "audit_logs", {
      household_id: mainHhId,
      action: "expense.created",
    });
    const balBefore = await readBalances(ani, mainHhId);

    // (a) Exact replay
    const rExact = await ani.rpc("create_expense_with_shares", eqBaseArgs);
    expect(rExact.error).toBeNull();
    expect(rExact.data![0]).toEqual({
      expense_id: eqExpenseId,
      version: 1,
      replayed: true,
    });

    // (b)-(g) Combined non-semantic variations on equal payload:
    // reversed shares, reordered JSON keys, numeric share_amount + leading zeros,
    // percentage_bps omitted vs null, uppercase + trimmed UUIDs, CRLF notes + trim
    const reversedShares = [...eqSharesDomain].reverse().map((s, idx) =>
      idx === 0
        ? {
            percentage_bps: null,
            share_amount: Number(s.shareAmount),
            user_id: `  ${s.userId.toUpperCase()}  `,
          }
        : {
            share_amount: `000${s.shareAmount.toString()}`,
            user_id: s.userId.toUpperCase(),
          }
    );
    const rVar = await ani.rpc("create_expense_with_shares", {
      ...eqBaseArgs,
      p_title: ` \t ${eqBaseArgs.p_title} \r\n `,
      p_notes: "  Listrik lantai 1\r\nBulan berjalan \t ",
      p_shares: reversedShares,
    });
    expect(rVar.error).toBeNull();
    expect(rVar.data![0]).toEqual({
      expense_id: eqExpenseId,
      version: 1,
      replayed: true,
    });

    // Replay percentage payload with string bps & reversed array order
    const pctVarShares = [...pctSharesDomain].reverse().map((s) => ({
      percentage_bps: `0${s.percentageBps!.toString()}`,
      share_amount: Number(s.shareAmount),
      user_id: s.userId.toUpperCase(),
    }));
    const rPctVar = await ani.rpc("create_expense_with_shares", {
      ...pctBaseArgs,
      p_shares: pctVarShares,
    });
    expect(rPctVar.error).toBeNull();
    expect(rPctVar.data![0]).toEqual({
      expense_id: pctExpenseId,
      version: 1,
      replayed: true,
    });

    expect(await countTableRows(ani, "expenses", { household_id: mainHhId })).toBe(
      expBefore
    );
    expect(
      await countTableRows(ani, "expense_shares", { household_id: mainHhId })
    ).toBe(sharesBefore);
    expect(
      await countTableRows(ani, "audit_logs", {
        household_id: mainHhId,
        action: "expense.created",
      })
    ).toBe(auditBefore);
    assertPerMemberBalanceDelta(balBefore, await readBalances(ani, mainHhId), []);
  });

  it("EXP-IDEM-03A: in-RPC payload mismatches and malformed JSONB shares return IDEMPOTENCY_KEY_CONFLICT", async () => {
    const balBefore = await readBalances(ani, mainHhId);
    const expBefore = await countTableRows(ani, "expenses", {
      household_id: mainHhId,
    });

    const cases: { name: string; args: CreateExpenseRpcArgs }[] = [
      { name: "title", args: { ...eqBaseArgs, p_title: `${eqBaseArgs.p_title}!` } },
      { name: "category", args: { ...eqBaseArgs, p_category: "rent" } },
      { name: "amount+1", args: { ...eqBaseArgs, p_amount: 100_001 } },
      { name: "amount-1", args: { ...eqBaseArgs, p_amount: -1 } },
      {
        name: "amount>max",
        args: { ...eqBaseArgs, p_amount: Number(MAX_TRANSACTION_AMOUNT_IDR + 1n) },
      },
      { name: "paid_by", args: { ...eqBaseArgs, p_paid_by: budiId } },
      { name: "split_method", args: { ...eqBaseArgs, p_split_method: "custom" } },
      {
        name: "expense_date",
        args: { ...eqBaseArgs, p_expense_date: "2099-01-01" },
      },
      { name: "notes-empty", args: { ...eqBaseArgs, p_notes: "" } },
      {
        name: "share_amount+1",
        args: {
          ...eqBaseArgs,
          p_shares: eqSharesDomain.map((s, i) => ({
            user_id: s.userId,
            share_amount: (s.shareAmount + (i === 0 ? 1n : 0n)).toString(),
          })),
        },
      },
      {
        name: "bps-0-vs-null",
        args: {
          ...eqBaseArgs,
          p_shares: eqSharesDomain.map((s, i) => ({
            user_id: s.userId,
            share_amount: s.shareAmount.toString(),
            percentage_bps: i === 0 ? 0 : null,
          })),
        },
      },
      {
        name: "pct-bps-1",
        args: {
          ...pctBaseArgs,
          p_shares: pctSharesDomain.map((s, i) => ({
            user_id: s.userId,
            share_amount: s.shareAmount.toString(),
            percentage_bps: Number(s.percentageBps!) + (i === 0 ? 1 : -1),
          })),
        },
      },
      {
        name: "participant-removed",
        args: {
          ...eqBaseArgs,
          p_shares: serializeSharesForExpenseRpc(eqSharesDomain.slice(0, 2)),
        },
      },
      { name: "shares-null", args: { ...eqBaseArgs, p_shares: null } },
      { name: "shares-object", args: { ...eqBaseArgs, p_shares: {} } },
      { name: "shares-empty-array", args: { ...eqBaseArgs, p_shares: [] } },
      { name: "shares-scalar-array", args: { ...eqBaseArgs, p_shares: [123] } },
      {
        name: "shares-invalid-uid-neg-amt",
        args: {
          ...eqBaseArgs,
          p_shares: [{ user_id: "not-a-uuid", share_amount: "-5" }],
        },
      },
    ];

    for (const c of cases) {
      const res = await ani.rpc("create_expense_with_shares", c.args);
      expect(res.data, `Case ${c.name} must fail`).toBeNull();
      assertErrorContains(res.error, "IDEMPOTENCY_KEY_CONFLICT");
    }

    expect(await countTableRows(ani, "expenses", { household_id: mainHhId })).toBe(
      expBefore
    );
    assertPerMemberBalanceDelta(balBefore, await readBalances(ani, mainHhId), []);
  }, 45_000);

  it("EXP-IDEM-03B: pre-RPC parameter coercion and PostgREST binding errors are distinct from IDEMPOTENCY_KEY_CONFLICT", async () => {
    const token = (await ani.auth.getSession()).data.session!.access_token;
    const baseBodyObj = {
      p_household_id: mainHhId,
      p_title: eqBaseArgs.p_title,
      p_category: eqBaseArgs.p_category,
      p_amount: eqBaseArgs.p_amount,
      p_paid_by: eqBaseArgs.p_paid_by,
      p_split_method: eqBaseArgs.p_split_method,
      p_expense_date: eqBaseArgs.p_expense_date,
      p_notes: eqBaseArgs.p_notes,
      p_shares: eqBaseArgs.p_shares,
      p_idempotency_key: kEq,
    };

    const invalidBindings: { name: string; rawBody: string; expectedCodes: string[] }[] = [
      {
        name: "bad-household-uuid",
        rawBody: JSON.stringify({ ...baseBodyObj, p_household_id: "not-a-uuid" }),
        expectedCodes: ["22P02"],
      },
      {
        name: "bad-paid-by-uuid",
        rawBody: JSON.stringify({ ...baseBodyObj, p_paid_by: "not-a-uuid" }),
        expectedCodes: ["22P02"],
      },
      {
        name: "bad-idem-key-uuid",
        rawBody: JSON.stringify({ ...baseBodyObj, p_idempotency_key: "not-a-uuid" }),
        expectedCodes: ["22P02"],
      },
      {
        name: "bad-category-enum",
        rawBody: JSON.stringify({ ...baseBodyObj, p_category: "invalid_cat" }),
        expectedCodes: ["22P02"],
      },
      {
        name: "bad-split-enum",
        rawBody: JSON.stringify({ ...baseBodyObj, p_split_method: "invalid_method" }),
        expectedCodes: ["22P02"],
      },
      {
        name: "bad-amount-string",
        rawBody: JSON.stringify({ ...baseBodyObj, p_amount: "abc" }),
        expectedCodes: ["22P02"],
      },
      {
        name: "bad-amount-decimal",
        rawBody: JSON.stringify({ ...baseBodyObj, p_amount: "12.34" }),
        expectedCodes: ["22P02"],
      },
      {
        name: "bad-amount-overflow",
        rawBody: JSON.stringify({ ...baseBodyObj, p_amount: "99999999999999999999999" }),
        expectedCodes: ["22003"],
      },
      {
        name: "bad-date-impossible",
        rawBody: JSON.stringify({ ...baseBodyObj, p_expense_date: "2026-02-30" }),
        expectedCodes: ["22008", "22007"],
      },
      {
        name: "malformed-raw-json",
        rawBody: "{broken json",
        expectedCodes: ["PGRST102"],
      },
    ];

    for (const testCase of invalidBindings) {
      const resp = await rawRpcPost(supabaseUrl, anonKey, token, testCase.rawBody);
      expect(resp.status, `Case ${testCase.name} expected HTTP 400`).toBe(400);
      expect(resp.bodyText).not.toContain("IDEMPOTENCY_KEY_CONFLICT");
      const code = String(resp.parsed?.code ?? "");
      expect(
        testCase.expectedCodes.includes(code),
        `Case ${testCase.name} got code=${code} body=${resp.bodyText}`
      ).toBe(true);
    }
  });

  it("EXP-IDEM-04: distinct keys and NULL-key 9-arg calls with identical payload all succeed (no 60s suppression)", async () => {
    const balBefore = await readBalances(ani, mainHhId);
    const shares = calculateExpenseShares({
      method: "equal",
      totalAmount: 20_000n,
      participantIds: [aniId, budiId],
    });
    const baseDup: Omit<CreateExpenseRpcArgs, "p_idempotency_key"> = {
      p_household_id: mainHhId,
      p_title: `Galon Identik ${runId}`,
      p_category: "gas_water",
      p_amount: 20_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "Beli terpisah hari yang sama",
      p_shares: serializeSharesForExpenseRpc(shares),
    };

    const kDup1 = randomUUID();
    const kDup2 = randomUUID();

    const r1 = await ani.rpc("create_expense_with_shares", {
      ...baseDup,
      p_idempotency_key: kDup1,
    });
    const r2 = await ani.rpc("create_expense_with_shares", {
      ...baseDup,
      p_idempotency_key: kDup2,
    });
    // 9-arg backward-compatible call (p_idempotency_key omitted -> DEFAULT NULL)
    const r3 = await ani.rpc("create_expense_with_shares", baseDup);

    for (const r of [r1, r2, r3]) {
      expect(r.error).toBeNull();
      expect(r.data![0]!.replayed).toBe(false);
      expect(r.data![0]!.version).toBe(1);
    }

    const ids = new Set([
      r1.data![0]!.expense_id,
      r2.data![0]!.expense_id,
      r3.data![0]!.expense_id,
    ]);
    expect(ids.size).toBe(3);

    const balAfter = await readBalances(ani, mainHhId);
    const shareDelta = shares.map((s) => ({
      userId: s.userId,
      shareAmount: s.shareAmount,
    }));
    assertPerMemberBalanceDelta(balBefore, balAfter, [
      { paidBy: aniId, amount: 20_000n, shares: shareDelta },
      { paidBy: aniId, amount: 20_000n, shares: shareDelta },
      { paidBy: aniId, amount: 20_000n, shares: shareDelta },
    ]);
  });

  it("EXP-IDEM-05: 2 independent OS processes with READY->RELEASE barrier (same key, same payload) create exactly 1 expense", async () => {
    const kPar = randomUUID();
    const parShares = calculateExpenseShares({
      method: "equal",
      totalAmount: 100_000n,
      participantIds: [aniId, budiId, ciciId],
    });
    const parArgs: CreateExpenseRpcArgs = {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-05 Parallel Same ${runId}`,
      p_category: "utilities",
      p_amount: 100_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "2-process barrier same payload",
      p_shares: serializeSharesForExpenseRpc(parShares),
      p_idempotency_key: kPar,
    };

    const balBefore = await readBalances(ani, mainHhId);
    const expBefore = await countTableRows(ani, "expenses", {
      household_id: mainHhId,
    });
    const sharesBefore = await countTableRows(ani, "expense_shares", {
      household_id: mainHhId,
    });
    const auditBefore = await countTableRows(ani, "audit_logs", {
      household_id: mainHhId,
      action: "expense.created",
    });

    const run = await runTwoExpenseWorkersWithBarrier([
      { email: "sec-admin-kos1@kosmate.test", password: TEST_PASSWORD, rpcArgs: parArgs },
      { email: "sec-admin-kos1@kosmate.test", password: TEST_PASSWORD, rpcArgs: parArgs },
    ]);
    const [w1, w2] = run.results;

    // Separate OS PIDs
    expect(w1.pid).not.toBe(w2.pid);
    expect(w1.pid).not.toBe(run.parentPid);
    expect(w2.pid).not.toBe(run.parentPid);

    // Valid readiness barrier timestamps
    expect(w1.readyAtEpochMs).not.toBeNull();
    expect(w2.readyAtEpochMs).not.toBeNull();
    expect(w1.requestStartedAtEpochMs).not.toBeNull();
    expect(w2.requestStartedAtEpochMs).not.toBeNull();
    expect(w1.requestEndedAtEpochMs).not.toBeNull();
    expect(w2.requestEndedAtEpochMs).not.toBeNull();

    const maxReady = Math.max(w1.readyAtEpochMs!, w2.readyAtEpochMs!);
    const minStart = Math.min(w1.requestStartedAtEpochMs!, w2.requestStartedAtEpochMs!);
    expect(maxReady).toBeLessThanOrEqual(minStart);
    expect(w1.requestEndedAtEpochMs!).toBeGreaterThanOrEqual(w1.requestStartedAtEpochMs!);
    expect(w2.requestEndedAtEpochMs!).toBeGreaterThanOrEqual(w2.requestStartedAtEpochMs!);

    // RPC outcome: both ok, same expense_id, version 1, sorted replayed === [false, true]
    expect(w1.ok).toBe(true);
    expect(w2.ok).toBe(true);
    expect(w1.expenseId).toBeTruthy();
    expect(w1.expenseId).toBe(w2.expenseId);
    expect(w1.version).toBe(1);
    expect(w2.version).toBe(1);
    expect([w1.replayed, w2.replayed].sort()).toEqual([false, true]);

    // DB final state: +1 expense, +3 shares, +1 audit_log, 1x per-member balance delta
    expect(await countTableRows(ani, "expenses", { household_id: mainHhId })).toBe(
      expBefore + 1
    );
    expect(
      await countTableRows(ani, "expense_shares", { household_id: mainHhId })
    ).toBe(sharesBefore + 3);
    expect(
      await countTableRows(ani, "audit_logs", {
        household_id: mainHhId,
        action: "expense.created",
      })
    ).toBe(auditBefore + 1);

    const balAfter = await readBalances(ani, mainHhId);
    assertPerMemberBalanceDelta(balBefore, balAfter, [
      {
        paidBy: aniId,
        amount: 100_000n,
        shares: parShares.map((s) => ({
          userId: s.userId,
          shareAmount: s.shareAmount,
        })),
      },
    ]);

    evidence.concurrency["EXP-IDEM-05"] = {
      idempotencyKey: kPar,
      parentPid: run.parentPid,
      releaseAtEpochMs: run.releaseAtEpochMs,
      releaseAtIso: run.releaseAtIso,
      maxReady,
      minStart,
      workers: [w1, w2],
    };
    evidence.balanceSnapshots["EXP-IDEM-05"] = {
      before: serializeBalanceMap(balBefore),
      after: serializeBalanceMap(balAfter),
    };
    evidence.fingerprintChecks.push({
      label: "EXP-IDEM-05",
      householdId: mainHhId,
      userId: aniId,
      idempotencyKey: kPar,
      expenseId: w1.expenseId!,
      tsFingerprint: computeExpensePayloadFingerprintTs({
        householdId: parArgs.p_household_id,
        title: parArgs.p_title,
        category: parArgs.p_category,
        amount: parArgs.p_amount,
        paidBy: parArgs.p_paid_by,
        splitMethod: parArgs.p_split_method,
        expenseDate: parArgs.p_expense_date,
        notes: parArgs.p_notes,
        shares: parArgs.p_shares,
      }),
    });
  }, 45_000);

  it("EXP-IDEM-06: 2 independent OS processes with READY->RELEASE barrier (same key, different payload) commit 1 winner and reject loser", async () => {
    const kConflict = randomUUID();
    const shares100 = calculateExpenseShares({
      method: "equal",
      totalAmount: 100_000n,
      participantIds: [aniId, budiId, ciciId],
    });
    const shares120 = calculateExpenseShares({
      method: "equal",
      totalAmount: 120_000n,
      participantIds: [aniId, budiId, ciciId],
    });

    const args100: CreateExpenseRpcArgs = {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-06 Conflict ${runId}`,
      p_category: "maintenance",
      p_amount: 100_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "variant 100k",
      p_shares: serializeSharesForExpenseRpc(shares100),
      p_idempotency_key: kConflict,
    };
    const args120: CreateExpenseRpcArgs = {
      ...args100,
      p_amount: 120_000,
      p_notes: "variant 120k",
      p_shares: serializeSharesForExpenseRpc(shares120),
    };

    const balBefore = await readBalances(ani, mainHhId);
    const expBefore = await countTableRows(ani, "expenses", {
      household_id: mainHhId,
    });
    const sharesBefore = await countTableRows(ani, "expense_shares", {
      household_id: mainHhId,
    });
    const auditBefore = await countTableRows(ani, "audit_logs", {
      household_id: mainHhId,
      action: "expense.created",
    });

    const run = await runTwoExpenseWorkersWithBarrier([
      { email: "sec-admin-kos1@kosmate.test", password: TEST_PASSWORD, rpcArgs: args100 },
      { email: "sec-admin-kos1@kosmate.test", password: TEST_PASSWORD, rpcArgs: args120 },
    ]);
    const [w1, w2] = run.results;

    expect(w1.pid).not.toBe(w2.pid);
    expect(w1.pid).not.toBe(run.parentPid);
    expect(w2.pid).not.toBe(run.parentPid);

    const maxReady = Math.max(w1.readyAtEpochMs!, w2.readyAtEpochMs!);
    const minStart = Math.min(w1.requestStartedAtEpochMs!, w2.requestStartedAtEpochMs!);
    expect(maxReady).toBeLessThanOrEqual(minStart);
    expect(w1.requestEndedAtEpochMs!).toBeGreaterThanOrEqual(w1.requestStartedAtEpochMs!);
    expect(w2.requestEndedAtEpochMs!).toBeGreaterThanOrEqual(w2.requestStartedAtEpochMs!);

    const winners = [w1, w2].filter((w) => w.ok);
    const losers = [w1, w2].filter((w) => !w.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);

    const winner = winners[0]!;
    const loser = losers[0]!;
    expect(winner.replayed).toBe(false);
    expect(winner.version).toBe(1);
    assertErrorContains(loser.error, "IDEMPOTENCY_KEY_CONFLICT");

    const winnerArgs = winner === w1 ? args100 : args120;
    const winnerShares = winner === w1 ? shares100 : shares120;
    const winnerAmount = winner === w1 ? 100_000n : 120_000n;

    // DB state matches ONLY winner
    expect(await countTableRows(ani, "expenses", { household_id: mainHhId })).toBe(
      expBefore + 1
    );
    expect(
      await countTableRows(ani, "expense_shares", { household_id: mainHhId })
    ).toBe(sharesBefore + 3);
    expect(
      await countTableRows(ani, "audit_logs", {
        household_id: mainHhId,
        action: "expense.created",
      })
    ).toBe(auditBefore + 1);

    const { data: conflictRows } = await ani
      .from("expenses")
      .select("id, amount")
      .eq("household_id", mainHhId)
      .eq("title", args100.p_title);
    expect(conflictRows).toHaveLength(1);
    expect(conflictRows![0]!.id).toBe(winner.expenseId);
    expect(BigInt(conflictRows![0]!.amount)).toBe(winnerAmount);

    const balAfter = await readBalances(ani, mainHhId);
    assertPerMemberBalanceDelta(balBefore, balAfter, [
      {
        paidBy: aniId,
        amount: winnerAmount,
        shares: winnerShares.map((s) => ({
          userId: s.userId,
          shareAmount: s.shareAmount,
        })),
      },
    ]);

    evidence.concurrency["EXP-IDEM-06"] = {
      idempotencyKey: kConflict,
      parentPid: run.parentPid,
      releaseAtEpochMs: run.releaseAtEpochMs,
      releaseAtIso: run.releaseAtIso,
      maxReady,
      minStart,
      winnerAmount: winnerAmount.toString(),
      winnerExpenseId: winner.expenseId,
      workers: [w1, w2],
    };
    evidence.balanceSnapshots["EXP-IDEM-06"] = {
      before: serializeBalanceMap(balBefore),
      after: serializeBalanceMap(balAfter),
      winnerAmount: winnerAmount.toString(),
    };
    evidence.fingerprintChecks.push({
      label: "EXP-IDEM-06-winner",
      householdId: mainHhId,
      userId: aniId,
      idempotencyKey: kConflict,
      expenseId: winner.expenseId!,
      tsFingerprint: computeExpensePayloadFingerprintTs({
        householdId: winnerArgs.p_household_id,
        title: winnerArgs.p_title,
        category: winnerArgs.p_category,
        amount: winnerArgs.p_amount,
        paidBy: winnerArgs.p_paid_by,
        splitMethod: winnerArgs.p_split_method,
        expenseDate: winnerArgs.p_expense_date,
        notes: winnerArgs.p_notes,
        shares: winnerArgs.p_shares,
      }),
    });
  }, 45_000);

  it("EXP-IDEM-07: cross-user isolation allows two users in the same household to share an idempotency key", async () => {
    const kSharedUser = randomUUID();
    const shares = calculateExpenseShares({
      method: "equal",
      totalAmount: 30_000n,
      participantIds: [aniId, budiId],
    });
    const sharedArgs: CreateExpenseRpcArgs = {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-07 Shared User Key ${runId}`,
      p_category: "cleaning",
      p_amount: 30_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "same key, different actor",
      p_shares: serializeSharesForExpenseRpc(shares),
      p_idempotency_key: kSharedUser,
    };

    const balBefore = await readBalances(ani, mainHhId);
    const rAni = await ani.rpc("create_expense_with_shares", sharedArgs);
    const rBudi = await budi.rpc("create_expense_with_shares", sharedArgs);

    expect(rAni.error).toBeNull();
    expect(rBudi.error).toBeNull();
    expect(rAni.data![0]!.replayed).toBe(false);
    expect(rBudi.data![0]!.replayed).toBe(false);
    expect(rAni.data![0]!.expense_id).not.toBe(rBudi.data![0]!.expense_id);

    // Each user replays ONLY their own expense
    const replayAni = await ani.rpc("create_expense_with_shares", sharedArgs);
    const replayBudi = await budi.rpc("create_expense_with_shares", sharedArgs);
    expect(replayAni.data![0]).toEqual({
      expense_id: rAni.data![0]!.expense_id,
      version: 1,
      replayed: true,
    });
    expect(replayBudi.data![0]).toEqual({
      expense_id: rBudi.data![0]!.expense_id,
      version: 1,
      replayed: true,
    });

    const shareDelta = shares.map((s) => ({
      userId: s.userId,
      shareAmount: s.shareAmount,
    }));
    assertPerMemberBalanceDelta(balBefore, await readBalances(ani, mainHhId), [
      { paidBy: aniId, amount: 30_000n, shares: shareDelta },
      { paidBy: aniId, amount: 30_000n, shares: shareDelta },
    ]);
  });

  it("EXP-IDEM-08: cross-household isolation allows same user to reuse key in two households with zero leak", async () => {
    const kSharedHh = randomUUID();
    const argsMain: CreateExpenseRpcArgs = {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-08 Cross HH ${runId}`,
      p_category: "other",
      p_amount: 15_000,
      p_paid_by: aniId,
      p_split_method: "custom",
      p_expense_date: todayWib,
      p_notes: "cross-household key",
      p_shares: [{ user_id: aniId, share_amount: "15000" }],
      p_idempotency_key: kSharedHh,
    };
    const argsSecond: CreateExpenseRpcArgs = {
      ...argsMain,
      p_household_id: secondHhId,
    };

    const rMain = await ani.rpc("create_expense_with_shares", argsMain);
    const rSecond = await ani.rpc("create_expense_with_shares", argsSecond);

    expect(rMain.error).toBeNull();
    expect(rSecond.error).toBeNull();
    expect(rMain.data![0]!.replayed).toBe(false);
    expect(rSecond.data![0]!.replayed).toBe(false);
    expect(rMain.data![0]!.expense_id).not.toBe(rSecond.data![0]!.expense_id);

    const replaySecond = await ani.rpc("create_expense_with_shares", argsSecond);
    expect(replaySecond.data![0]).toEqual({
      expense_id: rSecond.data![0]!.expense_id,
      version: 1,
      replayed: true,
    });
  });

  it("EXP-IDEM-09: blocks anon, foreign member, inactive ex-member, and direct access to private schema objects", async () => {
    // (a) anon rejected
    const rAnon = await anonClient.rpc("create_expense_with_shares", {
      ...eqBaseArgs,
      p_idempotency_key: randomUUID(),
    });
    assertErrorContains(rAnon.error, "42501");

    // (b) foreign member Eka rejected with both new key & Ani's existing key (no leak)
    const rEkaNew = await eka.rpc("create_expense_with_shares", {
      ...eqBaseArgs,
      p_idempotency_key: randomUUID(),
    });
    assertErrorContains(rEkaNew.error, "FORBIDDEN_NOT_MEMBER");

    const rEkaProbe = await eka.rpc("create_expense_with_shares", eqBaseArgs);
    assertErrorContains(rEkaProbe.error, "FORBIDDEN_NOT_MEMBER");

    // (c) inactive ex-member Dodi rejected with both new key & Ani's existing key
    const rDodiNew = await dodi.rpc("create_expense_with_shares", {
      ...eqBaseArgs,
      p_idempotency_key: randomUUID(),
    });
    assertErrorContains(rDodiNew.error, "FORBIDDEN_NOT_MEMBER");

    const rDodiProbe = await dodi.rpc("create_expense_with_shares", eqBaseArgs);
    assertErrorContains(rDodiProbe.error, "FORBIDDEN_NOT_MEMBER");

    // (d) private schema RPC & table NOT exposed over HTTP / PostgREST
    const aniToken = (await ani.auth.getSession()).data.session!.access_token;
    const fpRes = await fetch(
      `${supabaseUrl}/rest/v1/rpc/compute_expense_payload_fingerprint`,
      {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${aniToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      }
    );
    expect([401, 403, 404]).toContain(fpRes.status);

    const tblRes = await fetch(
      `${supabaseUrl}/rest/v1/expense_creation_idempotency?select=*`,
      {
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${aniToken}`,
          "Accept-Profile": "private",
        },
      }
    );
    expect([400, 401, 403, 404, 406]).toContain(tblRes.status);
  });

  it("EXP-IDEM-10: invalid split failures roll back atomically leaving zero orphan rows", async () => {
    const balBefore = await readBalances(ani, mainHhId);
    const expBefore = await countTableRows(ani, "expenses", {
      household_id: mainHhId,
    });
    const sharesBefore = await countTableRows(ani, "expense_shares", {
      household_id: mainHhId,
    });
    const auditBefore = await countTableRows(ani, "audit_logs", {
      household_id: mainHhId,
      action: "expense.created",
    });

    const badCases: {
      name: string;
      key: string;
      args: CreateExpenseRpcArgs;
      expectedErr: string;
    }[] = [
      {
        name: "SHARE_SUM_MISMATCH",
        key: kRollbackAuditSplit,
        args: {
          ...eqBaseArgs,
          p_title: `EXP-IDEM-10 Rollback ${runId}`,
          p_idempotency_key: kRollbackAuditSplit,
          p_shares: [
            { user_id: aniId, share_amount: "33333" },
            { user_id: budiId, share_amount: "33333" },
            { user_id: ciciId, share_amount: "33333" },
          ],
        },
        expectedErr: "SHARE_SUM_MISMATCH",
      },
      {
        name: "EQUAL_SPOOF",
        key: kBadSplitRetry,
        args: {
          ...eqBaseArgs,
          p_title: `EXP-IDEM-10 Spoof ${runId}`,
          p_idempotency_key: kBadSplitRetry,
          p_shares: eqSharesDomain.map((s, i) => ({
            user_id: s.userId,
            share_amount: (
              s.shareAmount + (i === 0 ? -1n : i === 2 ? 1n : 0n)
            ).toString(),
          })),
        },
        expectedErr: "SHARE_CALCULATION_MISMATCH",
      },
      {
        name: "PCT_SPOOF",
        key: randomUUID(),
        args: {
          ...pctBaseArgs,
          p_title: `EXP-IDEM-10 PctSpoof ${runId}`,
          p_shares: pctSharesDomain.map((s, i) => ({
            user_id: s.userId,
            share_amount: (
              s.shareAmount + (i === 0 ? -1n : i === 2 ? 1n : 0n)
            ).toString(),
            percentage_bps: Number(s.percentageBps!),
          })),
        },
        expectedErr: "SHARE_CALCULATION_MISMATCH",
      },
      {
        name: "PERCENTAGE_SUM_INVALID",
        key: randomUUID(),
        args: {
          ...pctBaseArgs,
          p_shares: [
            { user_id: aniId, share_amount: "3333", percentage_bps: 3333 },
            { user_id: budiId, share_amount: "3333", percentage_bps: 3333 },
            { user_id: ciciId, share_amount: "3334", percentage_bps: 3333 },
          ],
        },
        expectedErr: "PERCENTAGE_SUM_INVALID",
      },
      {
        name: "DUPLICATE_SHARE_PARTICIPANT",
        key: randomUUID(),
        args: {
          ...eqBaseArgs,
          p_shares: [
            { user_id: aniId, share_amount: "50000" },
            { user_id: aniId, share_amount: "50000" },
          ],
        },
        expectedErr: "DUPLICATE_SHARE_PARTICIPANT",
      },
      {
        name: "INACTIVE_PARTICIPANT_DODI",
        key: randomUUID(),
        args: {
          ...eqBaseArgs,
          p_shares: [
            { user_id: aniId, share_amount: "50000" },
            { user_id: dodiId, share_amount: "50000" },
          ],
        },
        expectedErr: "INVALID_SHARE_PARTICIPANT",
      },
      {
        name: "FOREIGN_PARTICIPANT_EKA",
        key: randomUUID(),
        args: {
          ...eqBaseArgs,
          p_shares: [
            { user_id: aniId, share_amount: "50000" },
            { user_id: ekaId, share_amount: "50000" },
          ],
        },
        expectedErr: "INVALID_SHARE_PARTICIPANT",
      },
    ];

    for (const tc of badCases) {
      const res = await ani.rpc("create_expense_with_shares", {
        ...tc.args,
        p_idempotency_key: tc.key,
      });
      assertErrorContains(res.error, tc.expectedErr);
    }

    expect(await countTableRows(ani, "expenses", { household_id: mainHhId })).toBe(
      expBefore
    );
    expect(
      await countTableRows(ani, "expense_shares", { household_id: mainHhId })
    ).toBe(sharesBefore);
    expect(
      await countTableRows(ani, "audit_logs", {
        household_id: mainHhId,
        action: "expense.created",
      })
    ).toBe(auditBefore);
    assertPerMemberBalanceDelta(balBefore, await readBalances(ani, mainHhId), []);

    evidence.rollbackAuditKeys.push({
      label: "EXP-IDEM-10-SHARE_SUM_MISMATCH",
      householdId: mainHhId,
      userId: aniId,
      idempotencyKey: kRollbackAuditSplit,
      title: `EXP-IDEM-10 Rollback ${runId}`,
    });
  });

  it("EXP-IDEM-11: PENDING_SETTLEMENT_CONFLICT rolls back expense, shares, idempotency, and audit atomically", async () => {
    const baseShares = calculateExpenseShares({
      method: "equal",
      totalAmount: 200_000n,
      participantIds: [aniId, budiId],
    });
    const rBase = await ani.rpc("create_expense_with_shares", {
      p_household_id: cbHhId,
      p_title: `CB Base 200k ${runId}`,
      p_category: "utilities",
      p_amount: 200_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "setup debt",
      p_shares: serializeSharesForExpenseRpc(baseShares),
      p_idempotency_key: randomUUID(),
    });
    expect(rBase.error).toBeNull();

    // Budi reserves full 100k debt as pending settlement to Ani
    const rPend = await budi.rpc("record_settlement", {
      p_household_id: cbHhId,
      p_payer_id: budiId,
      p_payee_id: aniId,
      p_amount: 100_000,
      p_payment_date: todayWib,
      p_payment_method: "transfer",
      p_notes: "pending full debt",
      p_idempotency_key: randomUUID(),
    });
    expect(rPend.error).toBeNull();
    expect(rPend.data![0]!.status).toBe("pending");

    const balBefore = await readBalances(ani, cbHhId);
    const expBefore = await countTableRows(ani, "expenses", {
      household_id: cbHhId,
    });
    const sharesBefore = await countTableRows(ani, "expense_shares", {
      household_id: cbHhId,
    });
    const auditBefore = await countTableRows(ani, "audit_logs", {
      household_id: cbHhId,
      action: "expense.created",
    });

    // Two failing keys: one kept un-retried for Layer-1 SQL audit, one retried in EXP-IDEM-12
    const flipTitle1 = `EXP-IDEM-11 Flip Audit ${runId}`;
    const rFailAudit = await budi.rpc("create_expense_with_shares", {
      p_household_id: cbHhId,
      p_title: flipTitle1,
      p_category: "maintenance",
      p_amount: 200_000,
      p_paid_by: budiId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "must rollback",
      p_shares: serializeSharesForExpenseRpc(baseShares),
      p_idempotency_key: kRollbackAuditCb,
    });
    assertErrorContains(rFailAudit.error, "PENDING_SETTLEMENT_CONFLICT");

    const rFailRetry = await budi.rpc("create_expense_with_shares", {
      p_household_id: cbHhId,
      p_title: `EXP-IDEM-11 Flip Retry ${runId}`,
      p_category: "maintenance",
      p_amount: 200_000,
      p_paid_by: budiId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "must rollback for EXP-IDEM-12",
      p_shares: serializeSharesForExpenseRpc(baseShares),
      p_idempotency_key: kCbRetry,
    });
    assertErrorContains(rFailRetry.error, "PENDING_SETTLEMENT_CONFLICT");

    expect(await countTableRows(ani, "expenses", { household_id: cbHhId })).toBe(
      expBefore
    );
    expect(
      await countTableRows(ani, "expense_shares", { household_id: cbHhId })
    ).toBe(sharesBefore);
    expect(
      await countTableRows(ani, "audit_logs", {
        household_id: cbHhId,
        action: "expense.created",
      })
    ).toBe(auditBefore);

    const balAfter = await readBalances(ani, cbHhId);
    assertPerMemberBalanceDelta(balBefore, balAfter, []);
    const budiBal = balAfter.find((b) => b.userId === budiId)!;
    const aniBal = balAfter.find((b) => b.userId === aniId)!;
    expect(budiBal.pendingOut).toBe(100_000n);
    expect(aniBal.pendingIn).toBe(100_000n);

    evidence.rollbackAuditKeys.push({
      label: "EXP-IDEM-11-PENDING_SETTLEMENT_CONFLICT",
      householdId: cbHhId,
      userId: budiId,
      idempotencyKey: kRollbackAuditCb,
      title: flipTitle1,
    });
    evidence.balanceSnapshots["EXP-IDEM-11"] = {
      before: serializeBalanceMap(balBefore),
      after: serializeBalanceMap(balAfter),
    };
  });

  it("EXP-IDEM-12: reusing keys from rolled-back attempts with different valid payloads succeeds as brand-new transactions", async () => {
    // 1. Reuse kBadSplitRetry (failed EQUAL_SPOOF in EXP-IDEM-10) with DIFFERENT valid payload
    const validSharesMain = calculateExpenseShares({
      method: "equal",
      totalAmount: 40_000n,
      participantIds: [aniId, budiId],
    });
    const rMain = await ani.rpc("create_expense_with_shares", {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-12 Recovered Main ${runId}`,
      p_category: "groceries",
      p_amount: 40_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "different valid payload after rollback",
      p_shares: serializeSharesForExpenseRpc(validSharesMain),
      p_idempotency_key: kBadSplitRetry,
    });
    expect(rMain.error).toBeNull();
    expect(rMain.data![0]!.replayed).toBe(false);
    expect(rMain.data![0]!.version).toBe(1);

    // 2. Reuse kCbRetry (failed PENDING_SETTLEMENT_CONFLICT in EXP-IDEM-11) with non-conflicting valid payload
    const validSharesCb = calculateExpenseShares({
      method: "equal",
      totalAmount: 60_000n,
      participantIds: [aniId, budiId],
    });
    const rCb = await budi.rpc("create_expense_with_shares", {
      p_household_id: cbHhId,
      p_title: `EXP-IDEM-12 Recovered CB ${runId}`,
      p_category: "groceries",
      p_amount: 60_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "non-conflicting payload after rollback",
      p_shares: serializeSharesForExpenseRpc(validSharesCb),
      p_idempotency_key: kCbRetry,
    });
    expect(rCb.error).toBeNull();
    expect(rCb.data![0]!.replayed).toBe(false);
    expect(rCb.data![0]!.version).toBe(1);
  });

  it("EXP-IDEM-13: replay after amend_expense_with_shares and void_expense returns original (v1, true) without duplicating versions or audits", async () => {
    const balStart = await readBalances(ani, mainHhId);

    // --- Part A: Amend lifecycle ---
    const kAmend = randomUUID();
    const sharesV1 = calculateExpenseShares({
      method: "equal",
      totalAmount: 50_000n,
      participantIds: [aniId, budiId],
    });
    const v1Args: CreateExpenseRpcArgs = {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-13 Amend ${runId}`,
      p_category: "groceries",
      p_amount: 50_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "original v1",
      p_shares: serializeSharesForExpenseRpc(sharesV1),
      p_idempotency_key: kAmend,
    };
    const rV1 = await ani.rpc("create_expense_with_shares", v1Args);
    expect(rV1.error).toBeNull();
    const amendV1Id = rV1.data![0]!.expense_id;

    const sharesV2 = calculateExpenseShares({
      method: "equal",
      totalAmount: 80_000n,
      participantIds: [aniId, budiId],
    });
    const rV2 = await ani.rpc("amend_expense_with_shares", {
      p_expense_id: amendV1Id,
      p_title: `EXP-IDEM-13 Amend v2 ${runId}`,
      p_category: "groceries",
      p_amount: 80_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "amended v2",
      p_shares: serializeSharesForExpenseRpc(sharesV2),
      p_amend_reason: "Koreksi struk",
    });
    expect(rV2.error).toBeNull();
    expect(rV2.data![0]!.version).toBe(2);
    const amendV2Id = rV2.data![0]!.new_expense_id;

    const balAfterAmend = await readBalances(ani, mainHhId);
    assertPerMemberBalanceDelta(balStart, balAfterAmend, [
      {
        paidBy: aniId,
        amount: 80_000n,
        shares: sharesV2.map((s) => ({
          userId: s.userId,
          shareAmount: s.shareAmount,
        })),
      },
    ]);

    const rReplayAfterAmend = await ani.rpc("create_expense_with_shares", v1Args);
    expect(rReplayAfterAmend.error).toBeNull();
    expect(rReplayAfterAmend.data![0]).toEqual({
      expense_id: amendV1Id,
      version: 1,
      replayed: true,
    });

    // v1 remains superseded, no v3 created, audit 'expense.created' for v1 === 1
    const { data: v1Row } = await ani
      .from("expenses")
      .select("status, version, superseded_by_id")
      .eq("id", amendV1Id)
      .single();
    expect(v1Row?.status).toBe("superseded");
    expect(v1Row?.version).toBe(1);
    expect(v1Row?.superseded_by_id).toBe(amendV2Id);

    expect(
      await countTableRows(ani, "expenses", { root_expense_id: amendV1Id })
    ).toBe(2);
    expect(
      await countTableRows(ani, "audit_logs", {
        entity_id: amendV1Id,
        action: "expense.created",
      })
    ).toBe(1);
    assertPerMemberBalanceDelta(balAfterAmend, await readBalances(ani, mainHhId), []);

    // --- Part B: Void lifecycle ---
    const kVoid = randomUUID();
    const voidShares = calculateExpenseShares({
      method: "equal",
      totalAmount: 24_000n,
      participantIds: [aniId, budiId],
    });
    const voidArgs: CreateExpenseRpcArgs = {
      p_household_id: mainHhId,
      p_title: `EXP-IDEM-13 Void ${runId}`,
      p_category: "other",
      p_amount: 24_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "to void",
      p_shares: serializeSharesForExpenseRpc(voidShares),
      p_idempotency_key: kVoid,
    };
    const rVoidCreate = await ani.rpc("create_expense_with_shares", voidArgs);
    expect(rVoidCreate.error).toBeNull();
    const voidId = rVoidCreate.data![0]!.expense_id;

    const rVoid = await ani.rpc("void_expense", {
      p_expense_id: voidId,
      p_reason: "Salah input",
    });
    expect(rVoid.error).toBeNull();
    expect(rVoid.data![0]!.status).toBe("voided");

    const rReplayAfterVoid = await ani.rpc("create_expense_with_shares", voidArgs);
    expect(rReplayAfterVoid.error).toBeNull();
    expect(rReplayAfterVoid.data![0]).toEqual({
      expense_id: voidId,
      version: 1,
      replayed: true,
    });

    const { data: voidRow } = await ani
      .from("expenses")
      .select("status, version")
      .eq("id", voidId)
      .single();
    expect(voidRow?.status).toBe("voided");
    expect(voidRow?.version).toBe(1);
    expect(
      await countTableRows(ani, "audit_logs", {
        entity_id: voidId,
        action: "expense.created",
      })
    ).toBe(1);
    assertPerMemberBalanceDelta(balAfterAmend, await readBalances(ani, mainHhId), []);

    evidence.lifecycle = {
      amend: { key: kAmend, v1Id: amendV1Id, v2Id: amendV2Id, v1Status: v1Row?.status },
      void: { key: kVoid, expenseId: voidId, status: voidRow?.status },
    };
  });

  it("EXP-IDEM-14: edge-case Unicode, delimiters, CRLF notes, NULL notes, and MAX BIGINT amount compute deterministic parity hashes", async () => {
    const kEdge = randomUUID();
    const edgeShares = calculateExpenseShares({
      method: "equal",
      totalAmount: MAX_TRANSACTION_AMOUNT_IDR,
      participantIds: [aniId, budiId, ciciId],
    });
    const edgeArgs: CreateExpenseRpcArgs = {
      p_household_id: mainHhId,
      p_title: `Makan Malam 🍜🔥 a;b:c|d ${runId}`,
      p_category: "groceries",
      p_amount: Number(MAX_TRANSACTION_AMOUNT_IDR),
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "baris1\r\nbaris2\rbaris3",
      p_shares: serializeSharesForExpenseRpc(edgeShares),
      p_idempotency_key: kEdge,
    };

    const r1 = await ani.rpc("create_expense_with_shares", edgeArgs);
    expect(r1.error).toBeNull();
    expect(r1.data![0]!.replayed).toBe(false);
    const edgeId = r1.data![0]!.expense_id;

    // Replay with LF notes & reversed shares
    const r2 = await ani.rpc("create_expense_with_shares", {
      ...edgeArgs,
      p_notes: "  baris1\nbaris2\nbaris3  ",
      p_shares: [...edgeShares].reverse().map((s) => ({
        share_amount: Number(s.shareAmount),
        user_id: s.userId.toUpperCase(),
      })),
    });
    expect(r2.error).toBeNull();
    expect(r2.data![0]).toEqual({
      expense_id: edgeId,
      version: 1,
      replayed: true,
    });

    // NULL notes edge case (empty string vs omitted -> null)
    const kNullNotes = randomUUID();
    const nullNotesArgs: CreateExpenseRpcArgs = {
      p_household_id: secondHhId,
      p_title: `NullNotes ${runId}`,
      p_category: "other",
      p_amount: 1000,
      p_paid_by: aniId,
      p_split_method: "custom",
      p_expense_date: todayWib,
      p_notes: "",
      p_shares: [{ user_id: aniId, share_amount: "1000" }],
      p_idempotency_key: kNullNotes,
    };
    const rNull1 = await ani.rpc("create_expense_with_shares", nullNotesArgs);
    expect(rNull1.error).toBeNull();
    const rNull2 = await ani.rpc("create_expense_with_shares", {
      ...nullNotesArgs,
      p_notes: "   \t\r\n  ",
    });
    expect(rNull2.error).toBeNull();
    expect(rNull2.data![0]!.replayed).toBe(true);

    evidence.fingerprintChecks.push(
      {
        label: "EXP-IDEM-14-edge-max-unicode",
        householdId: mainHhId,
        userId: aniId,
        idempotencyKey: kEdge,
        expenseId: edgeId,
        tsFingerprint: computeExpensePayloadFingerprintTs({
          householdId: edgeArgs.p_household_id,
          title: edgeArgs.p_title,
          category: edgeArgs.p_category,
          amount: edgeArgs.p_amount,
          paidBy: edgeArgs.p_paid_by,
          splitMethod: edgeArgs.p_split_method,
          expenseDate: edgeArgs.p_expense_date,
          notes: edgeArgs.p_notes,
          shares: edgeArgs.p_shares,
        }),
      },
      {
        label: "EXP-IDEM-14-null-notes",
        householdId: secondHhId,
        userId: aniId,
        idempotencyKey: kNullNotes,
        expenseId: rNull1.data![0]!.expense_id,
        tsFingerprint: computeExpensePayloadFingerprintTs({
          householdId: nullNotesArgs.p_household_id,
          title: nullNotesArgs.p_title,
          category: nullNotesArgs.p_category,
          amount: nullNotesArgs.p_amount,
          paidBy: nullNotesArgs.p_paid_by,
          splitMethod: nullNotesArgs.p_split_method,
          expenseDate: nullNotesArgs.p_expense_date,
          notes: nullNotesArgs.p_notes,
          shares: nullNotesArgs.p_shares,
        }),
      }
    );
  });
});
