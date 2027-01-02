import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";

export default function NewExpenseLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Memuat formulir pengeluaran">
      <Skeleton className="h-4 w-44" />
      <div className="space-y-2 border-b border-border pb-5">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid gap-6 lg:grid-cols-12">
        <Surface className="space-y-4 p-6 lg:col-span-7">
          <Skeleton className="h-10 w-full" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-32 w-full" />
        </Surface>
        <Surface className="space-y-4 p-6 lg:col-span-5">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-10 w-full" />
        </Surface>
      </div>
    </div>
  );
}
