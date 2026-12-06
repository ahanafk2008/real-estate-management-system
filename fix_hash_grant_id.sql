CREATE OR REPLACE FUNCTION public.hash_grant_id(p_grant_id text) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
BEGIN
    RETURN encode(digest(p_grant_id::text, 'sha256'::text), 'hex');
END $$;

REVOKE ALL ON FUNCTION public.hash_grant_id(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.hash_grant_id(text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hash_grant_id(text) TO service_role;
