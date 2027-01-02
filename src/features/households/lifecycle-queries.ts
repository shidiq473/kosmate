import {
  formatRupiah,
  toMoneyString,
  type HouseholdRole,
  type MemberStatus,
  type MoneyString,
} from "@/domain";
import {
  queryHouseholdMemberBalances,
  type MemberDirectoryRow,
} from "@/lib/supabase/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { HouseholdLoadError } from "./errors";
import { mapHouseholdLifecycleDbError } from "./lifecycle-errors";
import {
  getVerifiedHouseholdContext,
  type VerifiedHouseholdContext,
} from "./queries";

export interface HouseholdMemberLifecycleItem extends MemberDirectoryRow {
  leftAt: string | null;
  confirmedBalance: MoneyString;
  confirmedBalanceFormatted: string;
  pendingOut: MoneyString;
  pendingOutFormatted: string;
  pendingIn: MoneyString;
  pendingInFormatted: string;
  hasNonZeroConfirmedBalance: boolean;
  hasPendingSettlement: boolean;
  isLastActiveAdmin: boolean;
  exitBlockReasons: string[];
  canExitNow: boolean;
}

export interface HouseholdMembersLifecycleSupplement {
  activeAdminCount: number;
  enrichedMembers: HouseholdMemberLifecycleItem[];
  activeMembers: HouseholdMemberLifecycleItem[];
  inactiveMembers: HouseholdMemberLifecycleItem[];
}

export interface SelfExitReadinessSnapshot {
  confirmedBalance: MoneyString;
  confirmedBalanceFormatted: string;
  pendingOut: MoneyString;
  pendingOutFormatted: string;
  pendingIn: MoneyString;
  pendingInFormatted: string;
  hasNonZeroConfirmedBalance: boolean;
  hasPendingSettlement: boolean;
  isLastActiveAdmin: boolean;
  exitBlockReasons: string[];
  canExitNow: boolean;
}

export interface HouseholdSettingsPageData {
  context: VerifiedHouseholdContext;
  householdUpdatedAt: string;
  activeMemberCount: number;
  inactiveMemberCount: number;
  activeAdminCount: number;
  selfExitReadiness: SelfExitReadinessSnapshot;
}

function formatSignedRupiah(amount: bigint): string {
  if (amount > 0n) return `+${formatRupiah(amount)}`;
  if (amount < 0n) return `-${formatRupiah(-amount)}`;
  return formatRupiah(0n);
}

function buildExitReadiness(input: {
  role: HouseholdRole;
  confirmedBalance: bigint;
  pendingOut: bigint;
  pendingIn: bigint;
  activeAdminCount: number;
}): SelfExitReadinessSnapshot {
  const hasNonZeroConfirmedBalance = input.confirmedBalance !== 0n;
  const hasPendingSettlement = input.pendingOut !== 0n || input.pendingIn !== 0n;
  const isLastActiveAdmin =
    input.role === "admin" && input.activeAdminCount <= 1;

  const exitBlockReasons: string[] = [];
  if (hasNonZeroConfirmedBalance) {
    exitBlockReasons.push(
      `Saldo terkonfirmasi harus Rp 0 (saat ini ${formatSignedRupiah(input.confirmedBalance)}).`
    );
  }
  if (hasPendingSettlement) {
    exitBlockReasons.push(
      "Masih ada pelunasan berstatus Menunggu Konfirmasi yang perlu diselesaikan atau dibatalkan."
    );
  }
  if (isLastActiveAdmin) {
    exitBlockReasons.push(
      "Admin terakhir tidak dapat keluar atau dinonaktifkan. Angkat anggota aktif lain menjadi Admin terlebih dahulu."
    );
  }

  return {
    confirmedBalance: toMoneyString(input.confirmedBalance),
    confirmedBalanceFormatted: formatSignedRupiah(input.confirmedBalance),
    pendingOut: toMoneyString(input.pendingOut),
    pendingOutFormatted: formatRupiah(input.pendingOut),
    pendingIn: toMoneyString(input.pendingIn),
    pendingInFormatted: formatRupiah(input.pendingIn),
    hasNonZeroConfirmedBalance,
    hasPendingSettlement,
    isLastActiveAdmin,
    exitBlockReasons,
    canExitNow: exitBlockReasons.length === 0,
  };
}

/**
 * Melengkapi hasil direktori anggota (`get_household_member_directory`) dengan
 * tanggal keluar (`left_at`), status admin tunggal, dan indikator kesiapan
 * keluar/nonaktif dari `public.household_member_balances` (tetap di bawah RLS).
 */
export async function getHouseholdMembersLifecycleSupplement(
  householdId: string,
  directoryRows: readonly MemberDirectoryRow[]
): Promise<HouseholdMembersLifecycleSupplement> {
  const supabase = await createServerSupabaseClient();

  const [membersResult, balancesResult] = await Promise.all([
    supabase
      .from("household_members")
      .select("user_id, role, status, joined_at, left_at")
      .eq("household_id", householdId),
    queryHouseholdMemberBalances(supabase, householdId),
  ]);

  if (membersResult.error || balancesResult.error) {
    const firstError = membersResult.error ?? balancesResult.error;
    throw new HouseholdLoadError(
      mapHouseholdLifecycleDbError(firstError, "load").message
    );
  }

  const metaByUser = new Map<
    string,
    { role: HouseholdRole; status: MemberStatus; leftAt: string | null }
  >();
  for (const row of membersResult.data ?? []) {
    metaByUser.set(row.user_id, {
      role: row.role,
      status: row.status,
      leftAt: row.left_at,
    });
  }

  const balanceByUser = new Map(
    (balancesResult.data ?? []).map((b) => [b.userId, b])
  );

  const activeAdminCount = directoryRows.filter(
    (m) => m.status === "active" && m.role === "admin"
  ).length;

  const enrichedMembers: HouseholdMemberLifecycleItem[] = directoryRows.map(
    (member) => {
      const meta = metaByUser.get(member.userId);
      const bal = balanceByUser.get(member.userId);
      const readiness = buildExitReadiness({
        role: member.role,
        confirmedBalance: bal?.confirmedBalance ?? 0n,
        pendingOut: bal?.pendingOut ?? 0n,
        pendingIn: bal?.pendingIn ?? 0n,
        activeAdminCount,
      });

      return {
        ...member,
        leftAt: meta?.leftAt ?? null,
        ...readiness,
      };
    }
  );

  const activeMembers = enrichedMembers.filter((m) => m.status === "active");
  const inactiveMembers = enrichedMembers
    .filter((m) => m.status === "inactive")
    .sort((a, b) => {
      const tA = a.leftAt ? Date.parse(a.leftAt) : 0;
      const tB = b.leftAt ? Date.parse(b.leftAt) : 0;
      return tB - tA;
    });

  return {
    activeAdminCount,
    enrichedMembers,
    activeMembers,
    inactiveMembers,
  };
}

/**
 * Memuat seluruh data halaman `/h/[householdId]/settings` dengan verifikasi
 * URL-first membership di server melalui `getVerifiedHouseholdContext`.
 */
export async function getHouseholdSettingsPageData(
  rawHouseholdId: string
): Promise<HouseholdSettingsPageData> {
  const context = await getVerifiedHouseholdContext(rawHouseholdId);
  const supabase = await createServerSupabaseClient();

  const [householdMetaResult, membersResult, balancesResult] = await Promise.all(
    [
      supabase
        .from("households")
        .select("id, updated_at")
        .eq("id", context.household.id)
        .maybeSingle(),
      supabase
        .from("household_members")
        .select("user_id, role, status")
        .eq("household_id", context.household.id),
      queryHouseholdMemberBalances(supabase, context.household.id),
    ]
  );

  if (
    householdMetaResult.error ||
    membersResult.error ||
    balancesResult.error
  ) {
    const firstError =
      householdMetaResult.error ??
      membersResult.error ??
      balancesResult.error;
    throw new HouseholdLoadError(
      mapHouseholdLifecycleDbError(firstError, "load").message
    );
  }

  const members = membersResult.data ?? [];
  const activeMembers = members.filter((m) => m.status === "active");
  const inactiveMemberCount = members.filter(
    (m) => m.status === "inactive"
  ).length;
  const activeAdminCount = activeMembers.filter((m) => m.role === "admin").length;

  const selfBal = (balancesResult.data ?? []).find(
    (b) => b.userId === context.userId
  );

  const selfExitReadiness = buildExitReadiness({
    role: context.membership.role,
    confirmedBalance: selfBal?.confirmedBalance ?? 0n,
    pendingOut: selfBal?.pendingOut ?? 0n,
    pendingIn: selfBal?.pendingIn ?? 0n,
    activeAdminCount,
  });

  return {
    context,
    householdUpdatedAt:
      householdMetaResult.data?.updated_at ?? context.household.createdAt,
    activeMemberCount: activeMembers.length,
    inactiveMemberCount,
    activeAdminCount,
    selfExitReadiness,
  };
}
