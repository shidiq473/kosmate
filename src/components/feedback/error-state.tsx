import { AlertCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface ErrorStateProps {
  title?: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function ErrorState({
  title = "Terjadi kendala saat memuat data",
  description,
  action,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-xl border border-status-danger/25 bg-status-danger-bg px-4 py-3.5 text-left",
        className
      )}
    >
      <AlertCircle
        className="mt-0.5 h-5 w-5 shrink-0 text-status-danger"
        strokeWidth={1.75}
      />
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold text-status-danger">{title}</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
          {description}
        </p>
        {action ? <div className="mt-3">{action}</div> : null}
      </div>
    </div>
  );
}
