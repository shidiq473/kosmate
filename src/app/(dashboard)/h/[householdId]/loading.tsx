import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";

export default function HouseholdLoading() {
  return (
    <div
      className="space-y-6"
      aria-busy="true"
      aria-label="Memuat ruang kelompok kos"
    >
      <div className="space-y-2 border-b border-border pb-5">
        <Skeleton className="h-3 w-44" />
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <Surface className="space-y-5 p-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
        </div>
        <Skeleton className="h-12 w-full rounded-lg" />
      </Surface>
    </div>
  );
}
