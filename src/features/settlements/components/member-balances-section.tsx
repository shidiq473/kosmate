import { CheckCircle2, AlertTriangle } from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Badge } from "@/components/ui/badge";
import { Surface } from "@/components/ui/surface";
import { HOUSEHOLD_ROLE_LABELS } from "@/domain";
import { cn } from "@/lib/utils";
import type { SettlementMemberBalanceView } from "../queries";

export interface MemberBalancesSectionProps {
  activeBalances: readonly SettlementMemberBalanceView[];
  inactiveBalancesWithActivity: readonly SettlementMemberBalanceView[];
  confirmedSumZero: boolean;
  hasPendingConflict: boolean;
}

function getBalanceTone(value: string): {
  label: string;
  badgeVariant: "success" | "danger" | "neutral";
  textClass: string;
} {
  const big = BigInt(value);
  if (big > 0n) {
    return {
      label: "Piutang",
      badgeVariant: "success",
      textClass: "text-status-success",
    };
  }
  if (big < 0n) {
    return {
      label: "Utang",
      badgeVariant: "danger",
      textClass: "text-status-danger",
    };
  }
  return {
    label: "Impas",
    badgeVariant: "neutral",
    textClass: "text-ink-secondary",
  };
}

export function MemberBalancesSection({
  activeBalances,
  inactiveBalancesWithActivity,
  confirmedSumZero,
  hasPendingConflict,
}: MemberBalancesSectionProps) {
  return (
    <Surface className="overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-border bg-muted/40 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-ink">
            Ringkasan Saldo Anggota
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Saldo terkonfirmasi memisahkan uang yang sudah final dari reservasi
            pembayaran tertunda.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {confirmedSumZero ? (
            <Badge variant="success" className="gap-1">
              <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
              Total Kelompok Rp 0
            </Badge>
          ) : (
            <Badge variant="danger" className="gap-1">
              <AlertTriangle className="h-3 w-3" strokeWidth={2} />
              Perlu Rekonsiliasi
            </Badge>
          )}
          {hasPendingConflict ? (
            <Badge variant="warning">Ada Konflik Pending</Badge>
          ) : null}
        </div>
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-muted/60 text-xs font-medium text-ink-secondary">
            <tr>
              <th className="px-5 py-2.5">Anggota</th>
              <th className="px-4 py-2.5 text-right">Menalangi</th>
              <th className="px-4 py-2.5 text-right">Beban</th>
              <th className="px-4 py-2.5 text-right">Pelunasan (Keluar / Masuk)</th>
              <th className="px-4 py-2.5 text-right">Reservasi Pending</th>
              <th className="px-5 py-2.5 text-right">Saldo Bersih</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border bg-surface">
            {activeBalances.map((member) => {
              const tone = getBalanceTone(member.confirmedBalance);
              const pendingOutBig = BigInt(member.pendingOut);
              const pendingInBig = BigInt(member.pendingIn);
              return (
                <tr key={member.userId}>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2.5">
                      <AvatarInitials fullName={member.fullName} size="sm" />
                      <div>
                        <p className="font-medium text-ink">{member.fullName}</p>
                        <p className="text-[11px] text-ink-muted">
                          {HOUSEHOLD_ROLE_LABELS[member.role]}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="tabular-money px-4 py-3 text-right text-xs text-ink-secondary">
                    {member.totalPaidFormatted}
                  </td>
                  <td className="tabular-money px-4 py-3 text-right text-xs text-ink-secondary">
                    {member.totalShareFormatted}
                  </td>
                  <td className="tabular-money px-4 py-3 text-right text-xs text-ink-secondary">
                    <span className="block">
                      -{member.totalCompletedOutFormatted}
                    </span>
                    <span className="block text-ink-muted">
                      +{member.totalCompletedInFormatted}
                    </span>
                  </td>
                  <td className="tabular-money px-4 py-3 text-right text-xs">
                    {pendingOutBig > 0n ? (
                      <span className="block font-medium text-status-warning">
                        Keluar {member.pendingOutFormatted}
                      </span>
                    ) : null}
                    {pendingInBig > 0n ? (
                      <span className="block font-medium text-status-warning">
                        Masuk {member.pendingInFormatted}
                      </span>
                    ) : null}
                    {pendingOutBig === 0n && pendingInBig === 0n ? (
                      <span className="text-ink-muted">—</span>
                    ) : null}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <p
                      className={cn(
                        "tabular-money text-sm font-semibold",
                        tone.textClass
                      )}
                    >
                      {member.confirmedBalanceFormatted}
                    </p>
                    <Badge
                      variant={tone.badgeVariant}
                      className="mt-0.5 text-[10px]"
                    >
                      {tone.label}
                    </Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <ul className="divide-y divide-border md:hidden">
        {activeBalances.map((member) => {
          const tone = getBalanceTone(member.confirmedBalance);
          const pendingOutBig = BigInt(member.pendingOut);
          const pendingInBig = BigInt(member.pendingIn);
          return (
            <li key={member.userId} className="space-y-2.5 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <AvatarInitials fullName={member.fullName} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">
                      {member.fullName}
                    </p>
                    <p className="text-[11px] text-ink-muted">
                      {HOUSEHOLD_ROLE_LABELS[member.role]}
                    </p>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p
                    className={cn(
                      "tabular-money text-sm font-semibold",
                      tone.textClass
                    )}
                  >
                    {member.confirmedBalanceFormatted}
                  </p>
                  <Badge variant={tone.badgeVariant} className="text-[10px]">
                    {tone.label}
                  </Badge>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-lg bg-canvas px-3 py-2 text-[11px]">
                <div>
                  <span className="text-ink-muted">Menalangi</span>
                  <p className="tabular-money font-medium text-ink">
                    {member.totalPaidFormatted}
                  </p>
                </div>
                <div>
                  <span className="text-ink-muted">Beban</span>
                  <p className="tabular-money font-medium text-ink">
                    {member.totalShareFormatted}
                  </p>
                </div>
              </div>

              {pendingOutBig > 0n || pendingInBig > 0n ? (
                <p className="tabular-money text-[11px] font-medium text-status-warning">
                  Pending:{" "}
                  {pendingOutBig > 0n
                    ? `Keluar ${member.pendingOutFormatted}`
                    : null}
                  {pendingOutBig > 0n && pendingInBig > 0n ? " · " : null}
                  {pendingInBig > 0n
                    ? `Masuk ${member.pendingInFormatted}`
                    : null}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>

      {/* Inactive members with historical activity */}
      {inactiveBalancesWithActivity.length > 0 ? (
        <div className="border-t border-border bg-muted/25 px-5 py-4">
          <p className="text-xs font-semibold text-ink-secondary">
            Mantan Anggota (Riwayat Buku Besar)
          </p>
          <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-surface">
            {inactiveBalancesWithActivity.map((member) => {
              const tone = getBalanceTone(member.confirmedBalance);
              return (
                <li
                  key={member.userId}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium text-ink-secondary">
                      {member.fullName}
                    </span>
                    <Badge variant="neutral" className="text-[10px]">
                      Nonaktif
                    </Badge>
                  </div>
                  <span
                    className={cn(
                      "tabular-money shrink-0 font-semibold",
                      tone.textClass
                    )}
                  >
                    {member.confirmedBalanceFormatted}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </Surface>
  );
}
