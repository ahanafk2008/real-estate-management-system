import { requireStaff } from "@/lib/server/auth";
import CustomerForm from "./CustomerForm";
import { PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

export default async function NewCustomerPage() {
  await requireStaff();
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="New Customer" subtitle="Add a customer record" backHref="/customers" />
      <div className="rounded-lg border border-edge bg-surface p-5">
        <CustomerForm />
      </div>
    </div>
  );
}