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
