-- Catalog fingerprint for the release live-shaped run (GO.md step 8).
-- One line per object: kind|name|md5. Schemas public and storage.
-- Used before the release and after the full reverse rollback chain.
-- ACL entries are sorted: a revoke + re-grant may reorder them.
select line from (
  select 'function|' || p.oid::regprocedure::text || '|' || md5(pg_get_functiondef(p.oid)) as line
  from pg_proc p
  where p.pronamespace in ('public'::regnamespace, 'storage'::regnamespace) and p.prokind in ('f', 'p')
  union all
  select 'function_acl|' || p.oid::regprocedure::text || '|' || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x), 'default')
  from pg_proc p
  where p.pronamespace in ('public'::regnamespace, 'storage'::regnamespace) and p.prokind in ('f', 'p')
  union all
  select 'relation|' || c.oid::regclass::text || '|' || c.relkind::text || ' rls=' || c.relrowsecurity || ' acl=' || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(c.relacl) x), 'default')
  from pg_class c
  where c.relnamespace in ('public'::regnamespace, 'storage'::regnamespace) and c.relkind in ('r', 'v', 'm', 'p')
  union all
  select 'column|' || c.oid::regclass::text || '.' || a.attname || '|' || format_type(a.atttypid, a.atttypmod)
    || ' notnull=' || a.attnotnull || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-')
    || ' acl=' || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(a.attacl) x), '-')
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where c.relnamespace in ('public'::regnamespace, 'storage'::regnamespace) and c.relkind in ('r', 'v', 'm', 'p')
    and a.attnum > 0 and not a.attisdropped
  union all
  select 'policy|' || schemaname || '.' || tablename || '.' || policyname || '|'
    || md5(cmd || ' ' || permissive || ' ' || roles::text || ' ' || coalesce(qual, '-') || ' ' || coalesce(with_check, '-'))
  from pg_policies
  where schemaname in ('public', 'storage')
  union all
  select 'trigger|' || t.tgrelid::regclass::text || '.' || t.tgname || '|' || md5(pg_get_triggerdef(t.oid)) || ' enabled=' || t.tgenabled::text
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  where not t.tgisinternal and c.relnamespace in ('public'::regnamespace, 'storage'::regnamespace)
  union all
  select 'index|' || schemaname || '.' || indexname || '|' || md5(indexdef)
  from pg_indexes
  where schemaname in ('public', 'storage')
  union all
  select 'constraint|' || c.conrelid::regclass::text || '.' || c.conname || '|' || md5(pg_get_constraintdef(c.oid))
  from pg_constraint c
  where c.connamespace in ('public'::regnamespace, 'storage'::regnamespace)
  union all
  select 'type|' || t.typname || '|' || coalesce((select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid), t.typtype::text)
  from pg_type t
  where t.typnamespace = 'public'::regnamespace and t.typtype in ('e', 'd')
  union all
  select 'bucket|' || id || '|' || public::text from storage.buckets
) f
order by line;
