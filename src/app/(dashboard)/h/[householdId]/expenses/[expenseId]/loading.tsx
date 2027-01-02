import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";

export default function ExpenseDetailLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Memuat detail pengeluaran">
      <Skeleton className="h-4 w-44" />
      <div className="space-y-2 border-b border-border pb-5">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <Surface className="grid gap-4 p-6 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </Surface>
      <Surface className="space-y-3 p-6">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-24 w-full" />
      </Surface>
    </div>
  );
}
