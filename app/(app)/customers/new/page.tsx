import { requireStaff } from "@/lib/server/auth";
import CustomerForm from "./CustomerForm";

export const dynamic = "force-dynamic";

export default async function NewCustomerPage() {
  await requireStaff();
  return (
    <div className="mx-auto max-w-3xl">
      <CustomerForm />
    </div>
  );
}