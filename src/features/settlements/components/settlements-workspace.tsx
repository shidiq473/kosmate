"use client";

import { useRef, useState } from "react";
import type {
  ManualSettlementPairOption,
  RecommendedTransferView,
} from "../queries";
import { DebtSimplificationCard } from "./debt-simplification-card";
import {
  RecordSettlementPanel,
  type SettlementPrefillSignal,
} from "./record-settlement-panel";

export interface SettlementsWorkspaceProps {
  householdId: string;
  householdTimezone: string;
  todayInTz: string;
  initialIdempotencyKey: string;
  recommendedTransfers: readonly RecommendedTransferView[];
  manualPairs: readonly ManualSettlementPairOption[];
}

export function SettlementsWorkspace({
  householdId,
  householdTimezone,
  todayInTz,
  initialIdempotencyKey,
  recommendedTransfers,
  manualPairs,
}: SettlementsWorkspaceProps) {
  const nonceRef = useRef(0);
  const [prefill, setPrefill] = useState<SettlementPrefillSignal | null>(null);

  function handleQuickFill(transfer: RecommendedTransferView) {
    nonceRef.current += 1;
    const recAmount = BigInt(transfer.amount);
    const maxCap = BigInt(transfer.maxSettleable);
    const clampedAmount = recAmount <= maxCap ? recAmount : maxCap;

    setPrefill({
      nonce: nonceRef.current,
      payerId: transfer.fromUserId,
      payeeId: transfer.toUserId,
      amount: clampedAmount.toString(10),
    });

    const target = document.getElementById("catat-pembayaran");
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="lg:col-span-6">
        <DebtSimplificationCard
          transfers={recommendedTransfers}
          onQuickFill={handleQuickFill}
        />
      </div>
      <div className="lg:col-span-6">
        <RecordSettlementPanel
          householdId={householdId}
          householdTimezone={householdTimezone}
          todayInTz={todayInTz}
          initialIdempotencyKey={initialIdempotencyKey}
          manualPairs={manualPairs}
          prefill={prefill}
        />
      </div>
    </div>
  );
}
