-- Media Lists Phase 2: an Owned value on everything, book locations, and a limit on searches.
--
-- See docs/media-lists-spec.md. Safe to run more than once.

begin;

-- ---------------------------------------------------------------------------
-- Owned: in the collection, rather than something to get or to use a service for
-- ---------------------------------------------------------------------------

-- A comic at the location "Local" is one the user has. Only the first run fills this in, so a
-- repeat can't undo changes made since.
do $$
begin
    if not exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'book' and column_name = 'owned'
    ) then
        alter table public.book add column owned boolean not null default false;
        update public.book b
        set owned = true
        from public.location l
        where l.media_type = 'comic'
          and l.location_name = 'Local'
          and l.location_id in (b.location1_id, b.location2_id, b.location3_id);
    end if;
end;
$$;

alter table public.media_item add column if not exists owned boolean not null default false;

create or replace function public.set_book_owned(p_secret text, p_book_id integer, p_owned boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    perform _check_secret(p_secret);

    update book set owned = p_owned where book_id = p_book_id;
    if not found then
        raise exception 'comic % not found', p_book_id;
    end if;
end;
$$;

create or replace function public.set_item_owned(p_secret text, p_item_id bigint, p_owned boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    perform _check_secret(p_secret);

    update media_item set owned = p_owned where item_id = p_item_id;
    if not found then
        raise exception 'item % not found', p_item_id;
    end if;
end;
$$;

-- As in 0002, plus: choosing "Local" marks the comic as owned. Choosing another place leaves
-- Owned as it is.
create or replace function public.set_book_location(
    p_secret text,
    p_book_id integer,
    p_slot integer,
    p_location_id integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    perform _check_secret(p_secret);

    if p_slot not in (1, 2, 3) then
        raise exception 'slot must be 1, 2, or 3';
    end if;

    update book
    set location1_id = case when p_slot = 1 then p_location_id else location1_id end,
        location2_id = case when p_slot = 2 then p_location_id else location2_id end,
        location3_id = case when p_slot = 3 then p_location_id else location3_id end,
        owned = owned or exists (
            select 1 from location
            where location_id = p_location_id and media_type = 'comic' and location_name = 'Local'
        )
    where book_id = p_book_id;
end;
$$;

-- As in 0016, plus Owned.
create or replace function public.revert_list_entries_v2(
    p_secret text,
    p_list_id integer,
    p_snapshot jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_item jsonb;
begin
    perform _check_secret(p_secret);

    perform 1
    from reading_list
    where list_id = p_list_id
    for update;
    if not found then
        raise exception 'list % not found', p_list_id;
    end if;

    if p_snapshot ? 'list_name' then
        update reading_list
        set list_name = p_snapshot->>'list_name'
        where list_id = p_list_id;
    end if;

    -- New mixed snapshots include dividers and restore exact membership.
    -- Legacy book-only snapshots retain add-only semantics and never remove
    -- canonical dividers or concurrently-added books.
    if p_snapshot ? 'dividers' then
        delete from list_entry
        where list_id = p_list_id
          and entry_type = 'book'
          and book_id not in (
              select (item->>'book_id')::integer
              from jsonb_array_elements(coalesce(p_snapshot->'books', '[]'::jsonb)) as item
          );

        delete from list_entry
        where list_id = p_list_id
          and entry_type = 'divider'
          and entry_id not in (
              select (item->>'entry_id')::bigint
              from jsonb_array_elements(p_snapshot->'dividers') as item
          );
    end if;

    -- Snapshots from before items existed have no 'items' key and leave them alone.
    if p_snapshot ? 'items' then
        delete from list_entry
        where list_id = p_list_id
          and entry_type = 'item'
          and item_id not in (
              select (item->>'item_id')::bigint
              from jsonb_array_elements(p_snapshot->'items') as item
          );
    end if;

    for v_item in
        select *
        from jsonb_array_elements(coalesce(p_snapshot->'books', '[]'::jsonb))
    loop
        update book
        set completed      = (v_item->>'completed')::boolean,
            completed_date = case when (v_item->>'completed')::boolean
                                   then (v_item->>'completed_date')::timestamptz
                                   else null end,
            location1_id   = (v_item->>'location1_id')::integer,
            location2_id   = (v_item->>'location2_id')::integer,
            location3_id   = (v_item->>'location3_id')::integer,
            -- Snapshots from before 0017 don't say.
            owned          = coalesce((v_item->>'owned')::boolean, owned)
        where book_id = (v_item->>'book_id')::integer;

        update list_entry
        set read_order = (v_item->>'read_order')::integer
        where list_id = p_list_id
          and entry_type = 'book'
          and book_id = (v_item->>'book_id')::integer;

        if not found then
            if v_item ? 'entry_id' then
                if exists (
                    select 1
                    from list_entry
                    where entry_id = (v_item->>'entry_id')::bigint
                ) then
                    raise exception 'entry ID % is already in use', v_item->>'entry_id';
                end if;

                insert into list_entry (
                    entry_id,
                    list_id,
                    entry_type,
                    book_id,
                    divider_name,
                    read_order
                )
                values (
                    (v_item->>'entry_id')::bigint,
                    p_list_id,
                    'book',
                    (v_item->>'book_id')::integer,
                    null,
                    (v_item->>'read_order')::integer
                );
            else
                insert into list_entry (
                    list_id,
                    entry_type,
                    book_id,
                    divider_name,
                    read_order
                )
                values (
                    p_list_id,
                    'book',
                    (v_item->>'book_id')::integer,
                    null,
                    (v_item->>'read_order')::integer
                );
            end if;
        end if;
    end loop;

    for v_item in
        select *
        from jsonb_array_elements(coalesce(p_snapshot->'items', '[]'::jsonb))
    loop
        update media_item
        set status           = v_item->>'status',
            completed_date   = case when v_item->>'status' = 'completed'
                                    then (v_item->>'completed_date')::timestamptz
                                    else null end,
            progress_percent = (v_item->>'progress_percent')::smallint,
            progress_note    = v_item->>'progress_note',
            location1_id     = (v_item->>'location1_id')::integer,
            location2_id     = (v_item->>'location2_id')::integer,
            owned            = coalesce((v_item->>'owned')::boolean, owned)
        where item_id = (v_item->>'item_id')::bigint;

        update list_entry
        set read_order = (v_item->>'read_order')::integer
        where list_id = p_list_id
          and entry_type = 'item'
          and item_id = (v_item->>'item_id')::bigint;

        if not found then
            if exists (
                select 1
                from list_entry
                where entry_id = (v_item->>'entry_id')::bigint
            ) then
                raise exception 'entry ID % is already in use', v_item->>'entry_id';
            end if;

            insert into list_entry (entry_id, list_id, entry_type, item_id, read_order)
            values (
                (v_item->>'entry_id')::bigint,
                p_list_id,
                'item',
                (v_item->>'item_id')::bigint,
                (v_item->>'read_order')::integer
            );
        end if;
    end loop;

    for v_item in
        select *
        from jsonb_array_elements(coalesce(p_snapshot->'dividers', '[]'::jsonb))
    loop
        if exists (
            select 1
            from list_entry
            where entry_id = (v_item->>'entry_id')::bigint
              and list_id <> p_list_id
        ) then
            raise exception 'divider entry % belongs to another list', v_item->>'entry_id';
        end if;

        insert into list_entry (
            entry_id,
            list_id,
            entry_type,
            book_id,
            divider_name,
            read_order
        )
        values (
            (v_item->>'entry_id')::bigint,
            p_list_id,
            'divider',
            null,
            btrim(v_item->>'divider_name'),
            (v_item->>'read_order')::integer
        )
        on conflict (entry_id)
        do update set
            divider_name = excluded.divider_name,
            read_order = excluded.read_order;
    end loop;

    -- Nothing restored may break a type limit set since the snapshot was taken.
    perform _check_list_contents(p_list_id);

    delete from reading_order where list_id = p_list_id;
    insert into reading_order (list_id, book_id, read_order)
    select list_id, book_id, read_order
    from list_entry
    where list_id = p_list_id
      and entry_type = 'book';
end;
$$;

-- ---------------------------------------------------------------------------
-- Books
-- ---------------------------------------------------------------------------

insert into public.location (media_type, location_name)
select 'book', name
from unnest(array['Hardback', 'Paperback', 'Kindle', 'Kobo', 'Audible', 'Libby']) with ordinality as l(name, position)
order by position
on conflict (media_type, location_name) do nothing;

-- ---------------------------------------------------------------------------
-- Search limit. The app's secret is visible in the browser, so the media-search function can't
-- rely on it alone to stop someone using up a provider's allowance.
-- ---------------------------------------------------------------------------

create table if not exists public.media_search_usage (
    provider      text primary key,
    minute        timestamptz not null,
    request_count integer not null
);

alter table public.media_search_usage enable row level security;
revoke all on table public.media_search_usage from anon, authenticated;
grant all on table public.media_search_usage to service_role;

-- Count one search. False when this minute's allowance is used up.
create or replace function public.take_media_search(p_provider text, p_per_minute integer)
returns boolean
language sql
security definer
set search_path = public
as $$
    insert into media_search_usage as u (provider, minute, request_count)
    values (p_provider, date_trunc('minute', now()), 1)
    on conflict (provider) do update
    set request_count = case when u.minute = excluded.minute then u.request_count + 1 else 1 end,
        minute = excluded.minute
    returning request_count <= p_per_minute;
$$;

revoke all on function public.take_media_search(text, integer) from public, anon, authenticated;
grant execute on function public.take_media_search(text, integer) to service_role;

revoke all on function
    public.set_book_owned(text, integer, boolean),
    public.set_item_owned(text, bigint, boolean)
from public;
grant execute on function
    public.set_book_owned(text, integer, boolean),
    public.set_item_owned(text, bigint, boolean)
to anon, authenticated;

notify pgrst, 'reload schema';

commit;
