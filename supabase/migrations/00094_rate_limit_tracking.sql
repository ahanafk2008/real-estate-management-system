-- ---------------------------------------------------------------------------
-- 00094: Distributed rate limiting (PostgreSQL atomic operations)
--
-- Replaces in-memory Map with database-backed rate limiting that works
-- across multiple application instances. Uses atomic UPSERT with
-- conditional increments to prevent race conditions.
--
-- SECURITY:
--   * RLS enabled with NO policies → completely inaccessible to anon and
--     authenticated clients. Only the service-role key may touch this table.
--   * Client identifiers are derived from verified proxy headers only.
--   * Expired entries are cleaned up automatically.
-- ---------------------------------------------------------------------------

-- Rate limit tracking table (service-role only)
create table public.rate_limit_counters (
    id uuid primary key default gen_random_uuid(),
    -- Composite key: prefix + identifier (e.g., "signin:192.168.1.1")
    key text not null unique,
    count integer not null default 1,
    window_start timestamptz not null default now(),
    window_seconds integer not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index rate_limit_counters_window_start_idx
    on public.rate_limit_counters (window_start);

alter table public.rate_limit_counters enable row level security;

-- Privileges: SERVICE ROLE ONLY.
revoke all on public.rate_limit_counters from anon, authenticated;
grant select, insert, update, delete on public.rate_limit_counters to service_role;

-- ---------------------------------------------------------------------------
-- Atomic check-and-increment function
-- Returns: allowed (boolean), remaining (integer), reset_at (timestamptz), retry_after_seconds (integer)
-- ---------------------------------------------------------------------------
create or replace function public.check_rate_limit(
    p_key text,
    p_max_requests integer,
    p_window_seconds integer
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public as $$
declare
    v_now timestamptz := now();
    v_window_start timestamptz := v_now - (p_window_seconds || ' seconds')::interval;
    v_result jsonb;
    v_count integer;
    v_reset_at timestamptz;
begin
    if p_key is null or p_max_requests <= 0 or p_window_seconds <= 0 then
        return jsonb_build_object(
            'allowed', false,
            'remaining', 0,
            'reset_at', v_now,
            'retry_after_seconds', p_window_seconds
        );
    end if;

    -- Atomic upsert with conditional increment
    -- If the window has expired, reset count to 1
    -- If within window and under limit, increment
    -- If at limit, return denied
    with upserted as (
        insert into public.rate_limit_counters (key, count, window_start, window_seconds, updated_at)
        values (p_key, 1, v_now, p_window_seconds, v_now)
        on conflict (key) do update
            set count = case
                            when rate_limit_counters.window_start < v_window_start then 1
                            when rate_limit_counters.count >= p_max_requests then rate_limit_counters.count
                            else rate_limit_counters.count + 1
                          end,
                window_start = case
                                   when rate_limit_counters.window_start < v_window_start then v_now
                                   else rate_limit_counters.window_start
                               end,
                window_seconds = p_window_seconds,
                updated_at = v_now
            where rate_limit_counters.window_start < v_window_start
               or rate_limit_counters.count < p_max_requests
        returning count, window_start, window_seconds
    )
    select jsonb_build_object(
               'allowed', (count <= p_max_requests),
               'remaining', greatest(p_max_requests - count, 0),
               'reset_at', (window_start + (window_seconds || ' seconds')::interval),
               'retry_after_seconds', case
                                          when count > p_max_requests then
                                              extract(epoch from (window_start + (window_seconds || ' seconds')::interval - v_now))::int
                                          else null
                                      end
           )
      from upserted
      into v_result;

    -- If upsert didn't return (conflict but at limit), fetch current state
    if v_result is null then
        select jsonb_build_object(
                   'allowed', false,
                   'remaining', 0,
                   'reset_at', (window_start + (window_seconds || ' seconds')::interval),
                   'retry_after_seconds', extract(epoch from (window_start + (window_seconds || ' seconds')::interval - v_now))::int
               )
          from public.rate_limit_counters
         where key = p_key
         into v_result;
    end if;

    return coalesce(v_result, jsonb_build_object(
        'allowed', false,
        'remaining', 0,
        'reset_at', v_now,
        'retry_after_seconds', p_window_seconds
    ));
end $$;

comment on function public.check_rate_limit(text, integer, integer) is
    'Atomically check and increment rate limit counter. Returns {allowed, remaining, reset_at, retry_after_seconds}. Server-side (service-role) only.';

revoke all on function public.check_rate_limit(text, integer, integer) from public;
revoke all on function public.check_rate_limit(text, integer, integer) from anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Cleanup expired rate limit counters (can be run via pg_cron or scheduled job)
-- ---------------------------------------------------------------------------
create or replace function public.cleanup_expired_rate_limit_counters()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public as $$
declare
    v_count integer;
    v_cutoff timestamptz := now() - interval '24 hours';
begin
    delete from public.rate_limit_counters
     where window_start < v_cutoff;

    get diagnostics v_count = row_count;
    return v_count;
end $$;

comment on function public.cleanup_expired_rate_limit_counters() is
    'Clean up expired rate limit counters older than 24h. Returns count deleted. Server-side (service-role) only.';

revoke all on function public.cleanup_expired_rate_limit_counters() from public;
revoke all on function public.cleanup_expired_rate_limit_counters() from anon, authenticated;
grant execute on function public.cleanup_expired_rate_limit_counters() to service_role;
