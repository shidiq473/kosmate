import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type AuthAlertVariant = "info" | "success" | "warning" | "danger";

export interface AuthAlertProps {
  variant: AuthAlertVariant;
  title?: string;
  children: ReactNode;
  className?: string;
}

const variantStyles: Record<
  AuthAlertVariant,
  { container: string; icon: string; title: string }
> = {
  info: {
    container: "border-sage-soft bg-forest-subtle/60",
    icon: "text-forest",
    title: "text-forest",
  },
  success: {
    container: "border-status-success/25 bg-status-success-bg",
    icon: "text-status-success",
    title: "text-status-success",
  },
  warning: {
    container: "border-status-warning/25 bg-status-warning-bg",
    icon: "text-status-warning",
    title: "text-status-warning",
  },
  danger: {
    container: "border-status-danger/25 bg-status-danger-bg",
    icon: "text-status-danger",
    title: "text-status-danger",
  },
};

export function AuthAlert({
  variant,
  title,
  children,
  className,
}: AuthAlertProps) {
  const styles = variantStyles[variant];
  const Icon =
    variant === "success"
      ? CheckCircle2
      : variant === "info"
        ? Info
        : AlertCircle;

  return (
    <div
      role={variant === "danger" || variant === "warning" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs leading-relaxed text-ink-secondary",
        styles.container,
        className
      )}
    >
      <Icon
        className={cn("mt-0.5 h-4 w-4 shrink-0", styles.icon)}
        strokeWidth={1.75}
      />
      <div className="min-w-0 flex-1 space-y-1">
        {title ? (
          <p className={cn("font-semibold", styles.title)}>{title}</p>
        ) : null}
        <div>{children}</div>
      </div>
    </div>
  );
}
