import { Badge, type BadgeVariant } from "@/components/ui/badge";
import type { SettlementHistoryLifecycleKind } from "../queries";

const LIFECYCLE_BADGE: Record<
  SettlementHistoryLifecycleKind,
  { label: string; variant: BadgeVariant }
> = {
  pending: { label: "Menunggu Konfirmasi", variant: "warning" },
  completed: { label: "Terkonfirmasi", variant: "success" },
  cancelled: { label: "Dibatalkan", variant: "danger" },
  reversed_original: { label: "Direversal", variant: "danger" },
  reversal_entry: { label: "Jurnal Reversal", variant: "danger" },
};

export function SettlementStatusBadge({
  lifecycleKind,
  className,
}: {
  lifecycleKind: SettlementHistoryLifecycleKind;
  className?: string;
}) {
  const cfg = LIFECYCLE_BADGE[lifecycleKind];
  return (
    <Badge variant={cfg.variant} className={className}>
      {cfg.label}
    </Badge>
  );
}
