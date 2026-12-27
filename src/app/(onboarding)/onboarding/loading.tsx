import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";

export default function OnboardingLoading() {
  return (
    <main
      className="mx-auto max-w-3xl px-4 py-10 sm:px-6"
      aria-busy="true"
      aria-label="Memuat sesi akun"
    >
      <Surface className="space-y-5 p-6">
        <div className="flex items-center gap-3">
          <Skeleton className="h-11 w-11 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-3 w-56" />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-20 w-full rounded-lg" />
          <Skeleton className="h-20 w-full rounded-lg" />
        </div>
        <Skeleton className="h-16 w-full rounded-lg" />
      </Surface>
    </main>
  );
}
