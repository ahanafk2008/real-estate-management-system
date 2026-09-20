import { getInvitationDetails } from "@/lib/services/invitation.service";
import { getCurrentProfile } from "@/lib/server/auth";
import { safeNextPath } from "@/lib/server/mfa";
import InviteAuthChoice from "./InviteAuthChoice";

export const dynamic = "force-dynamic";

/**
 * Staff invitation landing page (Batch 4Z Phase 2).
 *
 * The URL carries ONLY the invitation credential (?token=...). Company and
 * role are NEVER URL parameters and never read from the client: the browser
 * sees only the safe preview returned by the Phase 1 RPC
 * (get_staff_invitation_details: valid flag, company name, expiry, or a safe
 * reason code). Token hashes and other internal data never leave the DB.
 */
type InvitationDetailsShape = Awaited<ReturnType<typeof getInvitationDetails>>;

const REASON_COPY: Record<
  NonNullable<InvitationDetailsShape["reason"]>,
  { title: string; body: string }
> = {
  not_found: {
    title: "Invitation not found",
    body: "This invitation link is invalid. Check the link you received, or ask an administrator to send a new one.",
  },
  expired: {
    title: "Invitation expired",
    body: "This invitation has expired. Ask an administrator to issue a new one.",
  },
  revoked: {
    title: "Invitation revoked",
    body: "This invitation was revoked by an administrator and can no longer be used.",
  },
  already_used: {
    title: "Invitation already used",
    body: "This invitation has already been used. If you already have an account, sign in instead.",
  },
  invalid_token: {
    title: "Invalid invitation link",
    body: "This invitation link is malformed and cannot be processed.",
  },
  lookup_failed: {
    title: "Something went wrong",
    body: "We couldn't verify this invitation. Please try again in a moment.",
  },
};

function ReasonState({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-md border border-edge bg-surface p-4">
      <p role="alert" className="text-sm font-medium text-foreground">
        {title}
      </p>
      <p className="mt-1 text-sm text-muted">{body}</p>
    </div>
  );
}

export default async function InvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const { token, error: flowError } = await searchParams;
  // The OAuth callback (or an acceptance attempt) can bounce back here with a
  // server-side reason. It is rendered as a user-facing alert — never echoed
  // into any URL that gains authority.
  const flowErrorMessage = typeof flowError === "string" ? flowError : null;
  const tokenValue = typeof token === "string" ? token.trim() : "";
  const details =
    tokenValue.length > 0
      ? await getInvitationDetails(tokenValue)
      : { valid: false, reason: "invalid_token" };

  // Where to come back to after authenticating. safeNextPath() guarantees a
  // same-origin, path-only target; the token rides inside the path (encoded),
  // never as an open redirect parameter.
  const nextPath = tokenValue
    ? safeNextPath(`/invite?token=${encodeURIComponent(tokenValue)}`)
    : "/invite";

  // A returning recipient may already be authenticated (they followed the link
  // after signing in, or came back to the tab). Signed-out visitors see the
  // full auth choice; signed-in visitors see the one-click acceptance panel.
  const session = await getCurrentProfile();

  const header = (
    <div>
      <h1 className="font-serif text-[26px] font-normal text-foreground">Staff invitation</h1>
      <p className="mt-1 text-sm text-muted">
        You&apos;ve been invited to join a real estate workspace.
      </p>
    </div>
  );

  // The invitation's own status is reported FIRST and is authoritative: an
  // invalid, expired, revoked or already-consumed link explains itself without
  // ever consulting the visitor's membership. A member who accepted THIS
  // invitation therefore sees "already used" (a status), not a membership
  // error — the two are different facts and only the status is about the link.
  if (!details.valid) {
    const reason = REASON_COPY[(details.reason ?? "not_found") as keyof typeof REASON_COPY];
    return (
      <main className="flex flex-1 items-center justify-center bg-background px-6 py-16">
        <div className="w-full max-w-sm space-y-6">
          {header}
          <ReasonState title={reason.title} body={reason.body} />
          <p className="text-center text-sm text-muted">
            <a href="/login" className="font-medium text-foreground hover:underline">
              Go to sign in
            </a>
          </p>
        </div>
      </main>
    );
  }

  // An authenticated account that already belongs to a company can never accept
  // this (still valid) invitation: the final account model forbids transferring
  // a membership, and public.accept_staff_invitation() enforces exactly that.
  // Detect it here so the recipient gets a clear explanation instead of a
  // button that can only fail.
  const foreignMember = session !== null && session.profile.company_id !== null;

  if (foreignMember) {
    return (
      <main className="flex flex-1 items-center justify-center bg-background px-6 py-16">
        <div className="w-full max-w-sm space-y-6">
          {header}
          <div className="rounded-md border border-edge bg-surface p-4">
            <p role="alert" className="text-sm font-medium text-foreground">
              This account already belongs to a workspace
            </p>
            <p className="mt-1 text-sm text-muted">
              A staff invitation can never move an existing membership between companies. Sign in
              with the account that was invited — or ask an administrator to send a new invitation
              to the right address.
            </p>
          </div>
          <p className="text-center text-sm text-muted">
            <a href="/login" className="font-medium text-foreground hover:underline">
              Sign out and switch account
            </a>
          </p>
        </div>
      </main>
    );
  }

  const expiresAt = details.expires_at
    ? new Date(details.expires_at).toLocaleString("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : null;

  return (
    <main className="flex flex-1 items-center justify-center bg-background px-6 py-16">
      <div className="w-full max-w-sm space-y-6">
        {header}
        <div className="rounded-md border border-edge bg-surface p-4">
          <p role="status" className="text-sm font-medium text-foreground">
            You&apos;re invited to join{" "}
            <span className="font-semibold">{details.company_name}</span>
          </p>
          <p className="mt-1 text-xs text-muted">
            You will join as a staff member.
            {expiresAt ? ` This invitation expires ${expiresAt}.` : ""}
          </p>
        </div>
        <InviteAuthChoice
          token={tokenValue}
          nextPath={nextPath}
          authed={session !== null}
          flowError={flowErrorMessage}
        />
      </div>
    </main>
  );
}
