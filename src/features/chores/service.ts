import {
  rpcCompleteChoreAndScheduleNext,
  type KosMateSupabaseClient,
} from "@/lib/supabase/rpc";
import { mapChoreDbError, type ChoreFieldErrors } from "./errors";
import {
  buildChoreDueAtIsoInTimezone,
  completeChoreAssignmentSchema,
  createChoreTemplateSchema,
  deleteChoreAssignmentSchema,
  deleteChoreTemplateSchema,
  extractChoreFieldErrors,
  scheduleChoreAssignmentSchema,
  updateChoreTemplateSchema,
} from "./schemas";

export type ChoreServiceFailure = {
  ok: false;
  errorCode: string;
  message: string;
  fieldErrors: ChoreFieldErrors;
};

async function requireActiveMembership(
  supabase: KosMateSupabaseClient,
  householdId: string,
  userId: string,
  requireAdmin: boolean,
  operation:
    | "create_template"
    | "update_template"
    | "delete_template"
    | "schedule_assignment"
    | "complete_assignment"
    | "delete_assignment"
): Promise<{ ok: true; role: "admin" | "member" } | ChoreServiceFailure> {
  const { data: membership, error } = await supabase
    .from("household_members")
    .select("role, status")
    .eq("household_id", householdId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (error) {
    const mapped = mapChoreDbError(error, operation);
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!membership) {
    const mapped = mapChoreDbError({ message: "FORBIDDEN_NOT_MEMBER" }, operation);
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  if (requireAdmin && membership.role !== "admin") {
    const mapped = mapChoreDbError({ message: "FORBIDDEN_NOT_ADMIN" }, operation);
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  return { ok: true, role: membership.role };
}

export async function executeCreateChoreTemplateForUser(
  supabase: KosMateSupabaseClient,
  callerUserId: string,
  rawInput: {
    householdId: string;
    title: string;
    description: string;
    frequency: string;
  }
): Promise<
  | { ok: true; choreId: string; title: string }
  | ChoreServiceFailure
> {
  const parsed = createChoreTemplateSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: "Mohon periksa kembali rincian tugas master Anda.",
      fieldErrors: extractChoreFieldErrors(parsed.error.issues),
    };
  }

  const input = parsed.data;
  const authCheck = await requireActiveMembership(
    supabase,
    input.householdId,
    callerUserId,
    true,
    "create_template"
  );
  if (!authCheck.ok) return authCheck;

  const { data, error } = await supabase
    .from("chores")
    .insert({
      household_id: input.householdId,
      title: input.title,
      description: input.description,
      frequency: input.frequency,
      is_active: true,
      created_by: callerUserId,
    })
    .select("id, title")
    .single();

  if (error || !data) {
    const mapped = mapChoreDbError(error, "create_template");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return { ok: true, choreId: data.id, title: data.title };
}

export async function executeUpdateChoreTemplateForUser(
  supabase: KosMateSupabaseClient,
  callerUserId: string,
  rawInput: {
    householdId: string;
    choreId: string;
    title: string;
    description: string;
    frequency: string;
    isActive: boolean;
  }
): Promise<
  | { ok: true; choreId: string; title: string; isActive: boolean }
  | ChoreServiceFailure
> {
  const parsed = updateChoreTemplateSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: "Mohon periksa kembali perubahan tugas master Anda.",
      fieldErrors: extractChoreFieldErrors(parsed.error.issues),
    };
  }

  const input = parsed.data;
  const authCheck = await requireActiveMembership(
    supabase,
    input.householdId,
    callerUserId,
    true,
    "update_template"
  );
  if (!authCheck.ok) return authCheck;

  const { data, error } = await supabase
    .from("chores")
    .update({
      title: input.title,
      description: input.description,
      frequency: input.frequency,
      is_active: input.isActive,
    })
    .eq("id", input.choreId)
    .eq("household_id", input.householdId)
    .select("id, title, is_active");

  if (error) {
    const mapped = mapChoreDbError(error, "update_template");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!data || data.length === 0 || !data[0]) {
    const mapped = mapChoreDbError(
      { message: "CHORE_NOT_FOUND" },
      "update_template"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  return {
    ok: true,
    choreId: data[0].id,
    title: data[0].title,
    isActive: data[0].is_active,
  };
}

export async function executeDeleteChoreTemplateForUser(
  supabase: KosMateSupabaseClient,
  callerUserId: string,
  rawInput: {
    householdId: string;
    choreId: string;
  }
): Promise<{ ok: true; choreId: string } | ChoreServiceFailure> {
  const parsed = deleteChoreTemplateSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: "Identitas tugas master tidak valid.",
      fieldErrors: extractChoreFieldErrors(parsed.error.issues),
    };
  }

  const input = parsed.data;
  const authCheck = await requireActiveMembership(
    supabase,
    input.householdId,
    callerUserId,
    true,
    "delete_template"
  );
  if (!authCheck.ok) return authCheck;

  const { data, error } = await supabase
    .from("chores")
    .delete()
    .eq("id", input.choreId)
    .eq("household_id", input.householdId)
    .select("id");

  if (error) {
    const mapped = mapChoreDbError(error, "delete_template");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!data || data.length === 0 || !data[0]) {
    const mapped = mapChoreDbError(
      { message: "CHORE_NOT_FOUND" },
      "delete_template"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  return { ok: true, choreId: data[0].id };
}

export async function executeScheduleChoreAssignmentForUser(
  supabase: KosMateSupabaseClient,
  callerUserId: string,
  rawInput: {
    householdId: string;
    choreId: string;
    assignedTo: string;
    scheduledDate: string;
    dueTime: string;
    notes: string;
  }
): Promise<
  | { ok: true; assignmentId: string; dueAt: string }
  | ChoreServiceFailure
> {
  const parsed = scheduleChoreAssignmentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: "Mohon periksa kembali data jadwal piket Anda.",
      fieldErrors: extractChoreFieldErrors(parsed.error.issues),
    };
  }

  const input = parsed.data;
  const authCheck = await requireActiveMembership(
    supabase,
    input.householdId,
    callerUserId,
    true,
    "schedule_assignment"
  );
  if (!authCheck.ok) return authCheck;

  const [householdRes, choreRes, assigneeRes] = await Promise.all([
    supabase
      .from("households")
      .select("timezone")
      .eq("id", input.householdId)
      .maybeSingle(),
    supabase
      .from("chores")
      .select("id, is_active")
      .eq("id", input.choreId)
      .eq("household_id", input.householdId)
      .maybeSingle(),
    supabase
      .from("household_members")
      .select("user_id, status")
      .eq("household_id", input.householdId)
      .eq("user_id", input.assignedTo)
      .eq("status", "active")
      .maybeSingle(),
  ]);

  if (householdRes.error || choreRes.error || assigneeRes.error) {
    const firstError =
      householdRes.error ?? choreRes.error ?? assigneeRes.error;
    const mapped = mapChoreDbError(firstError, "schedule_assignment");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!choreRes.data) {
    const mapped = mapChoreDbError(
      { message: "CHORE_NOT_FOUND" },
      "schedule_assignment"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!choreRes.data.is_active) {
    const mapped = mapChoreDbError(
      { message: "CHORE_INACTIVE" },
      "schedule_assignment"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  if (!assigneeRes.data) {
    const mapped = mapChoreDbError(
      { message: "ASSIGNEE_NOT_ACTIVE_MEMBER" },
      "schedule_assignment"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  let dueAtIso: string;
  try {
    dueAtIso = buildChoreDueAtIsoInTimezone(
      input.scheduledDate,
      input.dueTime,
      householdRes.data?.timezone ?? "Asia/Jakarta"
    );
  } catch (err) {
    const mapped = mapChoreDbError(
      err instanceof Error ? { message: err.message } : null,
      "schedule_assignment"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  const { data, error } = await supabase
    .from("chore_assignments")
    .insert({
      household_id: input.householdId,
      chore_id: input.choreId,
      assigned_to: input.assignedTo,
      scheduled_date: input.scheduledDate,
      due_at: dueAtIso,
      status: "pending",
      notes: input.notes,
    })
    .select("id, due_at")
    .single();

  if (error || !data) {
    const mapped = mapChoreDbError(error, "schedule_assignment");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return { ok: true, assignmentId: data.id, dueAt: data.due_at };
}

/**
 * Menyelesaikan jadwal piket WAJIB lewat RPC `complete_chore_and_schedule_next`
 * (menegakkan HIGH-01: direct UPDATE pada `chore_assignments` dicabut di DB).
 */
export async function executeCompleteChoreAssignmentForUser(
  supabase: KosMateSupabaseClient,
  callerUserId: string,
  rawInput: {
    householdId: string;
    assignmentId: string;
    notes: string;
  }
): Promise<
  | {
      ok: true;
      completedAssignmentId: string;
      nextAssignmentId: string | null;
    }
  | ChoreServiceFailure
> {
  const parsed = completeChoreAssignmentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: "Mohon periksa kembali catatan penyelesaian Anda.",
      fieldErrors: extractChoreFieldErrors(parsed.error.issues),
    };
  }

  const input = parsed.data;
  const authCheck = await requireActiveMembership(
    supabase,
    input.householdId,
    callerUserId,
    false,
    "complete_assignment"
  );
  if (!authCheck.ok) return authCheck;

  const { data: scopedAssignment, error: lookupError } = await supabase
    .from("chore_assignments")
    .select("id")
    .eq("id", input.assignmentId)
    .eq("household_id", input.householdId)
    .maybeSingle();

  if (lookupError) {
    const mapped = mapChoreDbError(lookupError, "complete_assignment");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  if (!scopedAssignment) {
    const mapped = mapChoreDbError(
      { message: "CHORE_ASSIGNMENT_NOT_FOUND" },
      "complete_assignment"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  const { data, error } = await rpcCompleteChoreAndScheduleNext(
    supabase,
    input.assignmentId,
    input.notes
  );

  if (error || !data) {
    const mapped = mapChoreDbError(error, "complete_assignment");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: mapped.fieldErrors ?? {},
    };
  }

  return {
    ok: true,
    completedAssignmentId: data.completedAssignmentId,
    nextAssignmentId: data.nextAssignmentId,
  };
}

export async function executeDeletePendingChoreAssignmentForUser(
  supabase: KosMateSupabaseClient,
  callerUserId: string,
  rawInput: {
    householdId: string;
    assignmentId: string;
  }
): Promise<{ ok: true; assignmentId: string } | ChoreServiceFailure> {
  const parsed = deleteChoreAssignmentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: "VALIDATION_ERROR",
      message: "Identitas jadwal piket tidak valid.",
      fieldErrors: extractChoreFieldErrors(parsed.error.issues),
    };
  }

  const input = parsed.data;
  const authCheck = await requireActiveMembership(
    supabase,
    input.householdId,
    callerUserId,
    true,
    "delete_assignment"
  );
  if (!authCheck.ok) return authCheck;

  const { data: existing, error: lookupError } = await supabase
    .from("chore_assignments")
    .select("id, status")
    .eq("id", input.assignmentId)
    .eq("household_id", input.householdId)
    .maybeSingle();

  if (lookupError) {
    const mapped = mapChoreDbError(lookupError, "delete_assignment");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  if (!existing) {
    const mapped = mapChoreDbError(
      { message: "CHORE_ASSIGNMENT_NOT_FOUND" },
      "delete_assignment"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  if (existing.status !== "pending") {
    const mapped = mapChoreDbError(
      { message: "CHORE_ASSIGNMENT_NOT_PENDING" },
      "delete_assignment"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  const { data, error } = await supabase
    .from("chore_assignments")
    .delete()
    .eq("id", input.assignmentId)
    .eq("household_id", input.householdId)
    .eq("status", "pending")
    .select("id");

  if (error) {
    const mapped = mapChoreDbError(error, "delete_assignment");
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  if (!data || data.length === 0 || !data[0]) {
    const mapped = mapChoreDbError(
      { message: "CHORE_ASSIGNMENT_NOT_PENDING" },
      "delete_assignment"
    );
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      fieldErrors: {},
    };
  }

  return { ok: true, assignmentId: data[0].id };
}
