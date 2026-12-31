-- Media Lists foundation: items other than comics, on the same lists as comics.
--
-- Comics stay in `book`. The eight new types share `media_item`; `list_entry` points to either.
-- Every list is 'mixed' unless the user limits it to one type. That limit is checked when
-- something is added (and when a list is limited or reverted), not by the tables.
--
-- See docs/media-lists-spec.md. Safe to run more than once. Existing rows are not changed.

begin;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table public.reading_list
    add column if not exists list_type text not null default 'mixed',
    add column if not exists is_ranked boolean not null default false;

alter table public.reading_list drop constraint if exists reading_list_list_type_check;
alter table public.reading_list add constraint reading_list_list_type_check check (
    list_type in ('mixed', 'comic', 'book', 'movie', 'tv', 'music', 'game', 'podcast', 'youtube', 'web_page')
);

comment on column public.reading_list.list_type is
    'mixed takes anything; any other value limits the list to that type. comic = book table; book = a novel or nonfiction book.';

-- Locations belong to a type, so one name can serve several (Hoopla has comics and audiobooks).
alter table public.location add column if not exists media_type text not null default 'comic';
alter table public.location drop constraint if exists location_media_type_check;
alter table public.location add constraint location_media_type_check check (
    media_type in ('comic', 'book', 'movie', 'tv', 'music', 'game', 'podcast', 'youtube', 'web_page')
);
alter table public.location drop constraint if exists location_location_name_key;
alter table public.location drop constraint if exists location_media_type_location_name_key;
alter table public.location
    add constraint location_media_type_location_name_key unique (media_type, location_name);

create table if not exists public.media_item (
    item_id           bigserial primary key,
    media_type        text not null check (
        media_type in ('book', 'movie', 'tv', 'music', 'game', 'podcast', 'youtube', 'web_page')
    ),
    -- What one item is, for types that need telling apart: an album and its title song can share
    -- a title, artist and year.
    kind              text,
    title             text not null check (btrim(title) <> ''),
    creator           text,
    url               text check (url ~* '^https?://'),
    release_date      date,
    release_year      integer,
    cover_url         text check (cover_url ~* '^https://'),
    status            text not null default 'not_started' check (
        status in ('not_started', 'in_progress', 'completed', 'abandoned')
    ),
    progress_percent  smallint check (progress_percent between 0 and 100),
    progress_note     text,
    completed_date    timestamptz,
    location1_id      integer references public.location (location_id),
    location2_id      integer references public.location (location_id),
    created_at        timestamptz not null default now(),
    -- Lets detail tables and identifiers carry a media_type that has to match.
    unique (item_id, media_type),
    constraint media_item_kind_check check (
        case media_type
            when 'tv' then coalesce(kind in ('show', 'season'), false)
            when 'music' then coalesce(kind in ('album', 'song'), false)
            when 'podcast' then coalesce(kind in ('show', 'episode'), false)
            else kind is null
        end
    ),
    constraint media_item_link_check check (media_type not in ('youtube', 'web_page') or url is not null),
    constraint media_item_completed_date_check check (completed_date is null or status = 'completed')
);

create table if not exists public.item_identifier (
    item_id     bigint not null,
    media_type  text not null,
    source      text not null check (btrim(source) <> ''),
    source_id   text not null check (btrim(source_id) <> ''),
    primary key (media_type, source, source_id),
    foreign key (item_id, media_type)
        references public.media_item (item_id, media_type) on delete cascade
);

create index if not exists idx_item_identifier_item on public.item_identifier (item_id);

-- Production and the repo named the entry checks differently, so drop every known name.
alter table public.list_entry
    add column if not exists item_id bigint references public.media_item (item_id) on delete cascade;
alter table public.list_entry drop constraint if exists list_entry_shape;
alter table public.list_entry drop constraint if exists list_entry_shape_check;
alter table public.list_entry drop constraint if exists list_entry_entry_type_check;
alter table public.list_entry add constraint list_entry_shape_check check (
    case entry_type
        when 'book' then book_id is not null and item_id is null and divider_name is null
        when 'item' then item_id is not null and book_id is null and divider_name is null
        when 'divider' then
            book_id is null and item_id is null and btrim(coalesce(divider_name, '')) <> ''
        else false
    end
);
alter table public.list_entry drop constraint if exists list_entry_list_id_item_id_key;
alter table public.list_entry
    add constraint list_entry_list_id_item_id_key unique (list_id, item_id);

alter table public.note alter column book_id drop not null;
alter table public.note
    add column if not exists item_id bigint references public.media_item (item_id) on delete cascade;
alter table public.note drop constraint if exists note_owner_check;
alter table public.note add constraint note_owner_check check (num_nonnulls(book_id, item_id) = 1);
create index if not exists idx_note_item on public.note (item_id, created_at);

-- ---------------------------------------------------------------------------
-- Access: public read of items, no direct writes. Identifiers are internal.
-- ---------------------------------------------------------------------------

alter table public.media_item enable row level security;
alter table public.item_identifier enable row level security;

revoke all on table public.media_item, public.item_identifier from anon, authenticated;
revoke all on sequence public.media_item_item_id_seq from anon, authenticated;
grant select on table public.media_item to anon, authenticated;
grant all on table public.media_item, public.item_identifier to service_role;
grant usage, select on sequence public.media_item_item_id_seq to service_role;

drop policy if exists "public read access" on public.media_item;
create policy "public read access" on public.media_item
    for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

-- Refuse an addition that the list's type limit doesn't allow.
create or replace function public._check_list_accepts(p_list_id integer, p_type text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_list reading_list%rowtype;
begin
    select * into v_list from reading_list where list_id = p_list_id;
    if v_list.list_type not in ('mixed', p_type) then
        raise exception 'list "%" is limited to type "%", so it can''t take type "%"',
            v_list.list_name, v_list.list_type, p_type;
    end if;
end;
$$;

-- Refuse a list whose contents don't fit its type limit.
create or replace function public._check_list_contents(p_list_id integer)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_list reading_list%rowtype;
    v_count integer;
begin
    select * into v_list from reading_list where list_id = p_list_id;
    if v_list.list_type = 'mixed' then
        return;
    end if;

    select count(*) into v_count
    from list_entry e
    left join media_item m on m.item_id = e.item_id
    where e.list_id = p_list_id
      and e.entry_type <> 'divider'
      and coalesce(m.media_type, 'comic') <> v_list.list_type;
    if v_count > 0 then
        raise exception 'list "%" can''t be limited to type "%": % of its items are another type',
            v_list.list_name, v_list.list_type, v_count;
    end if;
end;
$$;

-- Titles and names, ignoring case, punctuation and spacing.
create or replace function public._match_text(p_text text)
returns text
language sql
immutable
set search_path = public
as $$
    select coalesce(
        nullif(btrim(regexp_replace(
            regexp_replace(lower(p_text), '[''‘’]', '', 'g'),
            '[[:punct:][:space:]“”–—…]+', ' ', 'g'
        )), ''),
        -- A title that is all punctuation still has to match only itself.
        lower(btrim(p_text))
    );
$$;

-- A web link without tracking parameters or a page anchor. Null if it isn't a usable link.
create or replace function public._clean_url(p_url text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
    v_parts text[];
    v_scheme text;
    v_host text;
    v_query text;
    v_fragment text;
begin
    v_parts := regexp_match(
        btrim(p_url), '^(https?)://([^/?#\s]+)([^?#\s]*)(?:\?([^#\s]*))?(#\S*)?$', 'i'
    );
    -- '@' means a user name or password in the link.
    if v_parts is null or v_parts[2] like '%@%' then
        return null;
    end if;

    v_scheme := lower(v_parts[1]);
    v_host := lower(v_parts[2]);
    v_host := regexp_replace(v_host, case v_scheme when 'https' then ':443$' else ':80$' end, '');

    select string_agg(param, '&' order by position) into v_query
    from unnest(string_to_array(v_parts[4], '&')) with ordinality as q(param, position)
    where param <> ''
      and split_part(param, '=', 1) !~*
          '^(utm_.*|fbclid|gclid|gbraid|wbraid|dclid|msclkid|twclid|yclid|igshid|igsh|mc_cid|mc_eid|_ga|_gl)$';

    -- Some sites route with the fragment (#/page or #!page); otherwise it only marks a spot.
    v_fragment := case when v_parts[5] ~ '^#[/!]' then v_parts[5] else '' end;

    return v_scheme || '://' || v_host
        || case when v_parts[3] = '' then '/' else v_parts[3] end
        || coalesce('?' || v_query, '')
        || v_fragment;
end;
$$;

create or replace function public._youtube_video_id(p_url text)
returns text
language sql
immutable
set search_path = public
as $$
    select coalesce(
        (regexp_match(p_url, '^https?://(?:www\.|m\.|music\.)?youtube\.com/watch\?(?:[^#]*&)?v=([A-Za-z0-9_-]{11})(?:[&#]|$)', 'i'))[1],
        (regexp_match(p_url, '^https?://(?:www\.|m\.)?youtube(?:-nocookie)?\.com/(?:shorts|embed|live|v)/([A-Za-z0-9_-]{11})(?:[/?#]|$)', 'i'))[1],
        (regexp_match(p_url, '^https?://youtu\.be/([A-Za-z0-9_-]{11})(?:[/?#]|$)', 'i'))[1]
    );
$$;

-- The identifier a link gives its item, for the types where the link is the item.
create or replace function public._link_identifier(p_media_type text, p_url text)
returns table (source text, source_id text)
language sql
immutable
set search_path = public
as $$
    select 'youtube', _youtube_video_id(p_url)
    where p_media_type = 'youtube'
    union all
    -- http or https, with or without a final slash, is the same page.
    select 'url', regexp_replace(regexp_replace(p_url, '^https?://', ''), '/(?=$|[?#])', '')
    where p_media_type = 'web_page';
$$;

-- Check and tidy an item's own fields. Status, progress and locations have their own functions.
create or replace function public._tidy_media_item(p_item jsonb)
returns public.media_item
language plpgsql
stable
set search_path = public
as $$
declare
    v_item media_item;
begin
    v_item.media_type := p_item->>'media_type';
    if v_item.media_type is null or v_item.media_type not in
        ('book', 'movie', 'tv', 'music', 'game', 'podcast', 'youtube', 'web_page') then
        raise exception 'unknown item type "%"', coalesce(v_item.media_type, '');
    end if;

    v_item.title := btrim(coalesce(p_item->>'title', ''));
    if v_item.title = '' then
        raise exception 'title cannot be blank';
    end if;

    v_item.kind := nullif(btrim(p_item->>'kind'), '');
    v_item.creator := nullif(btrim(p_item->>'creator'), '');

    if btrim(coalesce(p_item->>'url', '')) <> '' then
        v_item.url := _clean_url(p_item->>'url');
        if v_item.url is null then
            raise exception 'not a usable web link: %', p_item->>'url';
        end if;
    end if;
    if v_item.media_type = 'youtube' then
        if _youtube_video_id(v_item.url) is null then
            raise exception 'not a YouTube video link: %', coalesce(p_item->>'url', '');
        end if;
        v_item.url := 'https://www.youtube.com/watch?v=' || _youtube_video_id(v_item.url);
    elsif v_item.media_type = 'web_page' and v_item.url is null then
        raise exception 'a web page needs a link';
    end if;

    -- A cover is optional, so one the app can't show is dropped rather than refused.
    v_item.cover_url := case when btrim(p_item->>'cover_url') ~* '^https://[^\s]+$'
                             then btrim(p_item->>'cover_url') end;

    v_item.release_date := nullif(p_item->>'release_date', '')::date;
    v_item.release_year := coalesce(
        extract(year from v_item.release_date)::integer,
        nullif(p_item->>'release_year', '')::integer
    );
    return v_item;
end;
$$;

-- ---------------------------------------------------------------------------
-- Lists
-- ---------------------------------------------------------------------------

-- Create a list. Without a type it is mixed and takes anything.
create or replace function public.create_list(
    p_secret text,
    p_list_name text,
    p_list_type text default null,
    p_is_ranked boolean default false
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    v_list_id integer;
begin
    perform _check_secret(p_secret);

    if btrim(coalesce(p_list_name, '')) = '' then
        raise exception 'list name cannot be blank';
    end if;

    insert into reading_list (list_name, list_type, is_ranked)
    values (
        btrim(p_list_name),
        coalesce(nullif(btrim(p_list_type), ''), 'mixed'),
        coalesce(p_is_ranked, false)
    )
    returning list_id into v_list_id;

    return v_list_id;
end;
$$;

-- Limit a list to one type, or make it mixed again. Refused if something on it doesn't fit.
create or replace function public.set_list_type(p_secret text, p_list_id integer, p_list_type text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    perform _check_secret(p_secret);

    update reading_list
    set list_type = coalesce(nullif(btrim(p_list_type), ''), 'mixed')
    where list_id = p_list_id;
    if not found then
        raise exception 'list % not found', p_list_id;
    end if;

    perform _check_list_contents(p_list_id);
end;
$$;

-- As in 0010, plus the type check. The extension adds comics through this.
create or replace function public.add_book_to_list(
    p_secret        text,
    p_list_id       integer,
    p_series        text,
    p_publisher     text default null,
    p_volume        text default null,
    p_number        text default null,
    p_event         text default null,
    p_publish_date  date default null,
    p_thumbnail     text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    v_book_id integer;
    v_read_order integer;
begin
    perform _check_secret(p_secret);

    perform 1
    from reading_list
    where list_id = p_list_id
    for update;
    if not found then
        raise exception 'list % not found', p_list_id;
    end if;
    perform _check_list_accepts(p_list_id, 'comic');

    select book_id into v_book_id
    from book
    where series = p_series
      and coalesce(volume, '') = coalesce(p_volume, '')
      and coalesce(number, '') = coalesce(p_number, '')
      and coalesce(publisher, '') = coalesce(p_publisher, '');

    if v_book_id is null then
        insert into book (series, volume, number, publisher, event, publish_date, thumbnail)
        values (
            p_series,
            p_volume,
            p_number,
            p_publisher,
            p_event,
            p_publish_date,
            p_thumbnail
        )
        returning book_id into v_book_id;
    elsif p_thumbnail is not null then
        update book set thumbnail = p_thumbnail where book_id = v_book_id;
    end if;

    select read_order into v_read_order
    from list_entry
    where list_id = p_list_id
      and entry_type = 'book'
      and book_id = v_book_id;

    if v_read_order is null then
        select coalesce(max(read_order), 0) + 10
        into v_read_order
        from list_entry
        where list_id = p_list_id;

        insert into list_entry (
            list_id,
            entry_type,
            book_id,
            divider_name,
            read_order
        )
        values (p_list_id, 'book', v_book_id, null, v_read_order);
    end if;

    insert into reading_order (list_id, book_id, read_order)
    values (p_list_id, v_book_id, v_read_order)
    on conflict (list_id, book_id)
    do update set read_order = excluded.read_order;

    return v_book_id;
end;
$$;


-- As in 0010, plus items and the type check. `revert_list` calls this too.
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
            location3_id   = (v_item->>'location3_id')::integer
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
            location2_id     = (v_item->>'location2_id')::integer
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
-- Items
-- ---------------------------------------------------------------------------

-- Find or create an item and put it at the end of a list.
--
-- p_item: media_type, title, and optionally kind, creator, url, release_date, release_year,
-- cover_url, and identifiers: [{"source": "...", "source_id": "..."}].
--
-- An existing item is reused when it shares an identifier, or else when type, kind, title and
-- creator agree and the year doesn't disagree. It keeps its own details, and only gaps are filled.
-- Anything less certain becomes a new item.
--
-- Returns {item_id, entry_id, created, already_on_list}.
create or replace function public.add_item_to_list(
    p_secret text,
    p_list_id integer,
    p_item jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_new media_item;
    v_identifiers jsonb;
    v_item_id bigint;
    v_same_year_id bigint;
    v_candidates bigint[];
    v_entry_id bigint;
    v_created boolean := false;
    v_already boolean := true;
begin
    perform _check_secret(p_secret);

    perform 1
    from reading_list
    where list_id = p_list_id
    for update;
    if not found then
        raise exception 'list % not found', p_list_id;
    end if;

    v_new := _tidy_media_item(p_item);
    perform _check_list_accepts(p_list_id, v_new.media_type);

    select coalesce(jsonb_agg(jsonb_build_object('source', source, 'source_id', source_id)), '[]'::jsonb)
    into v_identifiers
    from (
        select lower(btrim(source)) as source, btrim(source_id) as source_id
        from jsonb_to_recordset(coalesce(nullif(p_item->'identifiers', 'null'::jsonb), '[]'::jsonb))
            as given(source text, source_id text)
        where btrim(coalesce(source, '')) <> '' and btrim(coalesce(source_id, '')) <> ''
        union
        select source, source_id from _link_identifier(v_new.media_type, v_new.url)
    ) as known;

    -- Two additions at once must not both miss each other's new item.
    perform pg_advisory_xact_lock(hashtext('media_item.add'));

    select i.item_id into v_item_id
    from item_identifier i
    join jsonb_to_recordset(v_identifiers) as x(source text, source_id text)
        on x.source = i.source and x.source_id = i.source_id
    where i.media_type = v_new.media_type
    order by i.item_id
    limit 1;

    -- Pages and videos are only ever the same if their links are.
    if v_item_id is null
       and v_new.creator is not null
       and v_new.media_type not in ('youtube', 'web_page') then
        select
            array_agg(m.item_id order by m.item_id),
            min(m.item_id) filter (where m.release_year = v_new.release_year)
        into v_candidates, v_same_year_id
        from media_item m
        where m.media_type = v_new.media_type
          and m.kind is not distinct from v_new.kind
          and _match_text(m.title) = _match_text(v_new.title)
          and _match_text(m.creator) = _match_text(v_new.creator)
          -- One book item covers every edition, and editions differ in both of these.
          and (
              v_new.media_type = 'book'
              or (
                  coalesce(m.release_year = v_new.release_year, true)
                  -- A source that lists them separately knows them as different items.
                  and not exists (
                      select 1
                      from item_identifier i
                      join jsonb_to_recordset(v_identifiers) as x(source text, source_id text)
                          on x.source = i.source
                      where i.item_id = m.item_id
                  )
              )
          );
        v_item_id := coalesce(
            v_same_year_id,
            case when cardinality(v_candidates) = 1 then v_candidates[1] end
        );
    end if;

    if v_item_id is null then
        insert into media_item (
            media_type, kind, title, creator, url, release_date, release_year, cover_url
        )
        values (
            v_new.media_type, v_new.kind, v_new.title, v_new.creator, v_new.url,
            v_new.release_date, v_new.release_year, v_new.cover_url
        )
        returning item_id into v_item_id;
        v_created := true;
    else
        update media_item
        set creator = coalesce(creator, v_new.creator),
            url = coalesce(url, v_new.url),
            cover_url = coalesce(cover_url, v_new.cover_url),
            release_date = case
                when release_date is null and coalesce(release_year = v_new.release_year, true)
                then v_new.release_date else release_date end,
            release_year = coalesce(release_year, v_new.release_year)
        where item_id = v_item_id;
    end if;

    insert into item_identifier (item_id, media_type, source, source_id)
    select v_item_id, v_new.media_type, x.source, x.source_id
    from jsonb_to_recordset(v_identifiers) as x(source text, source_id text)
    on conflict do nothing;

    select entry_id into v_entry_id
    from list_entry
    where list_id = p_list_id
      and item_id = v_item_id;
    if not found then
        insert into list_entry (list_id, entry_type, item_id, read_order)
        select p_list_id, 'item', v_item_id, coalesce(max(read_order), 0) + 10
        from list_entry
        where list_id = p_list_id
        returning entry_id into v_entry_id;
        v_already := false;
    end if;

    return jsonb_build_object(
        'item_id', v_item_id,
        'entry_id', v_entry_id,
        'created', v_created,
        'already_on_list', v_already
    );
end;
$$;

-- Change an item's details. Only the keys in p_changes change; null or blank clears one.
create or replace function public.update_item(p_secret text, p_item_id bigint, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_old media_item;
    v_new media_item;
    v_merged jsonb;
begin
    perform _check_secret(p_secret);

    select * into v_old from media_item where item_id = p_item_id for update;
    if not found then
        raise exception 'item % not found', p_item_id;
    end if;
    if p_changes ? 'media_type' and p_changes->>'media_type' is distinct from v_old.media_type then
        raise exception 'an item''s type can''t be changed';
    end if;

    v_merged := to_jsonb(v_old) || p_changes;
    -- A new year on its own replaces a date in another year.
    if p_changes ? 'release_year'
       and not p_changes ? 'release_date'
       and nullif(p_changes->>'release_year', '')::integer is distinct from v_old.release_year then
        v_merged := v_merged - 'release_date';
    end if;
    v_new := _tidy_media_item(v_merged);

    update media_item
    set kind = v_new.kind,
        title = v_new.title,
        creator = v_new.creator,
        url = v_new.url,
        release_date = v_new.release_date,
        release_year = v_new.release_year,
        cover_url = v_new.cover_url
    where item_id = p_item_id;

    -- Where the link is the item, its identifier follows the link.
    if v_new.url is distinct from v_old.url
       and v_new.media_type in ('youtube', 'web_page') then
        if exists (
            select 1
            from item_identifier i
            join _link_identifier(v_new.media_type, v_new.url) l
                on l.source = i.source and l.source_id = i.source_id
            where i.media_type = v_new.media_type
              and i.item_id <> p_item_id
        ) then
            raise exception 'another item already has this link';
        end if;
        delete from item_identifier i
        using _link_identifier(v_old.media_type, v_old.url) l
        where i.item_id = p_item_id
          and i.source = l.source
          and i.source_id = l.source_id;
        insert into item_identifier (item_id, media_type, source, source_id)
        select p_item_id, v_new.media_type, l.source, l.source_id
        from _link_identifier(v_new.media_type, v_new.url) l
        on conflict do nothing;
    end if;
end;
$$;

-- Set an item's status. The completed date is stamped once and cleared with the status.
create or replace function public.set_item_status(p_secret text, p_item_id bigint, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    perform _check_secret(p_secret);

    update media_item
    set status = p_status,
        completed_date = case
            when p_status <> 'completed' then null
            when status = 'completed' then completed_date
            else now()
        end
    where item_id = p_item_id;
    if not found then
        raise exception 'item % not found', p_item_id;
    end if;
end;
$$;

-- Set both progress fields. Null clears one.
create or replace function public.set_item_progress(
    p_secret text,
    p_item_id bigint,
    p_percent integer,
    p_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    perform _check_secret(p_secret);

    update media_item
    set progress_percent = p_percent,
        progress_note = nullif(btrim(p_note), '')
    where item_id = p_item_id;
    if not found then
        raise exception 'item % not found', p_item_id;
    end if;
end;
$$;

-- Set one of an item's two locations. The location has to be one for the item's type.
create or replace function public.set_item_location(
    p_secret text,
    p_item_id bigint,
    p_slot integer,
    p_location_id integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_media_type text;
begin
    perform _check_secret(p_secret);

    if p_slot is null or p_slot not in (1, 2) then
        raise exception 'slot must be 1 or 2';
    end if;

    select media_type into v_media_type from media_item where item_id = p_item_id;
    if not found then
        raise exception 'item % not found', p_item_id;
    end if;
    if p_location_id is not null and not exists (
        select 1 from location where location_id = p_location_id and media_type = v_media_type
    ) then
        raise exception 'location % is not one for type "%"', p_location_id, v_media_type;
    end if;

    update media_item
    set location1_id = case when p_slot = 1 then p_location_id else location1_id end,
        location2_id = case when p_slot = 2 then p_location_id else location2_id end
    where item_id = p_item_id;
end;
$$;

-- Add a note to an item. `update_note` and `delete_note` already work for any note.
create or replace function public.add_item_note(p_secret text, p_item_id bigint, p_note_text text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    v_note_id integer;
begin
    perform _check_secret(p_secret);

    if btrim(coalesce(p_note_text, '')) = '' then
        raise exception 'note text cannot be blank';
    end if;

    insert into note (item_id, note_text) values (p_item_id, btrim(p_note_text))
    returning note_id into v_note_id;

    return v_note_id;
end;
$$;

revoke all on function
    public._check_list_accepts(integer, text),
    public._check_list_contents(integer),
    public._match_text(text),
    public._clean_url(text),
    public._youtube_video_id(text),
    public._link_identifier(text, text),
    public._tidy_media_item(jsonb)
from public, anon, authenticated;

revoke all on function
    public.create_list(text, text, text, boolean),
    public.set_list_type(text, integer, text),
    public.add_item_to_list(text, integer, jsonb),
    public.update_item(text, bigint, jsonb),
    public.set_item_status(text, bigint, text),
    public.set_item_progress(text, bigint, integer, text),
    public.set_item_location(text, bigint, integer, integer),
    public.add_item_note(text, bigint, text)
from public;

grant execute on function
    public.create_list(text, text, text, boolean),
    public.set_list_type(text, integer, text),
    public.add_item_to_list(text, integer, jsonb),
    public.update_item(text, bigint, jsonb),
    public.set_item_status(text, bigint, text),
    public.set_item_progress(text, bigint, integer, text),
    public.set_item_location(text, bigint, integer, integer),
    public.add_item_note(text, bigint, text)
to anon, authenticated;

notify pgrst, 'reload schema';

commit;
