### Summary
- Add reproducible GitHub Actions CI workflows.
- Add application checks for TypeScript, ESLint, and production build.
- Add disposable PostgreSQL database tests.
- Document local CI reproduction steps.

### Local Verification
- TypeScript: passed
- ESLint: 0 errors, 8 warnings
- Production build: passed
- Database tests: 32/32 passed locally

### Notes
- 94 migrations applied in the disposable PostgreSQL test environment.
- No direct changes to master.
- Awaiting GitHub Actions verification.