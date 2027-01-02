"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  buildHouseholdChoresPath,
  buildHouseholdPath,
  ONBOARDING_ROUTE_PATH,
} from "@/features/households/constants";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  ChoreAssignmentActionState,
  ChoreTemplateActionState,
} from "./errors";
import {
  executeCompleteChoreAssignmentForUser,
  executeCreateChoreTemplateForUser,
  executeDeleteChoreTemplateForUser,
  executeDeletePendingChoreAssignmentForUser,
  executeScheduleChoreAssignmentForUser,
  executeUpdateChoreTemplateForUser,
} from "./service";

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function buildLoginRedirect(householdId: string): string {
  const nextPath = householdId
    ? buildHouseholdChoresPath(householdId)
    : ONBOARDING_ROUTE_PATH;
  return `/login?next=${encodeURIComponent(nextPath)}&reason=session_expired`;
}

function revalidateChorePaths(householdId: string): void {
  revalidatePath(buildHouseholdPath(householdId), "layout");
  revalidatePath(buildHouseholdChoresPath(householdId));
}

export async function createChoreTemplateAction(
  _prevState: ChoreTemplateActionState,
  formData: FormData
): Promise<ChoreTemplateActionState> {
  const householdId = readString(formData, "householdId").trim();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(buildLoginRedirect(householdId));
  }

  const result = await executeCreateChoreTemplateForUser(supabase, user.id, {
    householdId,
    title: readString(formData, "title"),
    description: readString(formData, "description"),
    frequency: readString(formData, "frequency"),
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      choreId: null,
      operation: "create_template",
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateChorePaths(householdId);
  return {
    status: "success",
    householdId,
    choreId: result.choreId,
    operation: "create_template",
    errorCode: null,
    message: `Tugas master "${result.title}" berhasil ditambahkan.`,
    fieldErrors: {},
  };
}

export async function updateChoreTemplateAction(
  _prevState: ChoreTemplateActionState,
  formData: FormData
): Promise<ChoreTemplateActionState> {
  const householdId = readString(formData, "householdId").trim();
  const choreId = readString(formData, "choreId").trim();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(buildLoginRedirect(householdId));
  }

  const isActiveRaw = readString(formData, "isActive");
  const result = await executeUpdateChoreTemplateForUser(supabase, user.id, {
    householdId,
    choreId,
    title: readString(formData, "title"),
    description: readString(formData, "description"),
    frequency: readString(formData, "frequency"),
    isActive: isActiveRaw === "true" || isActiveRaw === "on",
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      choreId,
      operation: "update_template",
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateChorePaths(householdId);
  return {
    status: "success",
    householdId,
    choreId: result.choreId,
    operation: "update_template",
    errorCode: null,
    message: `Tugas master "${result.title}" berhasil diperbarui.`,
    fieldErrors: {},
  };
}

export async function deleteChoreTemplateAction(
  _prevState: ChoreTemplateActionState,
  formData: FormData
): Promise<ChoreTemplateActionState> {
  const householdId = readString(formData, "householdId").trim();
  const choreId = readString(formData, "choreId").trim();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(buildLoginRedirect(householdId));
  }

  const result = await executeDeleteChoreTemplateForUser(supabase, user.id, {
    householdId,
    choreId,
  });

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      choreId,
      operation: "delete_template",
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateChorePaths(householdId);
  return {
    status: "success",
    householdId,
    choreId: result.choreId,
    operation: "delete_template",
    errorCode: null,
    message: "Tugas master berhasil dihapus.",
    fieldErrors: {},
  };
}

export async function scheduleChoreAssignmentAction(
  _prevState: ChoreAssignmentActionState,
  formData: FormData
): Promise<ChoreAssignmentActionState> {
  const householdId = readString(formData, "householdId").trim();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(buildLoginRedirect(householdId));
  }

  const result = await executeScheduleChoreAssignmentForUser(
    supabase,
    user.id,
    {
      householdId,
      choreId: readString(formData, "choreId"),
      assignedTo: readString(formData, "assignedTo"),
      scheduledDate: readString(formData, "scheduledDate"),
      dueTime: readString(formData, "dueTime"),
      notes: readString(formData, "notes"),
    }
  );

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      assignmentId: null,
      nextAssignmentId: null,
      operation: "schedule_assignment",
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateChorePaths(householdId);
  return {
    status: "success",
    householdId,
    assignmentId: result.assignmentId,
    nextAssignmentId: null,
    operation: "schedule_assignment",
    errorCode: null,
    message: "Jadwal piket berhasil ditambahkan.",
    fieldErrors: {},
  };
}

export async function completeChoreAssignmentAction(
  _prevState: ChoreAssignmentActionState,
  formData: FormData
): Promise<ChoreAssignmentActionState> {
  const householdId = readString(formData, "householdId").trim();
  const assignmentId = readString(formData, "assignmentId").trim();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(buildLoginRedirect(householdId));
  }

  const result = await executeCompleteChoreAssignmentForUser(
    supabase,
    user.id,
    {
      householdId,
      assignmentId,
      notes: readString(formData, "notes"),
    }
  );

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      assignmentId,
      nextAssignmentId: null,
      operation: "complete_assignment",
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateChorePaths(householdId);
  return {
    status: "success",
    householdId,
    assignmentId: result.completedAssignmentId,
    nextAssignmentId: result.nextAssignmentId,
    operation: "complete_assignment",
    errorCode: null,
    message: result.nextAssignmentId
      ? "Tugas piket ditandai selesai! Jadwal siklus berikutnya telah dibuat otomatis."
      : "Tugas piket ditandai selesai dan masuk ke Riwayat Selesai.",
    fieldErrors: {},
  };
}

export async function deletePendingChoreAssignmentAction(
  _prevState: ChoreAssignmentActionState,
  formData: FormData
): Promise<ChoreAssignmentActionState> {
  const householdId = readString(formData, "householdId").trim();
  const assignmentId = readString(formData, "assignmentId").trim();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect(buildLoginRedirect(householdId));
  }

  const result = await executeDeletePendingChoreAssignmentForUser(
    supabase,
    user.id,
    {
      householdId,
      assignmentId,
    }
  );

  if (!result.ok) {
    return {
      status: "error",
      householdId,
      assignmentId,
      nextAssignmentId: null,
      operation: "delete_assignment",
      errorCode: result.errorCode,
      message: result.message,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidateChorePaths(householdId);
  return {
    status: "success",
    householdId,
    assignmentId: result.assignmentId,
    nextAssignmentId: null,
    operation: "delete_assignment",
    errorCode: null,
    message: "Jadwal piket berhasil dihapus.",
    fieldErrors: {},
  };
}
