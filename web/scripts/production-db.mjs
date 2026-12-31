// Builds an in-memory database shaped like production, by running the repo's own migrations over
// the one table production already had before 0010 created it, and reads a schema for comparison.
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migrationsDir = new URL('../../supabase/migrations/', import.meta.url);

export const readMigration = (name) => readFileSync(new URL(name, migrationsDir), 'utf8');

// Supabase grants everything on new objects to the API roles, so migrations must revoke.
const supabaseRoles = `
  create role anon;
  create role authenticated;
  create role service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

// Production had list_entry before migration 0010, so 0010's "create table if not exists" was
// skipped there and these names, not the repo's, are the live ones.
const productionListEntry = `
  create table public.list_entry (
    entry_id bigserial primary key,
    list_id integer not null references public.reading_list (list_id) on delete cascade,
    entry_type text not null check (entry_type in ('book', 'divider')),
    book_id integer references public.book (book_id) on delete cascade,
    divider_name text,
    read_order integer not null,
    unique (list_id, book_id),
    constraint list_entry_shape check (
      (entry_type = 'book' and book_id is not null and divider_name is null)
      or (entry_type = 'divider' and book_id is null and btrim(coalesce(divider_name, '')) <> '')
    )
  );
  create index idx_list_entry_list on public.list_entry (list_id, read_order);
`;

// pg_cron and pg_net aren't available in memory.
const stubScheduler = `
  create schema if not exists extensions;
  create schema cron;
  create table cron.job (jobname text);
  create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
  create function cron.unschedule(text) returns boolean language sql as $$ select true $$;
`;

/** Runs every migration numbered up to and including `last`, e.g. 15. */
export async function createDatabase({ last, productionShape = true }) {
  const db = new PGlite();
  await db.exec(supabaseRoles);
  await db.exec(stubScheduler);
  const names = readdirSync(migrationsDir)
    .filter((name) => /^\d{4}_.*\.sql$/.test(name) && Number(name.slice(0, 4)) <= last)
    .sort();
  for (const name of names) {
    if (productionShape && name.startsWith('0010')) await db.exec(productionListEntry);
    await db.exec(readMigration(name).replace(/^create extension .*$/gm, ''));
  }
  return db;
}

/** The parts of the public schema that production-schema.json records, in the same form. */
export async function readSchema(db) {
  // Function bodies are compared without comments or spacing, which production has fewer of.
  const list = async (sql) => (await db.query(sql)).rows.map((row) => row.x).sort();
  // The order of the grants in a permission list means nothing.
  const listWithGrants = async (sql) =>
    (await list(sql))
      .map((x) => x.replace(/\{([^{}]*)\}$/, (_, grants) => `{${grants.split(',').sort().join(',')}}`))
      .sort();
  const columns = {};
  const columnRows = await db.query(`
    select c.relname as t,
      a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
        || case when a.attnotnull then ' not null' else '' end
        || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') as x
    from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
    order by c.relname`);
  for (const { t, x } of columnRows.rows) (columns[t] ??= []).push(x);
  for (const t of Object.keys(columns)) columns[t].sort();

  return {
    columns,
    constraints: await list(`
      select conrelid::regclass || ' | ' || conname || ' | ' || pg_get_constraintdef(oid) as x
      from pg_constraint where connamespace = 'public'::regnamespace and contype <> 'n'`),
    indexes: await list(`select indexdef as x from pg_indexes where schemaname = 'public'`),
    triggers: await list(`
      select pg_get_triggerdef(oid) as x from pg_trigger
      where not tgisinternal
        and tgrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace)`),
    policies: await list(`
      select tablename || ' | ' || policyname || ' | ' || cmd || ' | ' || roles::text || ' | '
        || coalesce(qual, '') || ' | ' || coalesce(with_check, '') as x
      from pg_policies where schemaname = 'public'`),
    tables: await listWithGrants(`
      select relname || ' ' || relrowsecurity || ' ' || coalesce(relacl::text, '') as x
      from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v')`),
    functions: await listWithGrants(String.raw`
      select oid::regprocedure || ' ' || prosecdef || ' ' || coalesce(proconfig::text, '') || ' '
        || md5(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s+', '', 'g')) || ' ' || coalesce(proacl::text, '') as x
      from pg_proc where pronamespace = 'public'::regnamespace`),
  };
}
