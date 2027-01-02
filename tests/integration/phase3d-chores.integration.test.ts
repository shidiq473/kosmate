/**
 * Live Supabase Integration Suite — Phase 3D Chore Scheduler
 *
 * Tests master chore CRUD, recurring assignment scheduling, duplicate cycle
 * rejection, RPC `complete_chore_and_schedule_next`, HIGH-01 direct UPDATE
 * revocation on `chore_assignments`, RBAC, and cross-household isolation
 * against live Supabase (`rmczgjbaeozflinrbgrk`).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDaysToIsoDate, getTodayDateInTimezone } from "@/domain";
import {
  executeCompleteChoreAssignmentForUser,
  executeCreateChoreTemplateForUser,
  executeDeletePendingChoreAssignmentForUser,
  executeScheduleChoreAssignmentForUser,
  executeUpdateChoreTemplateForUser,
} from "@/features/chores/service";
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

describe("Phase 3D — Live Chore Scheduler, Recurring RPC & HIGH-01 Verification", () => {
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
  let todayWib = "";
  let weeklyChoreId = "";
  let inactiveChoreId = "";
  let firstAssignmentId = "";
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
      p_name: `Kos Phase3D Main ${runId}`,
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: randomUUID(),
    });
    hhMainId = hhMain![0]!.household_id;
    await inviteAndJoin(ani, hhMainId, budi);
    await inviteAndJoin(ani, hhMainId, cici);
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

  it("1. allows admin to create, update, and deactivate master chores while rejecting non-admin and cross-household callers", async () => {
    const created = await executeCreateChoreTemplateForUser(ani, aniId, {
      householdId: hhMainId,
      title: `Buang Sampah ${runId}`,
      description: "Sampah dapur & ruang tengah",
      frequency: "weekly",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    weeklyChoreId = created.choreId;

    const updated = await executeUpdateChoreTemplateForUser(ani, aniId, {
      householdId: hhMainId,
      choreId: weeklyChoreId,
      title: `Buang Sampah Rutin ${runId}`,
      description: "Setiap minggu taruh di depan pagar",
      frequency: "weekly",
      isActive: true,
    });
    expect(updated.ok).toBe(true);

    const inactive = await executeCreateChoreTemplateForUser(ani, aniId, {
      householdId: hhMainId,
      title: `Tugas Nonaktif ${runId}`,
      description: "",
      frequency: "once",
    });
    expect(inactive.ok).toBe(true);
    if (!inactive.ok) return;
    inactiveChoreId = inactive.choreId;

    const deactivated = await executeUpdateChoreTemplateForUser(ani, aniId, {
      householdId: hhMainId,
      choreId: inactiveChoreId,
      title: `Tugas Nonaktif ${runId}`,
      description: "",
      frequency: "once",
      isActive: false,
    });
    expect(deactivated.ok).toBe(true);

    // Non-admin member Budi rejected
    const budiCreate = await executeCreateChoreTemplateForUser(budi, budiId, {
      householdId: hhMainId,
      title: "Dibajak Budi",
      description: "",
      frequency: "daily",
    });
    expect(budiCreate.ok).toBe(false);
    if (!budiCreate.ok) expect(budiCreate.errorCode).toBe("FORBIDDEN_NOT_ADMIN");

    // Cross-household Eka rejected
    const ekaCreate = await executeCreateChoreTemplateForUser(eka, ekaId, {
      householdId: hhMainId,
      title: "Dibajak Eka",
      description: "",
      frequency: "daily",
    });
    expect(ekaCreate.ok).toBe(false);
    if (!ekaCreate.ok) expect(ekaCreate.errorCode).toBe("FORBIDDEN_NOT_MEMBER");
  });

  it("2. schedules assignments, enforces unique cycle & active chore guards, and blocks non-admin/foreign inserts", async () => {
    const sched = await executeScheduleChoreAssignmentForUser(ani, aniId, {
      householdId: hhMainId,
      choreId: weeklyChoreId,
      assignedTo: budiId,
      scheduledDate: todayWib,
      dueTime: "21:00",
      notes: "Kantong sampah di bawah wastafel",
    });
    expect(sched.ok).toBe(true);
    if (!sched.ok) return;
    firstAssignmentId = sched.assignmentId;

    // Duplicate (chore_id, scheduled_date) rejected with DUPLICATE_CHORE_CYCLE
    const dup = await executeScheduleChoreAssignmentForUser(ani, aniId, {
      householdId: hhMainId,
      choreId: weeklyChoreId,
      assignedTo: ciciId,
      scheduledDate: todayWib,
      dueTime: "22:00",
      notes: "",
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.errorCode).toBe("DUPLICATE_CHORE_CYCLE");

    // Inactive master chore rejected
    const schedInactive = await executeScheduleChoreAssignmentForUser(
      ani,
      aniId,
      {
        householdId: hhMainId,
        choreId: inactiveChoreId,
        assignedTo: budiId,
        scheduledDate: todayWib,
        dueTime: "21:00",
        notes: "",
      }
    );
    expect(schedInactive.ok).toBe(false);
    if (!schedInactive.ok) {
      expect(schedInactive.errorCode).toBe("CHORE_INACTIVE");
    }

    // Non-admin Budi cannot schedule
    const budiSched = await executeScheduleChoreAssignmentForUser(budi, budiId, {
      householdId: hhMainId,
      choreId: weeklyChoreId,
      assignedTo: budiId,
      scheduledDate: addDaysToIsoDate(todayWib, 14),
      dueTime: "21:00",
      notes: "",
    });
    expect(budiSched.ok).toBe(false);
    if (!budiSched.ok) expect(budiSched.errorCode).toBe("FORBIDDEN_NOT_ADMIN");
  });

  it("3. enforces HIGH-01 direct UPDATE revocation, completes via RPC with auto next cycle, and isolates households", async () => {
    // HIGH-01: direct UPDATE on chore_assignments is revoked (42501)
    const { error: directUpdErr } = await budi
      .from("chore_assignments")
      .update({ status: "completed" })
      .eq("id", firstAssignmentId);
    expect(directUpdErr?.code).toBe("42501");

    // 3rd-party member Cici cannot complete Budi's task
    const ciciComplete = await executeCompleteChoreAssignmentForUser(
      cici,
      ciciId,
      {
        householdId: hhMainId,
        assignmentId: firstAssignmentId,
        notes: "Bukan tugas Cici",
      }
    );
    expect(ciciComplete.ok).toBe(false);
    if (!ciciComplete.ok) {
      expect(ciciComplete.errorCode).toBe("FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN");
    }

    // Assignee Budi completes weekly task via RPC -> auto-schedules +7 days
    const done = await executeCompleteChoreAssignmentForUser(budi, budiId, {
      householdId: hhMainId,
      assignmentId: firstAssignmentId,
      notes: "Sudah dibuang sore tadi",
    });
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.completedAssignmentId).toBe(firstAssignmentId);
    expect(done.nextAssignmentId).toBeTruthy();

    const { data: completedRow } = await ani
      .from("chore_assignments")
      .select("status, completed_by, completed_at, notes")
      .eq("id", firstAssignmentId)
      .single();
    expect(completedRow?.status).toBe("completed");
    expect(completedRow?.completed_by).toBe(budiId);
    expect(completedRow?.completed_at).toBeTruthy();
    expect(completedRow?.notes).toBe("Sudah dibuang sore tadi");

    const { data: nextRow } = await ani
      .from("chore_assignments")
      .select("status, scheduled_date, assigned_to")
      .eq("id", done.nextAssignmentId!)
      .single();
    expect(nextRow?.status).toBe("pending");
    expect(nextRow?.scheduled_date).toBe(addDaysToIsoDate(todayWib, 7));
    expect(nextRow?.assigned_to).toBe(budiId);

    // Admin cannot delete already-completed assignment via deletePending helper
    const delDone = await executeDeletePendingChoreAssignmentForUser(ani, aniId, {
      householdId: hhMainId,
      assignmentId: firstAssignmentId,
    });
    expect(delDone.ok).toBe(false);
    if (!delDone.ok) {
      expect(delDone.errorCode).toBe("CHORE_ASSIGNMENT_NOT_PENDING");
    }

    // Admin deletes the newly auto-scheduled pending assignment cleanly
    const delNext = await executeDeletePendingChoreAssignmentForUser(ani, aniId, {
      householdId: hhMainId,
      assignmentId: done.nextAssignmentId!,
    });
    expect(delNext.ok).toBe(true);

    // Cross-household isolation: Eka reads 0 rows and is rejected on completion
    const { data: ekaChores } = await eka
      .from("chores")
      .select("id")
      .eq("household_id", hhMainId);
    expect(ekaChores).toEqual([]);

    const { data: ekaAssign } = await eka
      .from("chore_assignments")
      .select("id")
      .eq("household_id", hhMainId);
    expect(ekaAssign).toEqual([]);

    const ekaComplete = await executeCompleteChoreAssignmentForUser(eka, ekaId, {
      householdId: hhMainId,
      assignmentId: firstAssignmentId,
      notes: "",
    });
    expect(ekaComplete.ok).toBe(false);
    if (!ekaComplete.ok) {
      expect(ekaComplete.errorCode).toBe("FORBIDDEN_NOT_MEMBER");
    }
  });
});
