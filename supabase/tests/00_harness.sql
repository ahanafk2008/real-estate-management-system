-- 00_harness.sql — minimal Supabase-compatible shims for running the migrations
-- and tests on a plain PostgreSQL instance (e.g. a throwaway Docker container).
--
-- On real Supabase these schemas/roles already exist and this file is NOT
-- needed. It only guarantees that `auth.uid()`, `auth.users`, `storage.buckets`
-- and the `authenticated` role exist so the migrations validate cleanly.
--
-- Supabase parity: pgcrypto lives in the `extensions` schema on real Supabase,
-- and later migrations (e.g. 00075) call `extensions.digest(...)` /
-- `extensions.gen_random_bytes(...)` with
-- `search_path = public, extensions, pg_catalog`. Vanilla PostgreSQL has no
-- `extensions` schema, so 00001 would install pgcrypto into `public` and the
-- fully-qualified `extensions.*` calls would fail. Reproduce the Supabase
-- layout here, before any migration runs. Guarded so an already-installed
-- pgcrypto (in any schema) is left exactly where it is — never relocated.

create schema if not exists extensions;

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pgcrypto') then
    create extension pgcrypto with schema extensions;
  end if;
end $$;

-- Supabase parity (search_path): hosted Supabase includes `extensions` in the
-- database default search_path, which is why unqualified pgcrypto calls in
-- seed.sql and the test fixtures (crypt()/gen_salt()) resolve there. Vanilla
-- PostgreSQL's default ("$user", public) does not. ALTER DATABASE only affects
-- future sessions; every migration/seed/test runs in its own psql session.
do $$
begin
  execute format(
    'alter database %I set search_path = "$user", public, extensions',
    current_database());
end $$;

create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key,
  instance_id uuid,
  email text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  raw_app_meta_data jsonb default '{}'::jsonb,
  raw_user_meta_data jsonb default '{}'::jsonb,
  aud text default 'authenticated',
  role text default 'authenticated',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  confirmation_token text,
  recovery_token text,
  email_change_token_new text,
  email_change text,
  email_change_token_current text,
  phone_change_token text,
  reauthentication_token text
);

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create or replace function auth.role() returns text
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon')
$$;

create schema if not exists storage;

create table if not exists storage.buckets (
  id text primary key,
  name text,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  created_at timestamptz default now(),
  owner uuid,
  metadata jsonb
);

alter table storage.objects enable row level security;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end $$;

-- Supabase parity: the service_role key bypasses RLS and has full DML on
-- application tables/sequences/functions. The disposable plain-Postgres test
-- environment needs these explicit grants; real Supabase provides them
-- automatically. Idempotent and safe to re-run.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
