import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";

export default function HouseholdExpensesLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Memuat pengeluaran">
      <div className="space-y-2 border-b border-border pb-5">
        <Skeleton className="h-3.5 w-36" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <Surface className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </Surface>
      <Surface className="divide-y divide-border overflow-hidden">
        {Array.from({ length: 5 }).map((_, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4 p-4">
            <div className="space-y-2">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-32" />
            </div>
            <Skeleton className="h-5 w-24" />
          </div>
        ))}
      </Surface>
    </div>
  );
}
