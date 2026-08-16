# supabase/

Schema-adjacent work for the Supabase backend lives here. **Nothing in this
folder is implemented yet** — this is the intended layout.

```text
supabase/
├── migrations/    SQL migration files, applied in order (planned)
├── seed/          Seed/reference data scripts (planned)
└── functions/     Database functions and/or Edge Functions (planned)
```

## Planned contents (no files created yet)

- **Migrations**: one file per schema change. When database implementation
  begins, the first migration will create the entities from
  `docs/DATABASE_PLAN.md` — customers, BMR accounts, properties, installments,
  payments, payment allocations, development charges, ownership history,
  documents, audit logs, and trash/recovery.
- **Seed**: reference data needed for development.
- **Functions**: important financial operations (payment allocation, cheque
  reversal) are intended to run in database transactions, so a database
  function or a transaction-bound approach is expected here.

## Configuration note

`SUPABASE_CONFIG_DIR=supabase` may be set when the Supabase CLI is adopted.