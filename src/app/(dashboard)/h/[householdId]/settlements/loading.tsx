import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";

export default function HouseholdSettlementsLoading() {
  return (
    <div
      className="space-y-6"
      aria-busy="true"
      aria-label="Memuat tagihan dan saldo"
    >
      <div className="space-y-2 border-b border-border pb-5">
        <Skeleton className="h-3.5 w-36" />
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <Surface className="space-y-3 p-5">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-24 w-full" />
      </Surface>
      <div className="grid gap-6 lg:grid-cols-12">
        <Surface className="space-y-3 p-5 lg:col-span-6">
          <Skeleton className="h-5 w-52" />
          <Skeleton className="h-28 w-full" />
        </Surface>
        <Surface className="space-y-3 p-5 lg:col-span-6">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-28 w-full" />
        </Surface>
      </div>
      <Surface className="space-y-3 p-5">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-28 w-full" />
      </Surface>
    </div>
  );
}
