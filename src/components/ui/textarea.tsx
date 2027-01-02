import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  hasError?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, hasError = false, rows = 3, ...props }, ref) => (
    <textarea
      ref={ref}
      rows={rows}
      className={cn(
        "flex w-full rounded-lg border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted transition-colors disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70",
        hasError
          ? "border-status-danger focus-visible:outline-status-danger"
          : "border-border hover:border-sage focus-visible:border-forest",
        className
      )}
      {...props}
    />
  )
);

Textarea.displayName = "Textarea";
