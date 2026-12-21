import { requireAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/PageHeader";
import { XeroExportClient } from "./XeroExportClient";

export default async function XeroExportPage() {
  await requireAdmin();
  return (
    <div>
      <PageHeader title="Xero export" description="Staff invoices as a file to import into Xero as bills: self-billed, credit notes and uploaded." />
      <XeroExportClient />
    </div>
  );
}
