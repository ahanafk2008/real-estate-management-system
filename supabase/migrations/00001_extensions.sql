-- 00001: Required extensions.
--
-- gen_random_uuid() is part of core PostgreSQL since 13, but pgcrypto is the
-- canonical Supabase extension that guarantees it on every managed instance
-- and also provides crypt()/gen_salt() for the development seed (auth.users).
create extension if not exists pgcrypto;
