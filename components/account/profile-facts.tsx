"use client";

import { useUserDateFormatter } from "@/utils/user-format";

interface ProfileFactsProps {
  name: string;
  email: string | null | undefined;
  phone: string | null | undefined;
  accountId: string;
  createdAt: string | null | undefined;
  lastLogin: string | null | undefined;
}

export function ProfileFacts({ name, email, phone, accountId, createdAt, lastLogin }: ProfileFactsProps) {
  const { formatDateTime } = useUserDateFormatter();

  return (
    <dl className="grid grid-cols-1 gap-y-2 sm:grid-cols-2 sm:gap-x-8">
      <Row label="Name" value={name} />
      <Row label="Email" value={email ?? "—"} />
      <Row label="Phone" value={phone ?? "—"} />
      <Row label="Account ID" value={<span className="font-mono text-[12px]">{accountId}</span>} />
      <Row label="Created" value={createdAt ? formatDateTime(createdAt) : "—"} />
      <Row label="Last login" value={lastLogin ? formatDateTime(lastLogin) : "—"} />
    </dl>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-edge py-2 first:border-t-0 first:pt-0 sm:flex-col sm:items-start sm:justify-start sm:gap-0 sm:border-t-0 sm:py-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="text-sm text-foreground">{value}</dd>
    </div>
  );
}
