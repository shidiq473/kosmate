import { describe, expect, it, vi } from "vitest";
import { DomainError, calculateExpenseShares } from "@/domain";
import {
  type KosMateSupabaseClient,
  bigintToRpcNumber,
  dbIntToBigInt,
  dbIntToMoneyString,
  queryHouseholdMemberBalances,
  rpcCompleteChoreAndScheduleNext,
  rpcGetHouseholdMemberDirectory,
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
});
