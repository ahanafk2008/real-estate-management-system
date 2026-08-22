import Link from "next/link";
import { requireStaff } from "@/lib/server/auth";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default async function DocumentsPage() {
  await requireStaff();
  return (
    <div className="space-y-5">
      <PageHeader title="Documents" subtitle="Uploaded files live on customer and BMR records" backHref="/dashboard" />
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Card>
          <CardHeader title="Customer documents" description="NID, photographs and other customer files" />
          <div className="px-4 pb-4">
            <Link href="/customers" className="text-sm font-medium text-foreground underline underline-offset-4 hover:text-muted">
              Browse customers →
            </Link>
          </div>
        </Card>
        <Card>
          <CardHeader title="BMR documents" description="Booking paperwork attached to a BMR account" />
          <div className="px-4 pb-4">
            <Link href="/bmrs" className="text-sm font-medium text-foreground underline underline-offset-4 hover:text-muted">
              Browse BMR accounts →
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}