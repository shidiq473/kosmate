import { Badge, type BadgeVariant } from "@/components/ui/badge";
import {
  EXPENSE_STATUS_LABELS,
  type ExpenseStatus,
} from "@/domain";

const STATUS_BADGE_VARIANTS: Record<ExpenseStatus, BadgeVariant> = {
  active: "success",
  superseded: "warning",
  voided: "danger",
};

export interface ExpenseStatusBadgeProps {
  status: ExpenseStatus;
  version?: number;
  className?: string;
}

export function ExpenseStatusBadge({
  status,
  version,
  className,
}: ExpenseStatusBadgeProps) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${className ?? ""}`}>
      <Badge variant={STATUS_BADGE_VARIANTS[status]}>
        {EXPENSE_STATUS_LABELS[status]}
      </Badge>
      {typeof version === "number" && version > 1 ? (
        <Badge variant="neutral" className="tabular-money">
          v{version}
        </Badge>
      ) : null}
    </span>
  );
}
