# Security Principles

These principles must guide all future implementation.

1. **Never expose Supabase service-role credentials to the browser.** The
   service-role key is used only server-side or in database functions, never
   in client code or in `NEXT_PUBLIC_*` variables.

2. **Financial calculations must be validated server-side / database-side.**
   The browser is never the authority for money.

3. **Never trust client-side payment amounts.** Recalculate and validate all
   amounts on the server and in the database before recording a payment.

4. **Use database constraints where appropriate.** Use `NOT NULL`, `CHECK`,
   foreign keys, and unique constraints (and later Row Level Security) so
   invalid data cannot be written.

5. **Use Row Level Security when database implementation begins.** Every
   customer-facing table is protected so customer information cannot be read
   or written without authorization.

6. **Never permanently delete financial history through normal UI
   operations.** Payments become `CANCELLED` or `BOUNCED`; other records are
   soft-deleted and recoverable for 90 days.

7. **Keep audit history for important changes.** Record who, what, and when for
   important operations.

8. **Validate uploaded file type and size.** Only JPG, PNG, and PDF, maximum
   5 MB, checked server-side.

9. **Do not expose customer documents publicly.** Documents live in private
   Supabase Storage buckets behind access checks, never in the public folder.

## Environment variables

- Credentials are stored in local environment files (`.env.local`, never
  committed).
- `.env.example` documents which variables are required, with empty
  placeholders only.
