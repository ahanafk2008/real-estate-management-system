import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/layout/icons";

export const dynamic = "force-dynamic";

export default async function OwnershipAndRegistrationPage() {
  // Batch 4W: land registrations are shared company records — creating and
  // viewing them is a class-A normal operation (document writes stay ADMIN).
  await requireStaff();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ownership & Registration"
        subtitle="Manage land registrations for BMR accounts"
        backHref="/dashboard"
      />
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Link href="/land-registration" className="group">
          <Card className="h-full transition-shadow hover:shadow-md">
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                <Icon name="doc" className="h-4 w-4 text-muted" />
                Completed Land Registrations
              </span>
            }
            description="View completed land registrations and deed records linked to BMR accounts."
          />
          <div className="px-4 pb-4">
            <p className="text-sm text-muted">
              View completed land registrations with deed numbers, purchaser and seller details, plot sizes, and documents.
            </p>
              <p className="mt-3 text-sm font-medium text-foreground underline-offset-4 group-hover:underline">
                View registrations →
              </p>
            </div>
          </Card>
        </Link>
      </div>
    </div>
  );
}
