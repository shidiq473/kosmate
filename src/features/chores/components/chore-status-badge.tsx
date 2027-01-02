import { Badge } from "@/components/ui/badge";
import { CHORE_FREQUENCY_LABELS, type ChoreFrequency } from "@/domain";
import type { ChoreUrgencyKind } from "../schemas";

export function ChoreFrequencyBadge({
  frequency,
}: {
  frequency: ChoreFrequency;
}) {
  return (
    <Badge variant={frequency === "once" ? "neutral" : "sage"}>
      {CHORE_FREQUENCY_LABELS[frequency]}
    </Badge>
  );
}

export function ChoreUrgencyBadge({ urgency }: { urgency: ChoreUrgencyKind }) {
  switch (urgency) {
    case "completed":
      return <Badge variant="success">Selesai</Badge>;
    case "overdue":
      return <Badge variant="danger">Terlambat</Badge>;
    case "due_soon":
      return <Badge variant="warning">Segera Jatuh Tempo</Badge>;
    case "upcoming":
      return <Badge variant="neutral">Menunggu</Badge>;
  }
}

export function ChoreActiveBadge({ isActive }: { isActive: boolean }) {
  return (
    <Badge variant={isActive ? "success" : "neutral"}>
      {isActive ? "Aktif" : "Nonaktif"}
    </Badge>
  );
}
