import TestToolsClient from "@/components/TestToolsClient";
import { isServerSessionAuthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function TestToolsPage() {
  const authenticated = await isServerSessionAuthorized();
  return <TestToolsClient initialAuthenticated={authenticated} />;
}
