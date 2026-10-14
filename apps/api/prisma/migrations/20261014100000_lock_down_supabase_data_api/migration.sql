-- Lock down the Supabase Data API (PostgREST/GraphQL) for every application table.
--
-- Oyinca reads and writes Postgres exclusively through Prisma using the
-- `postgres` role, which owns these tables and has BYPASSRLS. Nothing in the
-- product is designed to be reachable with the public `anon` / `authenticated`
-- Supabase keys. Before this migration every public table had RLS disabled and
-- full SELECT/INSERT/UPDATE/DELETE granted to `anon`, so anyone holding the
-- (publishable, and previously committed) anon key could read password hashes
-- and encrypted OAuth tokens or rewrite subscriptions through
-- https://<project>.supabase.co/rest/v1/.
--
-- This migration is additive and non-destructive: no data or columns change.
-- It (1) enables RLS on every public table with no permissive policy, which
-- denies the API roles by default, and (2) revokes their privileges, including
-- default privileges for future tables. The service_role and the Prisma role
-- are unaffected. Role guards make it a no-op on plain Postgres (CI, local).

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated';
  END IF;
END $$;
