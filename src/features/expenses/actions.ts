"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  buildHouseholdExpenseDetailPath,
  buildHouseholdExpensesPath,
  buildHouseholdPath,
} from "@/features/households/constants";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  ExpenseFormActionState,
  VoidExpenseActionState,
} from "./errors";
import {
  executeAmendExpenseForUser,
  executeCreateExpenseForUser,
  executeVoidExpenseForUser,
} from "./service";

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export async function createExpenseAction(
  _prevState: ExpenseFormActionState,
  formData: FormData
): Promise<ExpenseFormActionState> {
  const householdId = readString(formData, "householdId");

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login?reason=session_expired");
  }

  const result = await executeCreateExpenseForUser(supabase, user.id, {
    householdId,
    idempotencyKey: readString(formData, "idempotencyKey"),
    title: readString(formData, "title"),
    amount: readString(formData, "amount"),
    category: readString(formData, "category"),
    paidBy: readString(formData, "paidBy"),
    expenseDate: readString(formData, "expenseDate"),
    splitMethod: readString(formData, "splitMethod"),
    notes: readString(formData, "notes"),
    sharesPayload: readString(formData, "sharesPayload"),
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      expenseId: null,
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidatePath(buildHouseholdPath(householdId));
  revalidatePath(buildHouseholdExpensesPath(householdId));

  const detailPath = buildHouseholdExpenseDetailPath(householdId, result.expenseId);
  redirect(`${detailPath}?${result.replayed ? "replayed=1" : "created=1"}`);
}

export async function amendExpenseAction(
  _prevState: ExpenseFormActionState,
  formData: FormData
): Promise<ExpenseFormActionState> {
  const householdId = readString(formData, "householdId");
  const expenseId = readString(formData, "expenseId");

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login?reason=session_expired");
  }

  const result = await executeAmendExpenseForUser(supabase, user.id, {
    householdId,
    expenseId,
    title: readString(formData, "title"),
    amount: readString(formData, "amount"),
    category: readString(formData, "category"),
    paidBy: readString(formData, "paidBy"),
    expenseDate: readString(formData, "expenseDate"),
    splitMethod: readString(formData, "splitMethod"),
    notes: readString(formData, "notes"),
    amendReason: readString(formData, "amendReason"),
    sharesPayload: readString(formData, "sharesPayload"),
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      expenseId,
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidatePath(buildHouseholdPath(householdId));
  revalidatePath(buildHouseholdExpensesPath(householdId));
  revalidatePath(buildHouseholdExpenseDetailPath(householdId, result.previousExpenseId));
  revalidatePath(buildHouseholdExpenseDetailPath(householdId, result.newExpenseId));

  redirect(`${buildHouseholdExpenseDetailPath(householdId, result.newExpenseId)}?amended=1`);
}

export async function voidExpenseAction(
  _prevState: VoidExpenseActionState,
  formData: FormData
): Promise<VoidExpenseActionState> {
  const householdId = readString(formData, "householdId");
  const expenseId = readString(formData, "expenseId");

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login?reason=session_expired");
  }

  const result = await executeVoidExpenseForUser(supabase, user.id, {
    householdId,
    expenseId,
    reason: readString(formData, "reason"),
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      expenseId,
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidatePath(buildHouseholdPath(householdId));
  revalidatePath(buildHouseholdExpensesPath(householdId));
  revalidatePath(buildHouseholdExpenseDetailPath(householdId, result.expenseId));

  redirect(`${buildHouseholdExpenseDetailPath(householdId, result.expenseId)}?voided=1`);
}
