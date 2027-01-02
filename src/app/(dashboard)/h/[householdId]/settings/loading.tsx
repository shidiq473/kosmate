import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";

export default function HouseholdSettingsLoading() {
  return (
    <div
      className="space-y-6"
      aria-busy="true"
      aria-label="Memuat pengaturan kos"
    >
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-44" />
        <Skeleton className="h-7 w-52" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>

      <Surface className="grid gap-4 p-5 sm:grid-cols-3">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </Surface>

      <Surface className="space-y-4 p-5 sm:p-6">
        <Skeleton className="h-5 w-56" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-24 w-full" />
      </Surface>

      <Surface className="space-y-3 p-5 sm:p-6">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-12 w-full" />
      </Surface>
    </div>
  );
}
