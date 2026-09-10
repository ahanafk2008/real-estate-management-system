# Email-Link Verified Password Change

Account Settings → Privacy & Security → Change Password now requires **email-link
verification** (no OTP) before a new password takes effect:

1. User submits current password + new password.
2. Server verifies the **current** password via Supabase Auth (`signInWithPassword`
   against a throwaway cookie-less client).
3. The new password is stored **AES-256-GCM encrypted** in
   `pending_password_changes` (RLS deny-all; service-role only), keyed to an
   opaque 256-bit random token whose SHA-256 hash is stored server-side.
4. `supabase.auth.resetPasswordForEmail` sends the link to the **authenticated
   user's own verified email** (never client-supplied).
5. `{origin}/auth/password-verify?code=…&pt=…` exchanges Supabase's PKCE code,
   atomically claims the pending row (single-use, TTL 30 min), decrypts the
   password and applies it with `updateUser` on the user's own fresh session,
   then purges the row. The session is preserved.

## Local development: where the emails actually land

On the local stack (`supabase start`), GoTrue Auth delivers **all** transactional
email — the forgot-password recovery link, the email-link password change, and
signup confirmations — to the bundled local mail server (Mailpit), **never to
the recipient's real mailbox**. No real SMTP relay is configured locally.

- Mailpit web UI: **http://localhost:54324** — open the browser and read the
  messages there (API: `http://localhost:54324/api/v1/messages`).
- GoTrue's in-network SMTP target: `inbucket:1025` (the `[auth.email.smtp]`
  block in `supabase/config.toml`).
- The app's own SMTP client (`lib/server/email.ts`, used for the *recovery-email*
  verification messages) reaches the same server via
  `localhost:54325` (`SMTP_HOST=localhost SMTP_PORT=54325` in `.env.local`).

So "I entered my email but got nothing — not even in spam" on the local stack
means: check **Mailpit**, not your real inbox. The recovery request is accepted
by GoTrue (200 + `user_recovery_requested` audit event) and the email is
generated and delivered locally; it is simply not routed to your actual email
provider in local development.

## Recovery redirect configuration

The emailed recovery link points at GoTrue's verify endpoint and carries
`redirect_to=<NEXT_PUBLIC_APP_URL>/auth/reset-password`. GoTrue treats
same-origin redirect targets (same scheme + host + port as `site_url`) as valid
without an explicit allow-list entry, so the local flow completes without
adding `/auth/reset-password` to `additional_redirect_urls`. (If you ever set
`site_url` to an origin that differs from `NEXT_PUBLIC_APP_URL`, add the
application callback paths — `/auth/reset-password`, `/auth/password-verify` —
to the redirect allow-list in `supabase/config.toml` / the Supabase dashboard.)

## Required Supabase Dashboard configuration

- **Auth → URL Configuration → Redirect URLs**: allow-list
  `<NEXT_PUBLIC_APP_URL>/auth/password-verify`.
- **SMTP**: ensure Supabase Auth can deliver mail (built-in SMTP is rate-limited;
  custom SMTP strongly recommended in production).

## Recommended email template body (customize under Auth → Email Templates → Reset Password)

> Password Change Request — A password change was requested for your REMS account.
> If you requested this change, click the button below to verify and complete it:
> [Verify Password Change] (`{{ .ConfirmationURL }}`)
> If you did not request this change, you can safely ignore this email.
> This verification link expires after a short period and can only be used once.

The template must not contain any account data or secrets — only the confirmation URL.
