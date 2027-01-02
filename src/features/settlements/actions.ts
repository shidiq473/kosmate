"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  buildHouseholdPath,
  buildHouseholdSettlementsPath,
} from "@/features/households/constants";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  RecordSettlementActionState,
  SettlementMutationActionState,
} from "./errors";
import {
  executeCancelPendingSettlementForUser,
  executeConfirmSettlementForUser,
  executeRecordSettlementForUser,
  executeRemindOrEscalateSettlementForUser,
  executeReverseCompletedSettlementForUser,
} from "./service";

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function revalidateSettlementPaths(householdId: string): void {
  revalidatePath(buildHouseholdPath(householdId));
  revalidatePath(buildHouseholdSettlementsPath(householdId));
}

export async function recordSettlementAction(
  _prevState: RecordSettlementActionState,
  formData: FormData
): Promise<RecordSettlementActionState> {
  const householdId = readString(formData, "householdId");

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login?reason=session_expired");
  }

  const result = await executeRecordSettlementForUser(supabase, user.id, {
    householdId,
    idempotencyKey: readString(formData, "idempotencyKey"),
    payerId: readString(formData, "payerId"),
    payeeId: readString(formData, "payeeId"),
    amount: readString(formData, "amount"),
    paymentDate: readString(formData, "paymentDate"),
    paymentMethod: readString(formData, "paymentMethod"),
    notes: readString(formData, "notes"),
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      settlementId: null,
      settlementStatus: null,
      replayed: false,
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateSettlementPaths(householdId);

  let message: string;
  if (result.replayed) {
    message =
      "Pengiriman ulang aman terdeteksi. Menampilkan catatan pelunasan sebelumnya tanpa membuat transaksi ganda.";
  } else if (result.status === "completed") {
    message =
      "Pembayaran berhasil dicatat dan langsung terkonfirmasi. Saldo anggota telah diperbarui.";
  } else {
    message =
      "Pembayaran tercatat dengan status Menunggu Konfirmasi penerima. Saldo terkonfirmasi akan berubah setelah penerima mengonfirmasi.";
  }

  return {
    status: "success",
    householdId,
    settlementId: result.settlementId,
    settlementStatus: result.status,
    replayed: result.replayed,
    errorCode: null,
    message,
    fieldErrors: {},
  };
}

export async function confirmSettlementAction(
  _prevState: SettlementMutationActionState,
  formData: FormData
): Promise<SettlementMutationActionState> {
  const householdId = readString(formData, "householdId");
  const settlementId = readString(formData, "settlementId");

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login?reason=session_expired");
  }

  const result = await executeConfirmSettlementForUser(supabase, user.id, {
    householdId,
    settlementId,
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      settlementId,
      action: "confirm",
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateSettlementPaths(householdId);

  return {
    status: "success",
    householdId,
    settlementId: result.settlementId,
    action: "confirm",
    errorCode: null,
    message: result.message,
    fieldErrors: {},
  };
}

export async function cancelPendingSettlementAction(
  _prevState: SettlementMutationActionState,
  formData: FormData
): Promise<SettlementMutationActionState> {
  const householdId = readString(formData, "householdId");
  const settlementId = readString(formData, "settlementId");

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login?reason=session_expired");
  }

  const result = await executeCancelPendingSettlementForUser(supabase, user.id, {
    householdId,
    settlementId,
    reason: readString(formData, "reason"),
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      settlementId,
      action: "cancel",
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateSettlementPaths(householdId);

  return {
    status: "success",
    householdId,
    settlementId: result.settlementId,
    action: "cancel",
    errorCode: null,
    message: result.message,
    fieldErrors: {},
  };
}

export async function reverseCompletedSettlementAction(
  _prevState: SettlementMutationActionState,
  formData: FormData
): Promise<SettlementMutationActionState> {
  const householdId = readString(formData, "householdId");
  const settlementId = readString(formData, "settlementId");

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login?reason=session_expired");
  }

  const result = await executeReverseCompletedSettlementForUser(
    supabase,
    user.id,
    {
      householdId,
      settlementId,
      idempotencyKey: readString(formData, "idempotencyKey"),
      reason: readString(formData, "reason"),
    }
  );

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      settlementId,
      action: "reverse",
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateSettlementPaths(householdId);

  return {
    status: "success",
    householdId,
    settlementId: result.originalSettlementId,
    action: "reverse",
    errorCode: null,
    message: result.message,
    fieldErrors: {},
  };
}

export async function remindOrEscalateSettlementAction(
  _prevState: SettlementMutationActionState,
  formData: FormData
): Promise<SettlementMutationActionState> {
  const householdId = readString(formData, "householdId");
  const settlementId = readString(formData, "settlementId");
  const actionRaw = readString(formData, "action");
  const action = actionRaw === "escalate" ? "escalate" : "remind";

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login?reason=session_expired");
  }

  const result = await executeRemindOrEscalateSettlementForUser(
    supabase,
    user.id,
    {
      householdId,
      settlementId,
      action: actionRaw,
      note: readString(formData, "note"),
    }
  );

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      settlementId,
      action,
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateSettlementPaths(householdId);

  return {
    status: "success",
    householdId,
    settlementId: result.settlementId,
    action,
    errorCode: null,
    message: result.message,
    fieldErrors: {},
  };
}
