import DashboardClient from "@/components/DashboardClient";
import { getDashboardData, getServices } from "@/lib/dashboard";
import type { ProviderDashboardSection, ServiceItem } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  let providers: ProviderDashboardSection[] = [];
  let services: ServiceItem[] = [];
  let initialError: string | null = null;

  try {
    [providers, services] = await Promise.all([
      getDashboardData({ limit: 5 }),
      getServices(),
    ]);
  } catch {
    initialError =
      "Database is currently unreachable. Configure MONGODB_URI and run npm run db:setup.";
  }

  return (
    <DashboardClient
      initialProviders={providers}
      initialServices={services}
      initialError={initialError}
    />
  );
}
