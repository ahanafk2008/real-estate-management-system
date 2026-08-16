# tests/

Testing foundation. No business tests are written yet.

## Planned coverage

The system will require strong tests around:

- payment calculations
- installment allocation
- balances
- cancellations
- cheque reversals
- ownership transfers
- BMR rules

## Setup notes

A test runner is **not installed yet** to keep the foundation minimal per the
project brief. When tests begin:

- Prefer testing pure finance logic (`utils/`) as unit tests, since functions
  such as installment allocation should be deterministic and side-effect free.
- Test database-level rules with transactions / rollback patterns.
- `npm run lint` and `npx tsc --noEmit` are the current quality gates.