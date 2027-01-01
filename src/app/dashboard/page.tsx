import { redirect } from "next/navigation";
import { resolveAuthenticatedEntryDestination } from "@/features/households/queries";

export const dynamic = "force-dynamic";

export default async function DashboardEntryPage() {
  const destination = await resolveAuthenticatedEntryDestination();
  redirect(destination);
}
