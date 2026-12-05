# Real Estate Management System

Internal management system for a small real-estate company in Bangladesh.
Manages customers, BMR accounts, properties/plots, booking money, 50 monthly
installments, development charges, payments, payment allocations, bounced
cheques, land registration (the authoritative registration/ownership-change
workflow), customer/BMR documents, the project map, audit history, and 90-day
deleted-record recovery.

## Status

**Foundation stage.** The development environment, project structure, and
planning documentation are complete. No business features have been built yet.

## Tech stack

- **Next.js** (App Router) + **TypeScript** + **React**
- **Tailwind CSS**
- **Supabase**: PostgreSQL, Supabase Auth, Supabase Storage
- Hosting: Vercel-compatible
- Package manager: **npm**

## Getting started

Prerequisites: Node.js 20.9+ (this project was generated with Node 24) and npm.

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env.local   # then fill in Supabase values when available

# 3. Start the development server
npm run dev
```

Open http://localhost:3001 in your browser.

## Scripts

| Command         | Description                                    |
| --------------- | ---------------------------------------------- |
| `npm run dev`   | Start the development server (Turbopack).      |
| `npm run build` | Create a production build.                     |
| `npm run start` | Start the production server.                   |
| `npm run lint`  | Run ESLint.                                    |

TypeScript checking: run `npx tsc --noEmit`.

## Project structure

```text
app/             Next.js App Router routes and layouts
components/      Reusable UI components (empty at foundation stage)
lib/             Shared library code: Supabase clients, services (planned)
types/           Shared TypeScript types (planned)
hooks/           Shared React hooks (planned)
utils/           Pure helper functions (planned)
public/          Static assets
supabase/
  migrations/    SQL migrations (planned)
  seed/          Seed data (planned)
  functions/     Database/edge functions (planned)
docs/            Planning documentation (project plan, business rules)
tests/           Test suite (planned)
```

The `@/*` import alias maps to the project root (see `tsconfig.json`).

## Documentation

- `docs/PROJECT_OVERVIEW.md` — purpose of the system
- `docs/ARCHITECTURE.md` — system architecture
- `docs/DATABASE_PLAN.md` — planned entities (no tables created yet)
- `docs/BUSINESS_RULES.md` — confirmed business rules
- `docs/SECURITY_PRINCIPLES.md` — security principles

## Environment variables

See `.env.example`. Real credentials belong in `.env.local`, which is git
ignored. Never commit secrets.