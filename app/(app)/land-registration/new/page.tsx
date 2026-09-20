import { requireStaff } from "@/lib/server/auth";
import { PageHeader } from "@/components/ui/page-header";
import { CreateLandRegistrationForm } from "@/components/land-registration/create-form";

export const dynamic = "force-dynamic";

export default async function NewLandRegistrationPage() {
  await requireStaff();

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title="New Land Registration"
        subtitle="Record a completed deed against a BMR account"
        backHref="/land-registration"
      />
      <CreateLandRegistrationForm />
    </div>
  );
}
