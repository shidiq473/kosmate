import type { ExpenseStatus, HouseholdRole } from "@/domain";
import {
  type KosMateSupabaseClient,
  rpcAmendExpenseWithShares,
  rpcCreateExpenseWithShares,
  rpcVoidExpense,
} from "@/lib/supabase/rpc";
import { type ExpenseFieldErrors, mapExpenseDbError } from "./errors";
import {
  type RawExpenseMutationInput,
  parseAndValidateExpenseMutationInput,
  voidExpenseSchema,
} from "./schemas";

interface MembershipGuardContext {
  role: HouseholdRole;
  timezone: string;
  activeMemberIds: Set<string>;
}

async function verifyCallerAndLoadActiveMembers(
  supabase: KosMateSupabaseClient,
  householdId: string,
  userId: string
): Promise<
  | { ok: true; ctx: MembershipGuardContext }
  | { ok: false; errorCode: string; message: string }
> {
  const [membershipRes, householdRes, activeMembersRes] = await Promise.all([
    supabase
      .from("household_members")
      .select("role, status")
      .eq("household_id", householdId)
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle(),
    supabase
      .from("households")
      .select("timezone")
      .eq("id", householdId)
      .maybeSingle(),
    supabase
      .from("household_members")
      .select("user_id")
      .eq("household_id", householdId)
      .eq("status", "active"),
  ]);

  if (membershipRes.error || householdRes.error || activeMembersRes.error) {
    const mapped = mapExpenseDbError(
      membershipRes.error ?? householdRes.error ?? activeMembersRes.error,
      "load"
    );
    return { ok: false, errorCode: mapped.errorCode, message: mapped.message };
  }

  if (!membershipRes.data || !householdRes.data) {
    return {
      ok: false,
      errorCode: "FORBIDDEN_NOT_MEMBER",
      message: "Anda bukan anggota aktif kelompok kos ini.",
    };
  }

  return {
    ok: true,
    ctx: {
      role: membershipRes.data.role,
      timezone: householdRes.data.timezone,
      activeMemberIds: new Set((activeMembersRes.data ?? []).map((m) => m.user_id)),
    },
  };
}

export type CreateExpenseServiceResult =
  | { ok: true; expenseId: string; version: number; replayed: boolean }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: ExpenseFieldErrors;
    };

export async function executeCreateExpenseForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  raw: RawExpenseMutationInput
): Promise<CreateExpenseServiceResult> {
  const guard = await verifyCallerAndLoadActiveMembers(
    supabase,
    raw.householdId,
    userId
  );
  if (!guard.ok) {
    return {
      ok: false,
      errorCode: guard.errorCode,
      message: guard.message,
      fieldErrors: {},
    };
  }

  const parsed = parseAndValidateExpenseMutationInput(raw, {
    mode: "create",
    householdTimezone: guard.ctx.timezone,
    activeMemberIds: guard.ctx.activeMemberIds,
  });
  if (!parsed.ok) {
    return parsed;
  }

  const { data, error } = await rpcCreateExpenseWithShares(supabase, {
    householdId: parsed.data.householdId,
    title: parsed.data.title,
    category: parsed.data.category,
    amount: parsed.data.amount,
    paidBy: parsed.data.paidBy,
    splitMethod: parsed.data.splitMethod,
    expenseDate: parsed.data.expenseDate,
    notes: parsed.data.notes,
    shares: parsed.data.shares,
    idempotencyKey: parsed.data.idempotencyKey,
  });

  if (error || !data) {
    const mapped = mapExpenseDbError(error, "create");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return {
    ok: true,
    expenseId: data.expenseId,
    version: data.version,
    replayed: data.replayed,
  };
}

export type AmendExpenseServiceResult =
  | {
      ok: true;
      newExpenseId: string;
      previousExpenseId: string;
      version: number;
    }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: ExpenseFieldErrors;
    };

export async function executeAmendExpenseForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  raw: RawExpenseMutationInput
): Promise<AmendExpenseServiceResult> {
  const guard = await verifyCallerAndLoadActiveMembers(
    supabase,
    raw.householdId,
    userId
  );
  if (!guard.ok) {
    return {
      ok: false,
      errorCode: guard.errorCode,
      message: guard.message,
      fieldErrors: {},
    };
  }

  const parsed = parseAndValidateExpenseMutationInput(raw, {
    mode: "amend",
    householdTimezone: guard.ctx.timezone,
    activeMemberIds: guard.ctx.activeMemberIds,
  });
  if (!parsed.ok || !parsed.data.expenseId || !parsed.data.amendReason) {
    return parsed.ok
      ? {
          ok: false,
          errorCode: "EXPENSE_NOT_FOUND",
          message: "ID pengeluaran tidak valid.",
          fieldErrors: {},
        }
      : parsed;
  }

  // Enforce strict cross-household scoping before calling RPC
  const { data: existing, error: fetchErr } = await supabase
    .from("expenses")
    .select("id, household_id, created_by, status")
    .eq("id", parsed.data.expenseId)
    .eq("household_id", parsed.data.householdId)
    .maybeSingle();

  if (fetchErr) {
    const mapped = mapExpenseDbError(fetchErr, "amend");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!existing) {
    return {
      ok: false,
      errorCode: "EXPENSE_NOT_FOUND",
      message: "Pengeluaran tidak ditemukan di kelompok kos ini.",
      fieldErrors: {},
    };
  }

  if (existing.created_by !== userId && guard.ctx.role !== "admin") {
    return {
      ok: false,
      errorCode: "FORBIDDEN_NOT_OWNER_OR_ADMIN",
      message:
        "Hanya pencatat awal atau Admin aktif kelompok yang dapat mengubah pengeluaran ini.",
      fieldErrors: {},
    };
  }

  if (existing.status !== "active") {
    return {
      ok: false,
      errorCode: "EXPENSE_NOT_ACTIVE",
      message:
        "Pengeluaran ini sudah direvisi atau dibatalkan sehingga tidak dapat diubah lagi.",
      fieldErrors: {},
    };
  }

  const { data, error } = await rpcAmendExpenseWithShares(supabase, {
    expenseId: parsed.data.expenseId,
    title: parsed.data.title,
    category: parsed.data.category,
    amount: parsed.data.amount,
    paidBy: parsed.data.paidBy,
    splitMethod: parsed.data.splitMethod,
    expenseDate: parsed.data.expenseDate,
    notes: parsed.data.notes,
    amendReason: parsed.data.amendReason,
    shares: parsed.data.shares,
  });

  if (error || !data) {
    const mapped = mapExpenseDbError(error, "amend");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return {
    ok: true,
    newExpenseId: data.newExpenseId,
    previousExpenseId: data.previousExpenseId,
    version: data.version,
  };
}

export type VoidExpenseServiceResult =
  | { ok: true; expenseId: string; status: ExpenseStatus; voidedAt: string }
  | {
      ok: false;
      errorCode: string;
      message: string;
      fieldErrors: ExpenseFieldErrors;
    };

export async function executeVoidExpenseForUser(
  supabase: KosMateSupabaseClient,
  userId: string,
  raw: { householdId: string; expenseId: string; reason: string }
): Promise<VoidExpenseServiceResult> {
  const parsed = voidExpenseSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: ExpenseFieldErrors = {};
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === "reason") fieldErrors.reason = issue.message;
    }
    return {
      ok: false,
      errorCode: "REASON_REQUIRED",
      message: parsed.error.issues[0]?.message ?? "Alasan pembatalan wajib diisi.",
      fieldErrors,
    };
  }

  const guard = await verifyCallerAndLoadActiveMembers(
    supabase,
    parsed.data.householdId,
    userId
  );
  if (!guard.ok) {
    return {
      ok: false,
      errorCode: guard.errorCode,
      message: guard.message,
      fieldErrors: {},
    };
  }

  const { data: existing, error: fetchErr } = await supabase
    .from("expenses")
    .select("id, household_id, created_by, status")
    .eq("id", parsed.data.expenseId)
    .eq("household_id", parsed.data.householdId)
    .maybeSingle();

  if (fetchErr) {
    const mapped = mapExpenseDbError(fetchErr, "void");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!existing) {
    return {
      ok: false,
      errorCode: "EXPENSE_NOT_FOUND",
      message: "Pengeluaran tidak ditemukan di kelompok kos ini.",
      fieldErrors: {},
    };
  }

  if (existing.created_by !== userId && guard.ctx.role !== "admin") {
    return {
      ok: false,
      errorCode: "FORBIDDEN_NOT_OWNER_OR_ADMIN",
      message:
        "Hanya pencatat awal atau Admin aktif kelompok yang dapat membatalkan pengeluaran ini.",
      fieldErrors: {},
    };
  }

  if (existing.status !== "active") {
    return {
      ok: false,
      errorCode: "EXPENSE_NOT_ACTIVE",
      message:
        "Pengeluaran ini sudah direvisi atau dibatalkan sehingga tidak dapat dibatalkan ulang.",
      fieldErrors: {},
    };
  }

  const { data, error } = await rpcVoidExpense(supabase, {
    expenseId: parsed.data.expenseId,
    reason: parsed.data.reason,
  });

  if (error || !data) {
    const mapped = mapExpenseDbError(error, "void");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return {
    ok: true,
    expenseId: data.expenseId,
    status: data.status,
    voidedAt: data.voidedAt,
  };
}
