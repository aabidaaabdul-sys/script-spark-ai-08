# Replacement backend counter verification

Run this entire block once in the SQL editor for replacement project `gxmpbmxddvdxjwtdfrxv`.

It does not create, alter, or delete any object or row. The final `NOTIFY` only asks the API to reload its schema cache.

```sql
SELECT
  to_regclass('public.request_rate_limits') IS NOT NULL AS counter_table_present,
  to_regprocedure('public.consume_shared_rate_limit(text,text,integer,integer)') IS NOT NULL AS counter_function_present,
  has_table_privilege('service_role', 'public.request_rate_limits', 'SELECT') AS service_table_select,
  has_table_privilege('service_role', 'public.request_rate_limits', 'INSERT') AS service_table_insert,
  has_table_privilege('service_role', 'public.request_rate_limits', 'UPDATE') AS service_table_update,
  has_function_privilege(
    'service_role',
    'public.consume_shared_rate_limit(text,text,integer,integer)',
    'EXECUTE'
  ) AS service_function_execute;

NOTIFY pgrst, 'reload schema';
```

Expected result: every column is `true` when the objects exist. If an object is absent, a privilege check may return `NULL` rather than `true`.

Reply with the six result values exactly as shown, or paste the error message. Do not include credentials or connection strings.
