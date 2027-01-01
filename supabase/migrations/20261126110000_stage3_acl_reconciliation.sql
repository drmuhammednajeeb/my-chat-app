-- Stage 3: narrowly reconcile non-RLS table control privileges.
-- Preserve ordinary CRUD grants; revoke only control privileges identified by audit.
-- Forward-only and idempotent. Replay and test on a disposable database first.
BEGIN;

REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM anon, authenticated, PUBLIC;

-- Prevent the same control privileges from reappearing on tables created later.
-- Supabase-managed schemas can have more than one object owner; reconcile both
-- roles that currently hold public-schema default table ACLs.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon, authenticated, PUBLIC;

DO $maintain_revoke$
BEGIN
  IF current_setting('server_version_num')::integer >= 170000 THEN
    EXECUTE 'REVOKE MAINTAIN ON ALL TABLES IN SCHEMA public FROM anon, authenticated, PUBLIC';
  END IF;
END;
$maintain_revoke$;

DO $maintain_default_revoke$
BEGIN
  IF current_setting('server_version_num')::integer >= 170000 THEN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE MAINTAIN ON TABLES FROM anon, authenticated, PUBLIC';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE MAINTAIN ON TABLES FROM anon, authenticated, PUBLIC';
  END IF;
END;
$maintain_default_revoke$;

DO $assert_privileges$
DECLARE
  r record;
BEGIN
  -- Default ACLs are part of the boundary: future public tables must not
  -- regain destructive/control privileges through owner defaults.
  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
    WHERE d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype = 'r'
      AND d.defaclrole IN ('postgres'::regrole, 'supabase_admin'::regrole)
      AND acl.grantee IN (0, 'anon'::regrole::oid, 'authenticated'::regrole::oid)
      AND acl.privilege_type IN ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')
  ) THEN
    RAISE EXCEPTION 'public default table ACLs still grant control privileges to API roles or PUBLIC';
  END IF;

  FOR r IN
    SELECT c.oid, c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
  LOOP
    IF has_table_privilege('anon', r.oid, 'TRUNCATE')
       OR has_table_privilege('anon', r.oid, 'TRIGGER')
       OR has_table_privilege('anon', r.oid, 'REFERENCES') THEN
      RAISE EXCEPTION 'anon retains table control privilege on public.%', r.relname;
    END IF;
    IF has_table_privilege('authenticated', r.oid, 'TRUNCATE')
       OR has_table_privilege('authenticated', r.oid, 'TRIGGER')
       OR has_table_privilege('authenticated', r.oid, 'REFERENCES') THEN
      RAISE EXCEPTION 'authenticated retains table control privilege on public.%', r.relname;
    END IF;
  END LOOP;

  IF current_setting('server_version_num')::integer >= 170000 THEN
    EXECUTE $check_maintain$
      DO $inner$
      DECLARE t record;
      BEGIN
        FOR t IN SELECT c.oid,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relkind IN ('r','p')
        LOOP
          IF has_table_privilege('anon',t.oid,'MAINTAIN') THEN
            RAISE EXCEPTION 'anon retains MAINTAIN on public.%',t.relname;
          END IF;
          IF has_table_privilege('authenticated',t.oid,'MAINTAIN') THEN
            RAISE EXCEPTION 'authenticated retains MAINTAIN on public.%',t.relname;
          END IF;
        END LOOP;
      END $inner$;
    $check_maintain$;
  END IF;
END;
$assert_privileges$;

COMMIT;
