import { describe, expect, it, vi } from "vitest";
import { DomainError, calculateExpenseShares } from "@/domain";
import {
  type KosMateSupabaseClient,
  bigintToRpcNumber,
  dbIntToBigInt,
  dbIntToMoneyString,
  queryHouseholdMemberBalances,
  rpcAcceptHouseholdInvitation,
  rpcAmendExpenseWithShares,
  rpcCancelPendingSettlement,
  rpcCompleteChoreAndScheduleNext,
  rpcConfirmSettlement,
  rpcCreateExpenseWithShares,
  rpcCreateHouseholdInvitation,
  rpcCreateHouseholdWithAdmin,
  rpcDeactivateOrLeaveMember,
  rpcGetHouseholdMemberDirectory,
  rpcPreviewHouseholdInvitation,
  rpcRecordSettlement,
  rpcRemindOrEscalatePendingSettlement,
  rpcReverseCompletedSettlement,
  rpcRevokeHouseholdInvitation,
  rpcUpdateHouseholdMemberRole,
  rpcVoidExpense,
  serializeSharesForExpenseRpc,
} from "@/lib/supabase/rpc";

describe("Phase 1.1 — Strict Supabase RPC & BIGINT boundary mappers (MEDIUM-04)", () => {
  it("converts valid integer values accurately to bigint and MoneyString", () => {
    expect(dbIntToBigInt(0)).toBe(0n);
    expect(dbIntToBigInt(-125_000)).toBe(-125_000n);
    expect(dbIntToBigInt("50000000")).toBe(50_000_000n);
    expect(dbIntToBigInt("999999999999999999")).toBe(999_999_999_999_999_999n);
    expect(dbIntToMoneyString(-33_334)).toBe("-33334");
    expect(bigintToRpcNumber(50_000_000n)).toBe(50_000_000);
  });

  it("rejects floats, NaN, unsafe integers, and invalid strings", () => {
    expect(() => dbIntToBigInt(100.5)).toThrow(DomainError);
    expect(() => dbIntToBigInt(Number.NaN)).toThrow(DomainError);
    expect(() => dbIntToBigInt(Number.MAX_SAFE_INTEGER + 1)).toThrow(DomainError);
    expect(() => dbIntToBigInt("100.00")).toThrow(DomainError);
    expect(() => dbIntToBigInt("1e6")).toThrow(DomainError);
    expect(() => dbIntToBigInt(null)).toThrow(DomainError);
    expect(() => bigintToRpcNumber(0n)).toThrow(DomainError);
    expect(() => bigintToRpcNumber(50_000_001n)).toThrow(DomainError);
  });

  it("serializes equal and percentage shares cleanly for RPC JSONB payload", () => {
    const eq = calculateExpenseShares({
      method: "equal",
      totalAmount: 100_000n,
      participantIds: ["u-b", "u-a", "u-c"],
    });
    expect(serializeSharesForExpenseRpc(eq)).toEqual([
      { user_id: "u-a", share_amount: "33334" },
      { user_id: "u-b", share_amount: "33333" },
      { user_id: "u-c", share_amount: "33333" },
    ]);

    const pct = calculateExpenseShares({
      method: "percentage",
      totalAmount: 10_000n,
      shares: [
        { userId: "u-a", percentageBps: 3333n },
        { userId: "u-b", percentageBps: 3333n },
        { userId: "u-c", percentageBps: 3334n },
      ],
    });
    expect(serializeSharesForExpenseRpc(pct)).toEqual([
      { user_id: "u-a", share_amount: "3333", percentage_bps: 3333 },
      { user_id: "u-b", share_amount: "3333", percentage_bps: 3333 },
      { user_id: "u-c", share_amount: "3334", percentage_bps: 3334 },
    ]);
  });

  it("preserves explicit nullability on RPC directory, chore result, and BIGINT balance view", async () => {
    const fakeClient = {
      rpc: vi.fn(async (name: string) => {
        if (name === "get_household_member_directory") {
          return {
            data: [
              {
                user_id: "u-1",
                full_name: "Ani",
                role: "admin",
                status: "active",
                joined_at: "2026-12-26T00:00:00Z",
                phone: null,
                payment_info: null,
              },
            ],
            error: null,
          };
        }
        return {
          data: [
            {
              completed_assignment_id: "a-1",
              next_assignment_id: null,
            },
          ],
          error: null,
        };
      }),
      from: vi.fn(() => ({
        select: () => ({
          eq: async () => ({
            data: [
              {
                household_id: "hh-1",
                user_id: "u-1",
                role: "admin",
                status: "active",
                total_paid: 200_000,
                total_share: 100_000,
                total_completed_out: 0,
                total_completed_in: 0,
                confirmed_balance: 100_000,
                pending_out: 0,
                pending_in: 60_000,
                projected_balance: 40_000,
                available_debt_to_settle: 0,
                available_credit_to_receive: 40_000,
              },
            ],
            error: null,
          }),
        }),
      })),
    } as unknown as KosMateSupabaseClient;

    const dir = await rpcGetHouseholdMemberDirectory(fakeClient, "hh-1");
    expect(dir.error).toBeNull();
    expect(dir.data![0]!.phone).toBeNull();
    expect(dir.data![0]!.paymentInfo).toBeNull();

    const chore = await rpcCompleteChoreAndScheduleNext(fakeClient, "a-1");
    expect(chore.error).toBeNull();
    expect(chore.data!.nextAssignmentId).toBeNull();

    const bal = await queryHouseholdMemberBalances(fakeClient, "hh-1");
    expect(bal.error).toBeNull();
    expect(bal.data![0]!.confirmedBalance).toBe(100_000n);
    expect(bal.data![0]!.confirmedBalanceStr).toBe("100000");
    expect(bal.data![0]!.availableCreditToReceive).toBe(40_000n);
  });

  it("wraps create_household_with_admin cleanly with idempotency key and replayed flag", async () => {
    const rpcSpy = vi.fn(async () => ({
      data: [{ household_id: "hh-created-1", replayed: true }],
      error: null,
    }));
    const okClient = {
      rpc: rpcSpy,
    } as unknown as KosMateSupabaseClient;

    const created = await rpcCreateHouseholdWithAdmin(okClient, {
      name: "Kos Melati",
      description: null,
      address: "Jl. Test",
      timezone: "Asia/Jakarta",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
    });
    expect(rpcSpy).toHaveBeenCalledWith("create_household_with_admin", {
      p_name: "Kos Melati",
      p_description: undefined,
      p_address: "Jl. Test",
      p_timezone: "Asia/Jakarta",
      p_idempotency_key: "11111111-1111-4111-8111-111111111111",
    });
    expect(created).toEqual({
      data: { householdId: "hh-created-1", replayed: true },
      error: null,
    });

    const emptyClient = {
      rpc: vi.fn(async () => ({ data: [], error: null })),
    } as unknown as KosMateSupabaseClient;

    const empty = await rpcCreateHouseholdWithAdmin(emptyClient, {
      name: "Kos Melati",
      timezone: "Asia/Jakarta",
    });
    expect(empty.data).toBeNull();
    expect(empty.error?.message).toBe("EMPTY_RPC_RESPONSE");
  });

  it("wraps all four Phase 2D invitation RPCs with strict nullability", async () => {
    const rpcSpy = vi.fn(async (name: string) => {
      if (name === "create_household_invitation") {
        return {
          data: [{ invitation_id: "inv-1", expires_at: "2027-01-03T00:00:00Z" }],
          error: null,
        };
      }
      if (name === "revoke_household_invitation") {
        return {
          data: [
            {
              invitation_id: "inv-1",
              status: "revoked",
              revoked_at: "2026-12-27T05:00:00Z",
            },
          ],
          error: null,
        };
      }
      if (name === "preview_household_invitation") {
        return {
          data: [
            {
              preview_status: "email_mismatch",
              household_id: null,
              household_name: null,
              household_timezone: null,
              assigned_role: null,
              inviter_name: null,
              expires_at: null,
              email_restricted: true,
            },
          ],
          error: null,
        };
      }
      return {
        data: [{ household_id: "hh-joined-1", role: "member" }],
        error: null,
      };
    });

    const client = { rpc: rpcSpy } as unknown as KosMateSupabaseClient;

    const created = await rpcCreateHouseholdInvitation(client, {
      householdId: "hh-1",
      codeHash: "a".repeat(64),
      codeHint: "KM-AB••-••••-••CD",
      tokenHash: "b".repeat(64),
      role: "member",
      invitedEmail: "user@example.com",
      expiresInHours: 168,
    });
    expect(created).toEqual({
      data: { invitationId: "inv-1", expiresAt: "2027-01-03T00:00:00Z" },
      error: null,
    });

    const revoked = await rpcRevokeHouseholdInvitation(client, "hh-1", "inv-1");
    expect(revoked).toEqual({
      data: {
        invitationId: "inv-1",
        status: "revoked",
        revokedAt: "2026-12-27T05:00:00Z",
      },
      error: null,
    });

    const preview = await rpcPreviewHouseholdInvitation(client, {
      tokenHash: "b".repeat(64),
    });
    expect(preview).toEqual({
      data: {
        previewStatus: "email_mismatch",
        householdId: null,
        householdName: null,
        householdTimezone: null,
        assignedRole: null,
        inviterName: null,
        expiresAt: null,
        emailRestricted: true,
      },
      error: null,
    });

    const accepted = await rpcAcceptHouseholdInvitation(client, {
      codeHash: "a".repeat(64),
    });
    expect(accepted).toEqual({
      data: { householdId: "hh-joined-1", role: "member" },
      error: null,
    });
  });

  it("wraps create_expense_with_shares (10-arg), amend_expense_with_shares, and void_expense strictly", async () => {
    const shares = calculateExpenseShares({
      method: "equal",
      totalAmount: 100_000n,
      participantIds: ["u-a", "u-b", "u-c"],
    });
    const idemKey = "99999999-9999-4999-8999-999999999999";

    const rpcSpy = vi.fn(async (name: string) => {
      if (name === "create_expense_with_shares") {
        return {
          data: [{ expense_id: "exp-1", version: 1, replayed: true }],
          error: null,
        };
      }
      if (name === "amend_expense_with_shares") {
        return {
          data: [
            {
              new_expense_id: "exp-2",
              previous_expense_id: "exp-1",
              version: 2,
            },
          ],
          error: null,
        };
      }
      return {
        data: [
          {
            expense_id: "exp-2",
            status: "voided",
            voided_at: "2027-01-02T09:00:00Z",
          },
        ],
        error: null,
      };
    });

    const client = { rpc: rpcSpy } as unknown as KosMateSupabaseClient;

    const created = await rpcCreateExpenseWithShares(client, {
      householdId: "hh-1",
      title: "Token Listrik",
      category: "utilities",
      amount: 100_000n,
      paidBy: "u-a",
      splitMethod: "equal",
      expenseDate: "2027-01-02",
      notes: null,
      shares,
      idempotencyKey: idemKey,
    });
    expect(rpcSpy).toHaveBeenCalledWith("create_expense_with_shares", {
      p_household_id: "hh-1",
      p_title: "Token Listrik",
      p_category: "utilities",
      p_amount: 100_000,
      p_paid_by: "u-a",
      p_split_method: "equal",
      p_expense_date: "2027-01-02",
      p_notes: "",
      p_shares: serializeSharesForExpenseRpc(shares),
      p_idempotency_key: idemKey,
    });
    expect(created).toEqual({
      data: { expenseId: "exp-1", version: 1, replayed: true },
      error: null,
    });

    const amended = await rpcAmendExpenseWithShares(client, {
      expenseId: "exp-1",
      title: "Token Listrik Revisi",
      category: "utilities",
      amount: 100_000n,
      paidBy: "u-a",
      splitMethod: "equal",
      expenseDate: "2027-01-02",
      notes: "Koreksi nominal",
      amendReason: "Salah ketik struk",
      shares,
    });
    expect(rpcSpy).toHaveBeenCalledWith("amend_expense_with_shares", {
      p_expense_id: "exp-1",
      p_title: "Token Listrik Revisi",
      p_category: "utilities",
      p_amount: 100_000,
      p_paid_by: "u-a",
      p_split_method: "equal",
      p_expense_date: "2027-01-02",
      p_notes: "Koreksi nominal",
      p_amend_reason: "Salah ketik struk",
      p_shares: serializeSharesForExpenseRpc(shares),
    });
    expect(amended).toEqual({
      data: { newExpenseId: "exp-2", previousExpenseId: "exp-1", version: 2 },
      error: null,
    });

    const voided = await rpcVoidExpense(client, {
      expenseId: "exp-2",
      reason: "Transaksi ganda",
    });
    expect(rpcSpy).toHaveBeenCalledWith("void_expense", {
      p_expense_id: "exp-2",
      p_reason: "Transaksi ganda",
    });
    expect(voided).toEqual({
      data: {
        expenseId: "exp-2",
        status: "voided",
        voidedAt: "2027-01-02T09:00:00Z",
      },
      error: null,
    });

    // Empty response and error propagation
    const errClient = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: "P0001", message: "PENDING_SETTLEMENT_CONFLICT" },
      })),
    } as unknown as KosMateSupabaseClient;
    const failed = await rpcVoidExpense(errClient, {
      expenseId: "exp-2",
      reason: "Alasan valid",
    });
    expect(failed.data).toBeNull();
    expect(failed.error?.message).toBe("PENDING_SETTLEMENT_CONFLICT");

    const emptyClient = {
      rpc: vi.fn(async () => ({ data: [], error: null })),
    } as unknown as KosMateSupabaseClient;
    const empty = await rpcCreateExpenseWithShares(emptyClient, {
      householdId: "hh-1",
      title: "Galon",
      category: "gas_water",
      amount: 100_000n,
      paidBy: "u-a",
      splitMethod: "equal",
      expenseDate: "2027-01-02",
      shares,
    });
    expect(empty.data).toBeNull();
    expect(empty.error?.message).toBe("EMPTY_RPC_RESPONSE");
  });

  it("wraps all five Phase 3B settlement RPCs strictly with error and empty-response handling", async () => {
    const idemKey = "88888888-8888-4888-8888-888888888888";
    const rpcSpy = vi.fn(async (name: string) => {
      if (name === "record_settlement") {
        return {
          data: [{ settlement_id: "st-1", status: "pending", replayed: false }],
          error: null,
        };
      }
      if (name === "confirm_settlement") {
        return {
          data: [
            {
              settlement_id: "st-1",
              status: "completed",
              confirmed_at: "2027-01-02T10:00:00Z",
            },
          ],
          error: null,
        };
      }
      if (name === "cancel_pending_settlement") {
        return {
          data: [
            {
              settlement_id: "st-1",
              status: "cancelled",
              cancelled_at: "2027-01-02T10:05:00Z",
            },
          ],
          error: null,
        };
      }
      if (name === "reverse_completed_settlement") {
        return {
          data: [
            {
              original_settlement_id: "st-1",
              reversal_settlement_id: "st-rev-1",
              reversed_at: "2027-01-02T11:00:00Z",
            },
          ],
          error: null,
        };
      }
      return {
        data: [
          {
            settlement_id: "st-1",
            action_applied: "escalate",
            action_at: "2027-01-02T12:00:00Z",
          },
        ],
        error: null,
      };
    });

    const client = { rpc: rpcSpy } as unknown as KosMateSupabaseClient;

    const rec = await rpcRecordSettlement(client, {
      householdId: "hh-1",
      payerId: "u-b",
      payeeId: "u-a",
      amount: 100_000n,
      paymentDate: "2027-01-02",
      paymentMethod: "Transfer Bank",
      notes: null,
      idempotencyKey: idemKey,
    });
    expect(rpcSpy).toHaveBeenCalledWith("record_settlement", {
      p_household_id: "hh-1",
      p_payer_id: "u-b",
      p_payee_id: "u-a",
      p_amount: 100_000,
      p_payment_date: "2027-01-02",
      p_payment_method: "Transfer Bank",
      p_notes: "",
      p_idempotency_key: idemKey,
    });
    expect(rec).toEqual({
      data: { settlementId: "st-1", status: "pending", replayed: false },
      error: null,
    });

    const conf = await rpcConfirmSettlement(client, "st-1");
    expect(rpcSpy).toHaveBeenCalledWith("confirm_settlement", {
      p_settlement_id: "st-1",
    });
    expect(conf).toEqual({
      data: {
        settlementId: "st-1",
        status: "completed",
        confirmedAt: "2027-01-02T10:00:00Z",
      },
      error: null,
    });

    const canc = await rpcCancelPendingSettlement(client, {
      settlementId: "st-1",
      reason: "Salah nominal",
    });
    expect(rpcSpy).toHaveBeenCalledWith("cancel_pending_settlement", {
      p_settlement_id: "st-1",
      p_reason: "Salah nominal",
    });
    expect(canc).toEqual({
      data: {
        settlementId: "st-1",
        status: "cancelled",
        cancelledAt: "2027-01-02T10:05:00Z",
      },
      error: null,
    });

    const rev = await rpcReverseCompletedSettlement(client, {
      settlementId: "st-1",
      reason: "Salah konfirmasi",
      idempotencyKey: idemKey,
    });
    expect(rpcSpy).toHaveBeenCalledWith("reverse_completed_settlement", {
      p_settlement_id: "st-1",
      p_reason: "Salah konfirmasi",
      p_idempotency_key: idemKey,
    });
    expect(rev).toEqual({
      data: {
        originalSettlementId: "st-1",
        reversalSettlementId: "st-rev-1",
        reversedAt: "2027-01-02T11:00:00Z",
      },
      error: null,
    });

    const followUp = await rpcRemindOrEscalatePendingSettlement(client, {
      settlementId: "st-1",
      action: "escalate",
      note: "Belum dikonfirmasi 3 hari",
    });
    expect(rpcSpy).toHaveBeenCalledWith(
      "remind_or_escalate_pending_settlement",
      {
        p_settlement_id: "st-1",
        p_action: "escalate",
        p_note: "Belum dikonfirmasi 3 hari",
      }
    );
    expect(followUp).toEqual({
      data: {
        settlementId: "st-1",
        actionApplied: "escalate",
        actionAt: "2027-01-02T12:00:00Z",
      },
      error: null,
    });

    const emptyClient = {
      rpc: vi.fn(async () => ({ data: [], error: null })),
    } as unknown as KosMateSupabaseClient;
    expect((await rpcConfirmSettlement(emptyClient, "st-1")).error?.message).toBe(
      "EMPTY_RPC_RESPONSE"
    );

    const errClient = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: "P0001", message: "REMIND_RATE_LIMITED" },
      })),
    } as unknown as KosMateSupabaseClient;
    expect(
      (
        await rpcRemindOrEscalatePendingSettlement(errClient, {
          settlementId: "st-1",
          action: "remind",
        })
      ).error?.message
    ).toBe("REMIND_RATE_LIMITED");
  });

  it("wraps update_household_member_role and deactivate_or_leave_member strictly with error and empty-response handling", async () => {
    const rpcSpy = vi.fn(async (name: string) => {
      if (name === "update_household_member_role") {
        return {
          data: [{ user_id: "u-b", role: "admin" }],
          error: null,
        };
      }
      return {
        data: [
          {
            user_id: "u-b",
            status: "inactive",
            left_at: "2027-01-02T10:30:00Z",
          },
        ],
        error: null,
      };
    });

    const client = { rpc: rpcSpy } as unknown as KosMateSupabaseClient;

    const promoted = await rpcUpdateHouseholdMemberRole(client, {
      householdId: "hh-1",
      targetUserId: "u-b",
      newRole: "admin",
    });
    expect(rpcSpy).toHaveBeenCalledWith("update_household_member_role", {
      p_household_id: "hh-1",
      p_target_user_id: "u-b",
      p_new_role: "admin",
    });
    expect(promoted).toEqual({
      data: { userId: "u-b", role: "admin" },
      error: null,
    });

    const left = await rpcDeactivateOrLeaveMember(client, {
      householdId: "hh-1",
      targetUserId: "u-b",
    });
    expect(rpcSpy).toHaveBeenCalledWith("deactivate_or_leave_member", {
      p_household_id: "hh-1",
      p_target_user_id: "u-b",
    });
    expect(left).toEqual({
      data: {
        userId: "u-b",
        status: "inactive",
        leftAt: "2027-01-02T10:30:00Z",
      },
      error: null,
    });

    const emptyClient = {
      rpc: vi.fn(async () => ({ data: [], error: null })),
    } as unknown as KosMateSupabaseClient;
    expect(
      (
        await rpcUpdateHouseholdMemberRole(emptyClient, {
          householdId: "hh-1",
          targetUserId: "u-b",
          newRole: "member",
        })
      ).error?.message
    ).toBe("EMPTY_RPC_RESPONSE");
    expect(
      (
        await rpcDeactivateOrLeaveMember(emptyClient, {
          householdId: "hh-1",
          targetUserId: "u-b",
        })
      ).error?.message
    ).toBe("EMPTY_RPC_RESPONSE");

    const lastAdminErrClient = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: "P0001", message: "LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE" },
      })),
    } as unknown as KosMateSupabaseClient;
    const roleErr = await rpcUpdateHouseholdMemberRole(lastAdminErrClient, {
      householdId: "hh-1",
      targetUserId: "u-a",
      newRole: "member",
    });
    expect(roleErr.data).toBeNull();
    expect(roleErr.error?.message).toBe("LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE");

    const nonZeroErrClient = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: "P0001", message: "NON_ZERO_BALANCE_OR_PENDING" },
      })),
    } as unknown as KosMateSupabaseClient;
    const leaveErr = await rpcDeactivateOrLeaveMember(nonZeroErrClient, {
      householdId: "hh-1",
      targetUserId: "u-b",
    });
    expect(leaveErr.data).toBeNull();
    expect(leaveErr.error?.message).toBe("NON_ZERO_BALANCE_OR_PENDING");
  });

  it("wraps complete_chore_and_schedule_next strictly with notes, null normalization, empty response, and errors", async () => {
    const rpcSpy = vi.fn(async () => ({
      data: [
        {
          completed_assignment_id: "assign-1",
          next_assignment_id: "assign-2",
        },
      ],
      error: null,
    }));
    const client = { rpc: rpcSpy } as unknown as KosMateSupabaseClient;

    const completedWithNotes = await rpcCompleteChoreAndScheduleNext(
      client,
      "assign-1",
      "Sudah disapu dan dipel"
    );
    expect(rpcSpy).toHaveBeenCalledWith("complete_chore_and_schedule_next", {
      p_assignment_id: "assign-1",
      p_notes: "Sudah disapu dan dipel",
    });
    expect(completedWithNotes).toEqual({
      data: {
        completedAssignmentId: "assign-1",
        nextAssignmentId: "assign-2",
      },
      error: null,
    });

    await rpcCompleteChoreAndScheduleNext(client, "assign-1", null);
    expect(rpcSpy).toHaveBeenCalledWith("complete_chore_and_schedule_next", {
      p_assignment_id: "assign-1",
      p_notes: undefined,
    });

    const emptyClient = {
      rpc: vi.fn(async () => ({ data: [], error: null })),
    } as unknown as KosMateSupabaseClient;
    expect(
      (await rpcCompleteChoreAndScheduleNext(emptyClient, "assign-1")).error
        ?.message
    ).toBe("EMPTY_RPC_RESPONSE");

    const alreadyDoneClient = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: "P0001", message: "CHORE_ALREADY_COMPLETED" },
      })),
    } as unknown as KosMateSupabaseClient;
    const alreadyDoneRes = await rpcCompleteChoreAndScheduleNext(
      alreadyDoneClient,
      "assign-1"
    );
    expect(alreadyDoneRes.data).toBeNull();
    expect(alreadyDoneRes.error?.message).toBe("CHORE_ALREADY_COMPLETED");

    const forbiddenClient = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { code: "P0001", message: "FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN" },
      })),
    } as unknown as KosMateSupabaseClient;
    const forbiddenRes = await rpcCompleteChoreAndScheduleNext(
      forbiddenClient,
      "assign-1"
    );
    expect(forbiddenRes.data).toBeNull();
    expect(forbiddenRes.error?.message).toBe("FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN");
  });
});
