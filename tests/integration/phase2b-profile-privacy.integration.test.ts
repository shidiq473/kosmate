/**
 * Integration test Phase 2B — Live Supabase RLS, Column-Level Grants (00008),
 * Profile Self-Management & Privacy Matrix Enforcement via Directory RPC.
 *
 * Menggunakan 5 akun uji `sec-*@kosmate.test` dari `supabase/seed.sql` dan
 * memulihkan nilai profil/privasi asli pada `afterAll`.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTodayDateInTimezone } from "@/domain";
import { rpcGetHouseholdMemberDirectory } from "@/lib/supabase/rpc";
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

describe("Phase 2B — Live Profile RLS, Column Guards (00008) & Privacy Directory Matrix", () => {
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
  let dodiId = "";

  let householdId = "";
  let foreignHouseholdId = "";
  let todayWib = "";

  let originalAniProfileName = "";
  let originalAniPrivacy: {
    phone: string | null;
    payment_info: string | null;
    phone_visibility: Database["public"]["Enums"]["contact_visibility_type"];
    payment_info_visibility: Database["public"]["Enums"]["payment_visibility_type"];
  } | null = null;

  beforeAll(async () => {
    const env = loadEnvLocal();
    supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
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
    cici = c.client;
    dodi = d.client; dodiId = d.userId;
    eka = e.client;
    todayWib = getTodayDateInTimezone("Asia/Jakarta");

    // Snapshot Ani's original profile & privacy so afterAll restores cleanly
    const { data: origProf } = await ani
      .from("profiles")
      .select("full_name")
      .eq("id", aniId)
      .single();
    originalAniProfileName = origProf!.full_name;

    const { data: origPsd } = await ani
      .from("profile_sensitive_details")
      .select("phone, payment_info, phone_visibility, payment_info_visibility")
      .eq("user_id", aniId)
      .single();
    originalAniPrivacy = origPsd;

    // Create isolated household for Phase 2B privacy matrix verification
    const { data: hh, error: hhErr } = await ani.rpc("create_household_with_admin", {
      p_name: "KosMelati Phase2B Privacy Test",
      p_timezone: "Asia/Jakarta",
    });
    expect(hhErr).toBeNull();
    householdId = hh![0]!.household_id;

    const { data: hhForeign, error: hhForeignErr } = await eka.rpc("create_household_with_admin", {
      p_name: "KosMawar Phase2B Foreign Test",
      p_timezone: "Asia/Jakarta",
    });
    expect(hhForeignErr).toBeNull();
    foreignHouseholdId = hhForeign![0]!.household_id;

    // Admit Budi, Cici, Dodi into householdId
    for (const joiner of [budi, cici, dodi]) {
      const rawCode = `KM-${randomBytes(4).toString("hex").toUpperCase()}`;
      const rawToken = randomBytes(24).toString("base64url");
      const { error: invErr } = await ani.from("household_invitations").insert({
        household_id: householdId,
        code_hash: sha256Hex(rawCode),
        code_hint: `${rawCode.slice(0, 5)}-••`,
        token_hash: sha256Hex(rawToken),
        role: "member",
        status: "pending",
        max_uses: 1,
        created_by: aniId,
        expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      });
      expect(invErr).toBeNull();

      const { error: joinErr } = await joiner.rpc("accept_household_invitation", {
        p_code_hash: sha256Hex(rawCode),
      });
      expect(joinErr).toBeNull();
    }

    // Create 1 expense paid by Ani Rp 100.000 split equally between Ani & Budi
    // => Budi owes Ani Rp 50.000 (counterparty), Cici has Rp 0 balance (non-counterparty)
    const { error: expErr } = await ani.rpc("create_expense_with_shares", {
      p_household_id: householdId,
      p_title: "Galon Phase2B",
      p_category: "gas_water",
      p_amount: 100_000,
      p_paid_by: aniId,
      p_split_method: "equal",
      p_expense_date: todayWib,
      p_notes: "Privacy counterparty test",
      p_shares: [
        { user_id: aniId, share_amount: "50000" },
        { user_id: budiId, share_amount: "50000" },
      ],
    });
    expect(expErr).toBeNull();

    // Dodi leaves household (balance Rp 0) -> becomes inactive ex-member
    const { error: leaveErr } = await dodi.rpc("deactivate_or_leave_member", {
      p_household_id: householdId,
      p_target_user_id: dodiId,
    });
    expect(leaveErr).toBeNull();
  });

  afterAll(async () => {
    if (ani && aniId && originalAniProfileName) {
      await ani
        .from("profiles")
        .update({ full_name: originalAniProfileName })
        .eq("id", aniId);
    }
    if (ani && aniId && originalAniPrivacy) {
      await ani
        .from("profile_sensitive_details")
        .update(originalAniPrivacy)
        .eq("user_id", aniId);
    }
  });

  it("pengguna dapat membaca & memperbarui nama tampilan sendiri, sementara created_at tetap utuh", async () => {
    const { data: before, error: readErr } = await ani
      .from("profiles")
      .select("id, full_name, created_at, updated_at")
      .eq("id", aniId)
      .single();
    expect(readErr).toBeNull();

    const updatedName = `Ani P2B ${Date.now().toString().slice(-4)}`;
    const { data: after, error: updErr } = await ani
      .from("profiles")
      .update({ full_name: updatedName })
      .eq("id", aniId)
      .select("id, full_name, created_at, updated_at")
      .single();
    expect(updErr).toBeNull();
    expect(after!.full_name).toBe(updatedName);
    expect(after!.created_at).toBe(before!.created_at);
  });

  it("memblokir anon, pembacaan sensitif lintas pengguna, serta modifikasi profil/privasi milik pengguna lain", async () => {
    // Anon blocked on both tables
    assertErrorContains((await anonClient.from("profiles").select("*")).error, "42501");
    assertErrorContains(
      (await anonClient.from("profile_sensitive_details").select("*")).error,
      "42501"
    );

    // Budi cannot read Ani's profile_sensitive_details
    const { data: budiReadAniPsd, error: budiReadPsdErr } = await budi
      .from("profile_sensitive_details")
      .select("*")
      .eq("user_id", aniId);
    expect(budiReadPsdErr).toBeNull();
    expect(budiReadAniPsd).toEqual([]);

    // Budi cannot update Ani's profiles
    const { data: budiUpdAniProf, error: budiUpdProfErr } = await budi
      .from("profiles")
      .update({ full_name: "Hacked Name" })
      .eq("id", aniId)
      .select("id");
    expect(budiUpdProfErr).toBeNull();
    expect(budiUpdAniProf).toEqual([]);

    // Budi cannot update or insert Ani's profile_sensitive_details
    const { data: budiUpdAniPsd, error: budiUpdPsdErr } = await budi
      .from("profile_sensitive_details")
      .update({ phone: "089999999999" })
      .eq("user_id", aniId)
      .select("user_id");
    expect(budiUpdPsdErr).toBeNull();
    expect(budiUpdAniPsd).toEqual([]);

    assertErrorContains(
      (
        await budi.from("profile_sensitive_details").insert({
          user_id: aniId,
          phone: "089999999999",
        })
      ).error,
      "42501"
    );
  });

  it("memblokir mutasi kolom sistem & penyetelan active_household_id lintas household (migration 00008)", async () => {
    // profiles system columns: id, created_at, updated_at
    assertErrorContains(
      (await ani.from("profiles").update({ id: budiId }).eq("id", aniId)).error,
      "42501"
    );
    assertErrorContains(
      (
        await ani
          .from("profiles")
          .update({ created_at: "2000-01-01T00:00:00Z" })
          .eq("id", aniId)
      ).error,
      "42501"
    );
    assertErrorContains(
      (
        await ani
          .from("profiles")
          .update({ updated_at: "2000-01-01T00:00:00Z" })
          .eq("id", aniId)
      ).error,
      "42501"
    );

    // profile_sensitive_details system columns: user_id, created_at, updated_at
    assertErrorContains(
      (
        await ani
          .from("profile_sensitive_details")
          .update({ user_id: budiId })
          .eq("user_id", aniId)
      ).error,
      "42501"
    );
    assertErrorContains(
      (
        await ani
          .from("profile_sensitive_details")
          .update({ created_at: "2000-01-01T00:00:00Z" })
          .eq("user_id", aniId)
      ).error,
      "42501"
    );
    assertErrorContains(
      (
        await ani
          .from("profile_sensitive_details")
          .update({ updated_at: "2000-01-01T00:00:00Z" })
          .eq("user_id", aniId)
      ).error,
      "42501"
    );

    // Foreign active_household_id rejected by trigger guard
    assertErrorContains(
      (
        await ani
          .from("profile_sensitive_details")
          .update({ active_household_id: foreignHouseholdId })
          .eq("user_id", aniId)
      ).error,
      "FORBIDDEN_ACTIVE_HOUSEHOLD"
    );

    // Invalid field values rejected by DB constraints/trigger
    assertErrorContains(
      (await ani.from("profiles").update({ full_name: "A" }).eq("id", aniId)).error,
      "INVALID_PROFILE_NAME"
    );
    assertErrorContains(
      (
        await ani
          .from("profiles")
          .update({ full_name: "A".repeat(105) })
          .eq("id", aniId)
      ).error,
      "INVALID_PROFILE_NAME"
    );
    assertErrorContains(
      (
        await ani
          .from("profile_sensitive_details")
          .update({ phone: "invalid-abc" })
          .eq("user_id", aniId)
      ).error,
      "INVALID_PHONE_FORMAT"
    );
    assertErrorContains(
      (
        await ani
          .from("profile_sensitive_details")
          .update({ payment_info: "X".repeat(205) })
          .eq("user_id", aniId)
      ).error,
      "INVALID_PAYMENT_INFO_LENGTH"
    );
  });

  it("menerapkan seluruh matriks visibilitas privacy settings pada RPC get_household_member_directory", async () => {
    const testPhone = "+62 812-3456-7890";
    const testPayment = "BCA 1234567890 a.n. Ani P2B";

    // Case 1: phone=private, payment_info=private
    const { error: c1Err } = await ani
      .from("profile_sensitive_details")
      .update({
        phone: testPhone,
        payment_info: testPayment,
        phone_visibility: "private",
        payment_info_visibility: "private",
      })
      .eq("user_id", aniId);
    expect(c1Err).toBeNull();

    const aniSelfC1 = (await rpcGetHouseholdMemberDirectory(ani, householdId)).data!.find(
      (m) => m.userId === aniId
    )!;
    expect(aniSelfC1.phone).toBe(testPhone);
    expect(aniSelfC1.paymentInfo).toBe(testPayment);

    const budiViewC1 = (await rpcGetHouseholdMemberDirectory(budi, householdId)).data!.find(
      (m) => m.userId === aniId
    )!;
    expect(budiViewC1.phone).toBeNull();
    expect(budiViewC1.paymentInfo).toBeNull();

    const ciciViewC1 = (await rpcGetHouseholdMemberDirectory(cici, householdId)).data!.find(
      (m) => m.userId === aniId
    )!;
    expect(ciciViewC1.phone).toBeNull();
    expect(ciciViewC1.paymentInfo).toBeNull();

    // Case 2: phone=household_active, payment_info=counterparties_only
    const { error: c2Err } = await ani
      .from("profile_sensitive_details")
      .update({
        phone_visibility: "household_active",
        payment_info_visibility: "counterparties_only",
      })
      .eq("user_id", aniId);
    expect(c2Err).toBeNull();

    const budiViewC2 = (await rpcGetHouseholdMemberDirectory(budi, householdId)).data!.find(
      (m) => m.userId === aniId
    )!;
    expect(budiViewC2.phone).toBe(testPhone);
    expect(budiViewC2.paymentInfo).toBe(testPayment); // counterparty (owes Ani Rp 50.000)

    const ciciViewC2 = (await rpcGetHouseholdMemberDirectory(cici, householdId)).data!.find(
      (m) => m.userId === aniId
    )!;
    expect(ciciViewC2.phone).toBe(testPhone);
    expect(ciciViewC2.paymentInfo).toBeNull(); // non-counterparty (balance Rp 0)

    // Case 3: payment_info=household_active
    const { error: c3Err } = await ani
      .from("profile_sensitive_details")
      .update({
        payment_info_visibility: "household_active",
      })
      .eq("user_id", aniId);
    expect(c3Err).toBeNull();

    const ciciViewC3 = (await rpcGetHouseholdMemberDirectory(cici, householdId)).data!.find(
      (m) => m.userId === aniId
    )!;
    expect(ciciViewC3.paymentInfo).toBe(testPayment);

    // Inactive ex-member Dodi & cross-household Eka cannot access directory at all
    assertErrorContains(
      (await rpcGetHouseholdMemberDirectory(dodi, householdId)).error,
      "FORBIDDEN_NOT_MEMBER"
    );
    assertErrorContains(
      (await rpcGetHouseholdMemberDirectory(eka, householdId)).error,
      "FORBIDDEN_NOT_MEMBER"
    );
  });
});
