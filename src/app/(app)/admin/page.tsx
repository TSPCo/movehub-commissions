import { requireAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/PageHeader";
import { AdminCommissionsClient } from "./AdminCommissionsClient";

export default async function AdminOverviewPage() {
  await requireAdmin();

  return (
    <div>
      <PageHeader title="Team Overview" description="Commission earned by each team member in a given month, before any payments." />
      <AdminCommissionsClient />
    </div>
  );
}
