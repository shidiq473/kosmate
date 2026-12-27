import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, hasError = false, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "flex h-10 w-full rounded-lg border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted transition-colors disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70",
        hasError
          ? "border-status-danger focus-visible:outline-status-danger"
          : "border-border hover:border-sage focus-visible:border-forest",
        className
      )}
      {...props}
    />
  )
);

Input.displayName = "Input";
