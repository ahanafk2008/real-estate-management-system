import { requireStaff } from "@/lib/server/auth";
import { listProjects } from "@/lib/repositories/project.repository";
import { getCustomer } from "@/lib/repositories/customer.repository";
import { PageHeader } from "@/components/ui/page-header";
import { CreateBmrWizard } from "@/components/bmr/create-wizard";

export const dynamic = "force-dynamic";

export default async function NewBmrPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string }>;
}) {
  await requireStaff();
  const { customer: customerId } = await searchParams;
  const projects = await listProjects({ status: "ACTIVE" });

  let initialCustomer: { id: string; full_name: string } | undefined;
  if (customerId) {
    const customer = await getCustomer(customerId);
    if (customer) initialCustomer = { id: customer.id, full_name: customer.full_name };
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="Create BMR Account" subtitle="New booking money account for a customer" backHref="/bmrs" />
      <CreateBmrWizard projects={projects} initialCustomer={initialCustomer} />
    </div>
  );
}