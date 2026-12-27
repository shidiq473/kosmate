/**
 * Strict Typed Supabase RPC & BIGINT Boundary Mappers (MEDIUM-04).
 *
 * File `src/types/database.types.ts` adalah hasil generator otomatis Supabase dan
 * tidak diedit manual. Modul ini menutup dua keterbatasan generator PostgREST:
 * 1. Nullability kolom `RETURNS TABLE` yang bisa mengembalikan `NULL`
 *    (`phone`, `payment_info`, `next_assignment_id`).
 * 2. Konversi aman kolom PostgreSQL `BIGINT` ke domain `bigint` & `MoneyString`
 *    tanpa mengizinkan floating-point atau nilai di luar safe integer.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DomainError,
  type CalculatedExpenseShare,
  type HouseholdRole,
  type MemberStatus,
  type MoneyString,
  assertPositiveTransactionAmount,
  toMoneyString,
} from "@/domain";
import type { Database, Json } from "@/types/database.types";

const SIGNED_INTEGER_REGEX = /^(0|-?[1-9][0-9]*)$/;

export type KosMateSupabaseClient = SupabaseClient<Database>;

export interface MemberDirectoryRow {
  userId: string;
  fullName: string;
  role: HouseholdRole;
  status: MemberStatus;
  joinedAt: string;
  phone: string | null;
  paymentInfo: string | null;
}

export interface CompleteChoreRpcResult {
  completedAssignmentId: string;
  nextAssignmentId: string | null;
}

export interface HouseholdMemberBalanceRecord {
  householdId: string;
  userId: string;
  role: HouseholdRole;
  status: MemberStatus;
  totalPaid: bigint;
  totalPaidStr: MoneyString;
  totalShare: bigint;
  totalShareStr: MoneyString;
  totalCompletedOut: bigint;
  totalCompletedOutStr: MoneyString;
  totalCompletedIn: bigint;
  totalCompletedInStr: MoneyString;
  confirmedBalance: bigint;
  confirmedBalanceStr: MoneyString;
  pendingOut: bigint;
  pendingOutStr: MoneyString;
  pendingIn: bigint;
  pendingInStr: MoneyString;
  projectedBalance: bigint;
  projectedBalanceStr: MoneyString;
  availableDebtToSettle: bigint;
  availableDebtToSettleStr: MoneyString;
  availableCreditToReceive: bigint;
  availableCreditToReceiveStr: MoneyString;
}

export type ExpenseShareRpcPayloadItem = {
  [key: string]: Json | undefined;
  user_id: string;
  share_amount: MoneyString;
  percentage_bps?: number;
};

/**
 * Mengonversi nilai kolom BIGINT dari response Supabase/PostgREST menjadi `bigint` murni.
 * Menolak floating-point, NaN, Infinity, null/undefined, serta number tidak aman.
 */
export function dbIntToBigInt(value: number | string | bigint | null | undefined): bigint {
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new DomainError(
        "INVALID_MONEY_FORMAT",
        "Nilai moneter dari database bukan integer aman."
      );
    }
    return BigInt(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!SIGNED_INTEGER_REGEX.test(trimmed)) {
      throw new DomainError(
        "INVALID_MONEY_FORMAT",
        "String moneter dari database bukan format integer valid."
      );
    }
    return BigInt(trimmed);
  }
  throw new DomainError(
    "INVALID_MONEY_FORMAT",
    "Nilai moneter dari database kosong atau tidak valid."
  );
}

/**
 * Mengonversi nilai kolom BIGINT dari database ke `MoneyString` (transport JSON).
 */
export function dbIntToMoneyString(
  value: number | string | bigint | null | undefined
): MoneyString {
  return toMoneyString(dbIntToBigInt(value));
}

/**
 * Mengonversi `bigint` transaksi tunggal (<= Rp 50.000.000) menjadi `number`
 * khusus untuk memenuhi argumen generated RPC `p_amount: number` PostgREST.
 */
export function bigintToRpcNumber(amount: bigint): number {
  const validated = assertPositiveTransactionAmount(amount);
  const asNum = Number(validated);
  if (!Number.isSafeInteger(asNum)) {
    throw new DomainError(
      "AMOUNT_OUT_OF_RANGE",
      "Nominal melampaui batas safe integer transport RPC."
    );
  }
  return asNum;
}

/**
 * Menserialisasi hasil kalkulasi share domain menjadi payload JSONB RPC expense
 * dengan `share_amount` berupa `MoneyString` integer murni.
 */
export function serializeSharesForExpenseRpc(
  shares: readonly CalculatedExpenseShare[]
): ExpenseShareRpcPayloadItem[] {
  return shares.map((s) => {
    const item: ExpenseShareRpcPayloadItem = {
      user_id: s.userId,
      share_amount: toMoneyString(s.shareAmount),
    };
    if (s.percentageBps !== null) {
      item.percentage_bps = Number(s.percentageBps);
    }
    return item;
  });
}

/**
 * Wrapper bertipe ketat untuk RPC #5 `get_household_member_directory`
 * dengan nullability akurat pada `phone` dan `paymentInfo`.
 */
export async function rpcGetHouseholdMemberDirectory(
  client: KosMateSupabaseClient,
  householdId: string
): Promise<{ data: MemberDirectoryRow[] | null; error: { code?: string; message: string } | null }> {
  const { data, error } = await client.rpc("get_household_member_directory", {
    p_household_id: householdId,
  });
  if (error || !data) {
    return { data: null, error };
  }
  return {
    data: data.map((row) => ({
      userId: row.user_id,
      fullName: row.full_name,
      role: row.role,
      status: row.status,
      joinedAt: row.joined_at,
      phone: row.phone ?? null,
      paymentInfo: row.payment_info ?? null,
    })),
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #6 `complete_chore_and_schedule_next`
 * dengan nullability akurat pada `nextAssignmentId`.
 */
export async function rpcCompleteChoreAndScheduleNext(
  client: KosMateSupabaseClient,
  assignmentId: string,
  notes?: string
): Promise<{ data: CompleteChoreRpcResult | null; error: { code?: string; message: string } | null }> {
  const { data, error } = await client.rpc("complete_chore_and_schedule_next", {
    p_assignment_id: assignmentId,
    p_notes: notes,
  });
  if (error || !data || !data[0]) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }
  return {
    data: {
      completedAssignmentId: data[0].completed_assignment_id,
      nextAssignmentId: data[0].next_assignment_id ?? null,
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk view `public.household_member_balances`
 * yang mengonversi seluruh nilai BIGINT ke pasangan `bigint` & `MoneyString`.
 */
export async function queryHouseholdMemberBalances(
  client: KosMateSupabaseClient,
  householdId: string
): Promise<{
  data: HouseholdMemberBalanceRecord[] | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client
    .from("household_member_balances")
    .select("*")
    .eq("household_id", householdId);

  if (error || !data) {
    return { data: null, error };
  }

  return {
    data: data.map((row) => {
      if (!row.household_id || !row.user_id || !row.role || !row.status) {
        throw new DomainError(
          "LEDGER_IMBALANCE",
          "Baris saldo anggota dari database tidak lengkap."
        );
      }
      const totalPaid = dbIntToBigInt(row.total_paid);
      const totalShare = dbIntToBigInt(row.total_share);
      const totalCompletedOut = dbIntToBigInt(row.total_completed_out);
      const totalCompletedIn = dbIntToBigInt(row.total_completed_in);
      const confirmedBalance = dbIntToBigInt(row.confirmed_balance);
      const pendingOut = dbIntToBigInt(row.pending_out);
      const pendingIn = dbIntToBigInt(row.pending_in);
      const projectedBalance = dbIntToBigInt(row.projected_balance);
      const availableDebtToSettle = dbIntToBigInt(row.available_debt_to_settle);
      const availableCreditToReceive = dbIntToBigInt(row.available_credit_to_receive);

      return {
        householdId: row.household_id,
        userId: row.user_id,
        role: row.role,
        status: row.status,
        totalPaid,
        totalPaidStr: toMoneyString(totalPaid),
        totalShare,
        totalShareStr: toMoneyString(totalShare),
        totalCompletedOut,
        totalCompletedOutStr: toMoneyString(totalCompletedOut),
        totalCompletedIn,
        totalCompletedInStr: toMoneyString(totalCompletedIn),
        confirmedBalance,
        confirmedBalanceStr: toMoneyString(confirmedBalance),
        pendingOut,
        pendingOutStr: toMoneyString(pendingOut),
        pendingIn,
        pendingInStr: toMoneyString(pendingIn),
        projectedBalance,
        projectedBalanceStr: toMoneyString(projectedBalance),
        availableDebtToSettle,
        availableDebtToSettleStr: toMoneyString(availableDebtToSettle),
        availableCreditToReceive,
        availableCreditToReceiveStr: toMoneyString(availableCreditToReceive),
      };
    }),
    error: null,
  };
}
