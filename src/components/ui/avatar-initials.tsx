import { cn } from "@/lib/utils";

export interface AvatarInitialsProps {
  fullName: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const sizeClasses = {
  sm: "h-7 w-7 text-[11px]",
  md: "h-9 w-9 text-xs",
  lg: "h-11 w-11 text-sm",
} as const;

export function getInitials(fullName: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const second = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : parts[0]?.[1] ?? "";
  return `${first}${second}`.toUpperCase();
}

export function AvatarInitials({
  fullName,
  size = "md",
  className,
}: AvatarInitialsProps) {
  return (
    <span
      role="img"
      aria-label={fullName}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full border border-sage-soft bg-forest-subtle font-semibold text-forest",
        sizeClasses[size],
        className
      )}
    >
      {getInitials(fullName)}
    </span>
  );
}
