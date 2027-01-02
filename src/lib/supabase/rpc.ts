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
  type ExpenseCategory,
  type ExpenseStatus,
  type HouseholdRole,
  type InvitationStatus,
  type MemberStatus,
  type MoneyString,
  type SettlementStatus,
  type SplitMethod,
  assertPositiveTransactionAmount,
  toMoneyString,
} from "@/domain";
import type { Database, Json } from "@/types/database.types";

const SIGNED_INTEGER_REGEX = /^(0|-?[1-9][0-9]*)$/;

export type KosMateSupabaseClient = SupabaseClient<Database>;

export interface CreateHouseholdRpcInput {
  name: string;
  description?: string | null;
  address?: string | null;
  timezone: string;
  idempotencyKey?: string | null;
}

export interface CreateHouseholdRpcResult {
  householdId: string;
  replayed: boolean;
}

export interface CreateInvitationRpcInput {
  householdId: string;
  codeHash: string;
  codeHint: string;
  tokenHash: string;
  role: HouseholdRole;
  invitedEmail?: string | null;
  expiresInHours: number;
}

export interface CreateInvitationRpcResult {
  invitationId: string;
  expiresAt: string;
}

export interface RevokeInvitationRpcResult {
  invitationId: string;
  status: InvitationStatus;
  revokedAt: string;
}

export type InvitationPreviewStatus =
  | "valid"
  | "not_found"
  | "revoked"
  | "already_used"
  | "expired"
  | "email_mismatch"
  | "already_member";

export interface InvitationHashLookupInput {
  tokenHash?: string | null;
  codeHash?: string | null;
}

export interface PreviewInvitationRpcResult {
  previewStatus: InvitationPreviewStatus;
  householdId: string | null;
  householdName: string | null;
  householdTimezone: string | null;
  assignedRole: HouseholdRole | null;
  inviterName: string | null;
  expiresAt: string | null;
  emailRestricted: boolean;
}

export interface AcceptInvitationRpcResult {
  householdId: string;
  role: HouseholdRole;
}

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

export interface CreateExpenseRpcInput {
  householdId: string;
  title: string;
  category: ExpenseCategory;
  amount: bigint;
  paidBy: string;
  splitMethod: SplitMethod;
  expenseDate: string;
  notes?: string | null;
  shares: readonly CalculatedExpenseShare[];
  idempotencyKey?: string | null;
}

export interface CreateExpenseRpcResult {
  expenseId: string;
  version: number;
  replayed: boolean;
}

export interface AmendExpenseRpcInput {
  expenseId: string;
  title: string;
  category: ExpenseCategory;
  amount: bigint;
  paidBy: string;
  splitMethod: SplitMethod;
  expenseDate: string;
  notes?: string | null;
  amendReason: string;
  shares: readonly CalculatedExpenseShare[];
}

export interface AmendExpenseRpcResult {
  newExpenseId: string;
  previousExpenseId: string;
  version: number;
}

export interface VoidExpenseRpcInput {
  expenseId: string;
  reason: string;
}

export interface VoidExpenseRpcResult {
  expenseId: string;
  status: ExpenseStatus;
  voidedAt: string;
}

export interface RecordSettlementRpcInput {
  householdId: string;
  payerId: string;
  payeeId: string;
  amount: bigint;
  paymentDate: string;
  paymentMethod?: string | null;
  notes?: string | null;
  idempotencyKey: string;
}

export interface RecordSettlementRpcResult {
  settlementId: string;
  status: SettlementStatus;
  replayed: boolean;
}

export interface ConfirmSettlementRpcResult {
  settlementId: string;
  status: SettlementStatus;
  confirmedAt: string;
}

export interface CancelPendingSettlementRpcInput {
  settlementId: string;
  reason?: string | null;
}

export interface CancelPendingSettlementRpcResult {
  settlementId: string;
  status: SettlementStatus;
  cancelledAt: string;
}

export interface ReverseCompletedSettlementRpcInput {
  settlementId: string;
  reason: string;
  idempotencyKey: string;
}

export interface ReverseCompletedSettlementRpcResult {
  originalSettlementId: string;
  reversalSettlementId: string;
  reversedAt: string;
}

export type SettlementFollowUpAction = "remind" | "escalate";

export interface RemindOrEscalateSettlementRpcInput {
  settlementId: string;
  action: SettlementFollowUpAction;
  note?: string | null;
}

export interface RemindOrEscalateSettlementRpcResult {
  settlementId: string;
  actionApplied: string;
  actionAt: string;
}

export interface UpdateHouseholdMemberRoleRpcInput {
  householdId: string;
  targetUserId: string;
  newRole: HouseholdRole;
}

export interface UpdateHouseholdMemberRoleRpcResult {
  userId: string;
  role: HouseholdRole;
}

export interface DeactivateOrLeaveMemberRpcInput {
  householdId: string;
  targetUserId: string;
}

export interface DeactivateOrLeaveMemberRpcResult {
  userId: string;
  status: MemberStatus;
  leftAt: string;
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
 * Wrapper bertipe ketat untuk RPC #1 `create_household_with_admin`.
 */
export async function rpcCreateHouseholdWithAdmin(
  client: KosMateSupabaseClient,
  input: CreateHouseholdRpcInput
): Promise<{
  data: CreateHouseholdRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("create_household_with_admin", {
    p_name: input.name,
    p_description: input.description ?? undefined,
    p_address: input.address ?? undefined,
    p_timezone: input.timezone,
    p_idempotency_key: input.idempotencyKey ?? undefined,
  });

  if (error || !data || !data[0]?.household_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      householdId: data[0].household_id,
      replayed: Boolean(data[0].replayed),
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC `create_household_invitation` (khusus admin).
 */
export async function rpcCreateHouseholdInvitation(
  client: KosMateSupabaseClient,
  input: CreateInvitationRpcInput
): Promise<{
  data: CreateInvitationRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("create_household_invitation", {
    p_household_id: input.householdId,
    p_code_hash: input.codeHash,
    p_code_hint: input.codeHint,
    p_token_hash: input.tokenHash,
    p_role: input.role,
    p_invited_email: input.invitedEmail ?? undefined,
    p_expires_in_hours: input.expiresInHours,
  });

  if (error || !data || !data[0]?.invitation_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      invitationId: data[0].invitation_id,
      expiresAt: data[0].expires_at,
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC `revoke_household_invitation` (khusus admin).
 */
export async function rpcRevokeHouseholdInvitation(
  client: KosMateSupabaseClient,
  householdId: string,
  invitationId: string
): Promise<{
  data: RevokeInvitationRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("revoke_household_invitation", {
    p_household_id: householdId,
    p_invitation_id: invitationId,
  });

  if (error || !data || !data[0]?.invitation_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      invitationId: data[0].invitation_id,
      status: data[0].status,
      revokedAt: data[0].revoked_at,
    },
    error: null,
  };
}

const VALID_PREVIEW_STATUSES = new Set<InvitationPreviewStatus>([
  "valid",
  "not_found",
  "revoked",
  "already_used",
  "expired",
  "email_mismatch",
  "already_member",
]);

/**
 * Wrapper bertipe ketat untuk RPC `preview_household_invitation` (STABLE).
 * Mempertahankan nullability ketat agar metadata household tetap null bila ditolak.
 */
export async function rpcPreviewHouseholdInvitation(
  client: KosMateSupabaseClient,
  input: InvitationHashLookupInput
): Promise<{
  data: PreviewInvitationRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("preview_household_invitation", {
    p_token_hash: input.tokenHash ?? undefined,
    p_code_hash: input.codeHash ?? undefined,
  });

  if (error || !data || !data[0]) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  const row = data[0];
  const previewStatus: InvitationPreviewStatus = VALID_PREVIEW_STATUSES.has(
    row.preview_status as InvitationPreviewStatus
  )
    ? (row.preview_status as InvitationPreviewStatus)
    : "not_found";

  return {
    data: {
      previewStatus,
      householdId: row.household_id ?? null,
      householdName: row.household_name ?? null,
      householdTimezone: row.household_timezone ?? null,
      assignedRole: row.assigned_role ?? null,
      inviterName: row.inviter_name ?? null,
      expiresAt: row.expires_at ?? null,
      emailRestricted: Boolean(row.email_restricted),
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #2 `accept_household_invitation`.
 */
export async function rpcAcceptHouseholdInvitation(
  client: KosMateSupabaseClient,
  input: InvitationHashLookupInput
): Promise<{
  data: AcceptInvitationRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("accept_household_invitation", {
    p_token_hash: input.tokenHash ?? undefined,
    p_code_hash: input.codeHash ?? undefined,
  });

  if (error || !data || !data[0]?.household_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      householdId: data[0].household_id,
      role: data[0].role,
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #3 `update_household_member_role`.
 */
export async function rpcUpdateHouseholdMemberRole(
  client: KosMateSupabaseClient,
  input: UpdateHouseholdMemberRoleRpcInput
): Promise<{
  data: UpdateHouseholdMemberRoleRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("update_household_member_role", {
    p_household_id: input.householdId,
    p_target_user_id: input.targetUserId,
    p_new_role: input.newRole,
  });

  if (error || !data || !data[0]?.user_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      userId: data[0].user_id,
      role: data[0].role,
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #4 `deactivate_or_leave_member`.
 */
export async function rpcDeactivateOrLeaveMember(
  client: KosMateSupabaseClient,
  input: DeactivateOrLeaveMemberRpcInput
): Promise<{
  data: DeactivateOrLeaveMemberRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("deactivate_or_leave_member", {
    p_household_id: input.householdId,
    p_target_user_id: input.targetUserId,
  });

  if (error || !data || !data[0]?.user_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      userId: data[0].user_id,
      status: data[0].status,
      leftAt: data[0].left_at,
    },
    error: null,
  };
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
  notes?: string | null
): Promise<{ data: CompleteChoreRpcResult | null; error: { code?: string; message: string } | null }> {
  const { data, error } = await client.rpc("complete_chore_and_schedule_next", {
    p_assignment_id: assignmentId,
    p_notes: notes ?? undefined,
  });
  if (error || !data || !data[0]?.completed_assignment_id) {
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
 * Wrapper bertipe ketat untuk RPC #7 `create_expense_with_shares` (10 parameter, migration 00011).
 */
export async function rpcCreateExpenseWithShares(
  client: KosMateSupabaseClient,
  input: CreateExpenseRpcInput
): Promise<{
  data: CreateExpenseRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("create_expense_with_shares", {
    p_household_id: input.householdId,
    p_title: input.title,
    p_category: input.category,
    p_amount: bigintToRpcNumber(input.amount),
    p_paid_by: input.paidBy,
    p_split_method: input.splitMethod,
    p_expense_date: input.expenseDate,
    p_notes: input.notes ?? "",
    p_shares: serializeSharesForExpenseRpc(input.shares),
    p_idempotency_key: input.idempotencyKey ?? undefined,
  });

  if (error || !data || !data[0]?.expense_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      expenseId: data[0].expense_id,
      version: data[0].version,
      replayed: Boolean(data[0].replayed),
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #8 `amend_expense_with_shares`.
 */
export async function rpcAmendExpenseWithShares(
  client: KosMateSupabaseClient,
  input: AmendExpenseRpcInput
): Promise<{
  data: AmendExpenseRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("amend_expense_with_shares", {
    p_expense_id: input.expenseId,
    p_title: input.title,
    p_category: input.category,
    p_amount: bigintToRpcNumber(input.amount),
    p_paid_by: input.paidBy,
    p_split_method: input.splitMethod,
    p_expense_date: input.expenseDate,
    p_notes: input.notes ?? "",
    p_amend_reason: input.amendReason,
    p_shares: serializeSharesForExpenseRpc(input.shares),
  });

  if (error || !data || !data[0]?.new_expense_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      newExpenseId: data[0].new_expense_id,
      previousExpenseId: data[0].previous_expense_id,
      version: data[0].version,
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #9 `void_expense`.
 */
export async function rpcVoidExpense(
  client: KosMateSupabaseClient,
  input: VoidExpenseRpcInput
): Promise<{
  data: VoidExpenseRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("void_expense", {
    p_expense_id: input.expenseId,
    p_reason: input.reason,
  });

  if (error || !data || !data[0]?.expense_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      expenseId: data[0].expense_id,
      status: data[0].status,
      voidedAt: data[0].voided_at,
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #10 `record_settlement`.
 */
export async function rpcRecordSettlement(
  client: KosMateSupabaseClient,
  input: RecordSettlementRpcInput
): Promise<{
  data: RecordSettlementRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("record_settlement", {
    p_household_id: input.householdId,
    p_payer_id: input.payerId,
    p_payee_id: input.payeeId,
    p_amount: bigintToRpcNumber(input.amount),
    p_payment_date: input.paymentDate,
    p_payment_method: input.paymentMethod ?? "",
    p_notes: input.notes ?? "",
    p_idempotency_key: input.idempotencyKey,
  });

  if (error || !data || !data[0]?.settlement_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      settlementId: data[0].settlement_id,
      status: data[0].status,
      replayed: Boolean(data[0].replayed),
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #11 `confirm_settlement`.
 */
export async function rpcConfirmSettlement(
  client: KosMateSupabaseClient,
  settlementId: string
): Promise<{
  data: ConfirmSettlementRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("confirm_settlement", {
    p_settlement_id: settlementId,
  });

  if (error || !data || !data[0]?.settlement_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      settlementId: data[0].settlement_id,
      status: data[0].status,
      confirmedAt: data[0].confirmed_at,
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #12 `cancel_pending_settlement`.
 */
export async function rpcCancelPendingSettlement(
  client: KosMateSupabaseClient,
  input: CancelPendingSettlementRpcInput
): Promise<{
  data: CancelPendingSettlementRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("cancel_pending_settlement", {
    p_settlement_id: input.settlementId,
    p_reason: input.reason ?? undefined,
  });

  if (error || !data || !data[0]?.settlement_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      settlementId: data[0].settlement_id,
      status: data[0].status,
      cancelledAt: data[0].cancelled_at,
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #13 `reverse_completed_settlement`.
 */
export async function rpcReverseCompletedSettlement(
  client: KosMateSupabaseClient,
  input: ReverseCompletedSettlementRpcInput
): Promise<{
  data: ReverseCompletedSettlementRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc("reverse_completed_settlement", {
    p_settlement_id: input.settlementId,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey,
  });

  if (error || !data || !data[0]?.reversal_settlement_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      originalSettlementId: data[0].original_settlement_id,
      reversalSettlementId: data[0].reversal_settlement_id,
      reversedAt: data[0].reversed_at,
    },
    error: null,
  };
}

/**
 * Wrapper bertipe ketat untuk RPC #14 `remind_or_escalate_pending_settlement`.
 */
export async function rpcRemindOrEscalatePendingSettlement(
  client: KosMateSupabaseClient,
  input: RemindOrEscalateSettlementRpcInput
): Promise<{
  data: RemindOrEscalateSettlementRpcResult | null;
  error: { code?: string; message: string } | null;
}> {
  const { data, error } = await client.rpc(
    "remind_or_escalate_pending_settlement",
    {
      p_settlement_id: input.settlementId,
      p_action: input.action,
      p_note: input.note ?? undefined,
    }
  );

  if (error || !data || !data[0]?.settlement_id) {
    return { data: null, error: error ?? { message: "EMPTY_RPC_RESPONSE" } };
  }

  return {
    data: {
      settlementId: data[0].settlement_id,
      actionApplied: data[0].action_applied,
      actionAt: data[0].action_at,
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
