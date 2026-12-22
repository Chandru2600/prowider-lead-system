import { isTestToolsAuthenticated } from "@/lib/auth";
import { TestToolsClient } from "@/components/TestToolsClient";

export const dynamic = "force-dynamic";

export default async function TestToolsPage() {
  const authenticated = await isTestToolsAuthenticated();
  return <TestToolsClient initialAuthenticated={authenticated} />;
}
