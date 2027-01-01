-- Stage 3 ACL assertions. Run after migrations against a disposable DB.
DO $assert_api_table_acl$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.oid,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
  LOOP
    IF has_table_privilege('anon',r.oid,'TRUNCATE') OR has_table_privilege('anon',r.oid,'TRIGGER')
       OR has_table_privilege('anon',r.oid,'REFERENCES') THEN
      RAISE EXCEPTION 'anon unexpected table control privilege on public.%',r.relname;
    END IF;
    IF has_table_privilege('authenticated',r.oid,'TRUNCATE') OR has_table_privilege('authenticated',r.oid,'TRIGGER')
       OR has_table_privilege('authenticated',r.oid,'REFERENCES') THEN
      RAISE EXCEPTION 'authenticated unexpected table control privilege on public.%',r.relname;
    END IF;
  END LOOP;
END;
$assert_api_table_acl$;

-- MAINTAIN is available in PostgreSQL 17+; use dynamic SQL for version compatibility.
DO $assert_maintain$
BEGIN
  IF current_setting('server_version_num')::integer >= 170000 THEN
    EXECUTE $check$
      DO $inner$
      DECLARE r record;
      BEGIN
        FOR r IN SELECT c.oid,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relkind IN ('r','p')
        LOOP
          IF has_table_privilege('anon',r.oid,'MAINTAIN') THEN
            RAISE EXCEPTION 'anon unexpected MAINTAIN privilege on public.%',r.relname;
          END IF;
          IF has_table_privilege('authenticated',r.oid,'MAINTAIN') THEN
            RAISE EXCEPTION 'authenticated unexpected MAINTAIN privilege on public.%',r.relname;
          END IF;
        END LOOP;
      END $inner$;
    $check$;
  END IF;
END;
$assert_maintain$;

-- Future tables created by the supported schema owners must inherit no
-- TRUNCATE/REFERENCES/TRIGGER/MAINTAIN grants for API roles or PUBLIC.
DO $assert_default_table_acl$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
    WHERE d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype = 'r'
      AND d.defaclrole IN ('postgres'::regrole, 'supabase_admin'::regrole)
      AND acl.grantee IN (0, 'anon'::regrole::oid, 'authenticated'::regrole::oid)
      AND acl.privilege_type IN ('TRUNCATE', 'REFERENCES', 'TRIGGER')
  ) THEN
    RAISE EXCEPTION 'public default ACLs retain table control privileges for API roles or PUBLIC';
  END IF;

  IF current_setting('server_version_num')::integer >= 170000 AND EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
    WHERE d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype = 'r'
      AND d.defaclrole IN ('postgres'::regrole, 'supabase_admin'::regrole)
      AND acl.grantee IN (0, 'anon'::regrole::oid, 'authenticated'::regrole::oid)
      AND acl.privilege_type = 'MAINTAIN'
  ) THEN
    RAISE EXCEPTION 'public default ACLs retain MAINTAIN for API roles or PUBLIC';
  END IF;
END;
$assert_default_table_acl$;

-- Keep the reviewed delete RPC EXECUTE grant: it enforces author-only,
-- active-membership and the DB-clock 15-minute deletion contract.
-- Keep app_private.message_cleanup_queue worker-only; do not add a client RLS policy.
