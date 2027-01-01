import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";

export default function HouseholdMembersLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Memuat anggota">
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-40" />
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>

      <Surface className="space-y-4 p-5">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </Surface>

      <div className="grid gap-6 lg:grid-cols-5">
        <Surface className="space-y-3 p-5 lg:col-span-2">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </Surface>
        <Surface className="space-y-3 p-5 lg:col-span-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-16 w-full" />
        </Surface>
      </div>
    </div>
  );
}
