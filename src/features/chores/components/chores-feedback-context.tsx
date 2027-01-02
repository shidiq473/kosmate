"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { AuthAlert } from "@/features/auth/components/auth-alert";
import type { ChoreTab } from "../constants";

export interface ChoreFeedbackBanner {
  title: string;
  message: string;
  linkHref?: string;
  linkLabel?: string;
  linkTargetTab?: ChoreTab;
}

interface StoredBanner {
  householdId: string;
  tabAtCreation: ChoreTab;
  payload: ChoreFeedbackBanner;
}

interface ChoresFeedbackContextValue {
  activeTab: ChoreTab;
  activeBanner: ChoreFeedbackBanner | null;
  showFeedback: (payload: ChoreFeedbackBanner) => void;
  clearFeedback: () => void;
}

const DEFAULT_CONTEXT_VALUE: ChoresFeedbackContextValue = {
  activeTab: "upcoming",
  activeBanner: null,
  showFeedback: () => {},
  clearFeedback: () => {},
};

const ChoresFeedbackContext = createContext<ChoresFeedbackContextValue>(
  DEFAULT_CONTEXT_VALUE
);

export function ChoresFeedbackProvider({
  householdId,
  activeTab,
  children,
}: {
  householdId: string;
  activeTab: ChoreTab;
  children: ReactNode;
}) {
  const [banner, setBanner] = useState<StoredBanner | null>(null);

  const showFeedback = useCallback(
    (payload: ChoreFeedbackBanner) => {
      setBanner({
        householdId,
        tabAtCreation: activeTab,
        payload,
      });
    },
    [householdId, activeTab]
  );

  const clearFeedback = useCallback(() => {
    setBanner(null);
  }, []);

  const activeBanner =
    banner &&
    banner.householdId === householdId &&
    banner.tabAtCreation === activeTab
      ? banner.payload
      : null;

  const value = useMemo<ChoresFeedbackContextValue>(
    () => ({
      activeTab,
      activeBanner,
      showFeedback,
      clearFeedback,
    }),
    [activeTab, activeBanner, showFeedback, clearFeedback]
  );

  return (
    <ChoresFeedbackContext.Provider value={value}>
      {children}
    </ChoresFeedbackContext.Provider>
  );
}

export function useChoresFeedback() {
  const { showFeedback, clearFeedback } = useContext(ChoresFeedbackContext);
  return { showFeedback, clearFeedback };
}

export function ChoresFeedbackBannerSlot() {
  const { activeTab, activeBanner, clearFeedback } = useContext(
    ChoresFeedbackContext
  );

  if (!activeBanner) return null;

  const showLink =
    Boolean(activeBanner.linkHref && activeBanner.linkLabel) &&
    activeBanner.linkTargetTab !== activeTab;

  return (
    <AuthAlert variant="success" title={activeBanner.title}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <span>{activeBanner.message}</span>
          {showLink ? (
            <>
              {" "}
              <Link
                href={activeBanner.linkHref!}
                className="font-semibold underline"
              >
                {activeBanner.linkLabel}
              </Link>
            </>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="Tutup notifikasi"
          onClick={clearFeedback}
          className="shrink-0 rounded-md p-0.5 text-status-success/80 transition-colors hover:bg-status-success/10 hover:text-status-success"
        >
          <X className="h-3.5 w-3.5" strokeWidth={2} />
        </button>
      </div>
    </AuthAlert>
  );
}
