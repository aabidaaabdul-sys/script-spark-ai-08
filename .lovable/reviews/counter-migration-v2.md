# Replacement counter migration — review only

## Confirmed contract

Inspected the managed database catalog, migrations `0006_shared_atomic_limits_and_storyboard_save.sql` and `0008_shared_limiter_explicit_private_permissions.sql`, the active generation guard and counter client, generated RPC types, and the legacy shared endpoint helper.

- Five columns, all NOT NULL and without defaults: `subject text`, `bucket text`, `window_start timestamptz`, `request_count integer`, `expires_at timestamptz`.
- Primary key: `(subject, bucket, window_start)`; count constraint: `request_count > 0`; B-tree expiry index.
- RLS enabled, no browser policies or table triggers.
- Exact function signature and argument names preserved; one row containing `allowed boolean` and `retry_after integer`.
- Preserves fixed windows, capped atomic upsert, and the original expiry calculation. It neither adds automatic cleanup nor changes limits.
- Server-only caller check remains `auth.role() = 'service_role'`.

## Deliberate hardening relative to the original

- Explicit NULL argument rejection closes the original SQL three-valued-logic validation gap.
- `SECURITY DEFINER` retained, but `search_path = pg_catalog` and schema-qualified application objects avoid resolving executable objects through a writable application schema.
- Service role gets SELECT/INSERT/UPDATE only, not the original ALL grant; no DELETE/TRUNCATE/REFERENCES/TRIGGER/MAINTAIN grant. No sequence privileges are needed.
- Browser roles and PUBLIC receive no function/table privileges. Database-owner rights are inherent and retained.
- Compatible existing tables and rows are preserved. A conflicting table, primary key, constraint, index, policy, trigger, or different existing function stops the transaction; nothing is dropped or silently overwritten.
- A second run of this exact migration succeeds without resetting counts. An existing older/different function requires separate review rather than automatic replacement.

## Verification already performed

- Isolated PGlite: fresh installation and all six connectivity checks true; exact rerun preserves rows; compatible original table preserves existing row; 3 admissions/9 denials; retry bounds; anon/authenticated denial; explicit server-role check; six invalid/null argument cases; incompatible policy abort with rows intact.
- Application protection tests: 36 passed, 0 failed.
- PGlite serializes operations, so independent live PostgreSQL connection concurrency is NOT verified.
- No live migration, data change, deployment, or post-install production success is claimed.

## Execution boundary

This is for the owner-confirmed replacement backend only. The available Lovable migration tool targets the managed database, not that replacement. Do not run this through the managed migration tool. After approval, execute the whole reviewed transaction in the replacement SQL editor, then provide the six-column result. A live RPC and production endpoint test follow that execution.

## Complete migration SQL

```sql
-- REVIEW ONLY. Target: the owner-confirmed replacement backend.
-- Run the entire transaction only after approval, using its SQL editor.
-- No project/account/media objects or rows are touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Do not silently reuse an incompatible table.
DO $preflight$
DECLARE
  actual_columns text[];
BEGIN
  IF to_regclass('public.request_rate_limits') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_class
                   WHERE oid = 'public.request_rate_limits'::regclass
                     AND relkind = 'r') THEN
      RAISE EXCEPTION 'Counter name is not an ordinary table; stop for review';
    END IF;
    SELECT array_agg(attname || ':' || format_type(atttypid, atttypmod)
                     || ':' || attnotnull::text ORDER BY attnum)
      INTO actual_columns
      FROM pg_attribute
      WHERE attrelid = 'public.request_rate_limits'::regclass
        AND attnum > 0 AND NOT attisdropped;
    IF actual_columns IS DISTINCT FROM ARRAY[
      'subject:text:true', 'bucket:text:true',
      'window_start:timestamp with time zone:true',
      'request_count:integer:true', 'expires_at:timestamp with time zone:true'
    ] THEN
      RAISE EXCEPTION 'Existing counter columns differ; stop for review';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      WHERE c.conrelid = 'public.request_rate_limits'::regclass
        AND c.contype = 'p' AND NOT c.condeferrable
        AND (SELECT array_agg(a.attname::text ORDER BY k.ord)
             FROM unnest(c.conkey) WITH ORDINALITY k(num, ord)
             JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.num)
            = ARRAY['subject','bucket','window_start']
    ) THEN
      RAISE EXCEPTION 'Existing counter primary key differs; stop for review';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policy
               WHERE polrelid = 'public.request_rate_limits'::regclass) OR
       EXISTS (SELECT 1 FROM pg_trigger
               WHERE tgrelid = 'public.request_rate_limits'::regclass
                 AND NOT tgisinternal) THEN
      RAISE EXCEPTION 'Existing counter policies/triggers need review';
    END IF;
  END IF;
END;
$preflight$;

CREATE TABLE IF NOT EXISTS public.request_rate_limits (
  subject text NOT NULL,
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL,
  expires_at timestamptz NOT NULL,
  CONSTRAINT request_rate_limits_request_count_check CHECK (request_count > 0),
  CONSTRAINT request_rate_limits_pkey PRIMARY KEY (subject, bucket, window_start)
);
-- No browser role receives any counter-table access.
REVOKE ALL ON TABLE public.request_rate_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.request_rate_limits FROM service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.request_rate_limits TO service_role;
ALTER TABLE public.request_rate_limits ENABLE ROW LEVEL SECURITY;

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.request_rate_limits'::regclass
                   AND conname = 'request_rate_limits_request_count_check') THEN
    ALTER TABLE public.request_rate_limits
      ADD CONSTRAINT request_rate_limits_request_count_check CHECK (request_count > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.request_rate_limits'::regclass
                   AND conname = 'request_rate_limits_request_count_check'
                   AND contype = 'c' AND convalidated
                   AND pg_get_expr(conbin, conrelid) = '(request_count > 0)') THEN
    RAISE EXCEPTION 'Existing counter count constraint differs; stop for review';
  END IF;
END;
$constraints$;

CREATE INDEX IF NOT EXISTS request_rate_limits_expiry
  ON public.request_rate_limits (expires_at);
DO $index_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class ix ON ix.oid = i.indexrelid
    JOIN pg_am am ON am.oid = ix.relam
    WHERE i.indexrelid = 'public.request_rate_limits_expiry'::regclass
      AND i.indrelid = 'public.request_rate_limits'::regclass
      AND i.indisvalid AND i.indisready AND NOT i.indisunique
      AND am.amname = 'btree' AND i.indnatts = 1
      AND i.indpred IS NULL AND i.indexprs IS NULL
      AND i.indkey::text = (SELECT attnum::text FROM pg_attribute
        WHERE attrelid = i.indrelid AND attname = 'expires_at')
  ) THEN
    RAISE EXCEPTION 'Existing expiry index differs; stop for review';
  END IF;
END;
$index_check$;

-- Install only when absent; do not overwrite a different existing function.
DO $install$
DECLARE
  existing oid := to_regprocedure('public.consume_shared_rate_limit(text,text,integer,integer)');
  body text := $body$
DECLARE
  win timestamptz;
  cnt integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server access required' USING ERRCODE = '42501';
  END IF;
  IF p_subject IS NULL OR length(p_subject) NOT BETWEEN 8 AND 160 OR
     p_bucket IS NULL OR length(p_bucket) NOT BETWEEN 1 AND 100 OR
     p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 1 AND 86400 OR
     p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'Invalid limit arguments' USING ERRCODE = '22023';
  END IF;
  win := to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds);
  INSERT INTO public.request_rate_limits AS counters
    (subject, bucket, window_start, request_count, expires_at)
  VALUES (p_subject, p_bucket, win, 1,
          win + make_interval(secs => p_window_seconds * 2))
  ON CONFLICT (subject, bucket, window_start)
  DO UPDATE SET request_count = counters.request_count + 1
    WHERE counters.request_count < p_limit
  RETURNING request_count INTO cnt;
  RETURN QUERY SELECT cnt IS NOT NULL,
    greatest(1, ceil(extract(epoch FROM
      win + make_interval(secs => p_window_seconds) - now()))::integer);
END;
$body$;
BEGIN
  IF existing IS NULL THEN
    -- Avoid introducing an ambiguous PostgREST overload.
    IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname = 'consume_shared_rate_limit') THEN
      RAISE EXCEPTION 'Different counter function signature exists; stop for review';
    END IF;
    EXECUTE format('CREATE FUNCTION public.consume_shared_rate_limit(
      p_subject text, p_bucket text, p_window_seconds integer, p_limit integer)
      RETURNS TABLE (allowed boolean, retry_after integer)
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS %L', body);
  ELSIF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
    WHERE p.oid = existing AND p.prosrc = body AND p.prosecdef
      AND l.lanname = 'plpgsql' AND p.proretset
      AND pg_get_function_result(p.oid) = 'TABLE(allowed boolean, retry_after integer)'
      AND p.proargnames = ARRAY['p_subject','p_bucket','p_window_seconds','p_limit','allowed','retry_after']
      AND p.proconfig = ARRAY['search_path=pg_catalog']
  ) THEN
    RAISE EXCEPTION 'Existing counter function differs; stop for review';
  END IF;
END;
$install$;

REVOKE ALL ON FUNCTION public.consume_shared_rate_limit(text,text,integer,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_shared_rate_limit(text,text,integer,integer)
  TO service_role;

-- These six columns must all be true before committing.
DO $verify$
BEGIN
  IF NOT (
    NOT has_table_privilege('anon', 'public.request_rate_limits', 'SELECT') AND
    NOT has_table_privilege('authenticated', 'public.request_rate_limits', 'SELECT') AND
    NOT has_function_privilege('anon', 'public.consume_shared_rate_limit(text,text,integer,integer)', 'EXECUTE') AND
    NOT has_function_privilege('authenticated', 'public.consume_shared_rate_limit(text,text,integer,integer)', 'EXECUTE') AND
    has_function_privilege('service_role', 'public.consume_shared_rate_limit(text,text,integer,integer)', 'EXECUTE') AND
    (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.request_rate_limits'::regclass)
  ) THEN
    RAISE EXCEPTION 'Counter access verification failed; transaction rolled back';
  END IF;
END;
$verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Same six-column connectivity verification requested by the owner.
SELECT
  to_regclass('public.request_rate_limits') IS NOT NULL AS counter_table_present,
  to_regprocedure('public.consume_shared_rate_limit(text,text,integer,integer)') IS NOT NULL AS counter_function_present,
  has_table_privilege('service_role', 'public.request_rate_limits', 'SELECT') AS service_table_select,
  has_table_privilege('service_role', 'public.request_rate_limits', 'INSERT') AS service_table_insert,
  has_table_privilege('service_role', 'public.request_rate_limits', 'UPDATE') AS service_table_update,
  has_function_privilege('service_role', 'public.consume_shared_rate_limit(text,text,integer,integer)', 'EXECUTE') AS service_function_execute;
```
