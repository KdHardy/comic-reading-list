# Media Lists: spec

Extends Comic Reading List from comics to **books, movies, music and games**, with lists that hold
one type or a mix.

- **Status:** draft v0.1 (2026-12-30). Nothing here is built yet.
- **Progress and decision log:** [media-lists-progress.md](./media-lists-progress.md)
- **Current app:** [comiclist-page.md](./comiclist-page.md), [pull-list-page.md](./pull-list-page.md)

Items marked **(proposed)** are recommendations that haven't been confirmed. Open questions are in
[section 10](#10-open-questions).

## 1. Goals

1. Track five media types: comics, books (novels and nonfiction), movies, music (albums or songs),
   and computer/video games.
2. Give each type its own catalog, with fields that suit it, as comics have today.
3. Support **single-type lists** and **mixed lists**, and make it easy to move between them.
4. Reuse the existing list features: ordering, dividers, notes, hide-completed, revert, offline cache.
5. Keep every existing comic list, the Pull List, Stuart and the browser extension working throughout.

**Not in scope for now:** multiple users or sharing, recommendations, playing or streaming media,
TV shows and podcasts (see Q3), and replacing the shared write secret (CL-1).

## 2. Example lists the design must support

| List | Type | What it needs |
| --- | --- | --- |
| Books I'd like to read from 2026 | Books | Where I'll read or listen to each: Kindle, Audible, hardback, paperback |
| Top games of all time | Games | Ranked order; whether I've finished each game, or how far I've gotten |
| Best of 2026 | Mixed | Comics, books, movies, music and games together, in one order |

Existing comic lists become single-type comic lists and otherwise look and behave as they do now.

## 3. Terms

The database already uses `book` to mean a **comic issue**. Renaming it would break the extension,
Stuart and the Pull List, so it stays, and new code avoids the ambiguity:

| Say | Means | In the database |
| --- | --- | --- |
| Comic | A comic issue | `book` (existing) |
| Book | A novel or nonfiction book | `media_item` + `prose_book` |
| Item | Anything that can be on a list, comics included | either of the above |
| Entry | One row of a list: an item or a divider | `list_entry` |

## 4. Data model (proposed)

"Its own database" is implemented as its own **tables** in the existing Supabase project, not a
separate Supabase project. Mixed lists need to join across types, and the database can only enforce
those links within one project.

```mermaid
erDiagram
    reading_list ||--o{ list_entry : contains
    book |o--o{ list_entry : "comic"
    media_item |o--o{ list_entry : "book, movie, music, game"
    media_item ||--o| prose_book : details
    media_item ||--o| movie : details
    media_item ||--o| music : details
    media_item ||--o| game : details
    book ||--o{ note : has
    media_item ||--o{ note : has
    location ||--o{ media_item : "where"
```

### 4.1 `media_item`: what the four new types share

| Column | Notes |
| --- | --- |
| `item_id` | Primary key |
| `media_type` | `book`, `movie`, `music`, `game` |
| `title` | Required |
| `release_date`, `release_year` | Year alone is common; the date is filled when known |
| `cover_url` | Link to the provider's image (see 4.6) |
| `status` | `not_started`, `in_progress`, `completed`, `abandoned` |
| `progress_percent`, `progress_note` | Both optional, e.g. 40 and "Act 2" |
| `completed_date` | Set and cleared with `completed` status, as for comics |
| `location1_id`, `location2_id` | Where to read, watch, listen or play |
| `source`, `source_id`, `source_url` | Provider match; unique per `(media_type, source, source_id)` when set |
| `created_at` | |

### 4.2 Detail tables: what differs

Each has `item_id` as both primary key and foreign key.

| Table | Fields |
| --- | --- |
| `prose_book` | authors, publisher, series name and number, page count, ISBN, fiction/nonfiction |
| `movie` | director, runtime |
| `music` | kind (`album` or `song`), artist, album title (for songs), track count or duration |
| `game` | developer, publisher, release platforms, platform I'm playing on |

A check on `media_type` (composite foreign key) stops, say, a movie from getting a `game` row.

### 4.3 Changes to existing tables

| Table | Change |
| --- | --- |
| `reading_list` | Add `list_type`: `comic`, `book`, `movie`, `music`, `game`, `mixed`. **Default `comic`**, which labels existing lists correctly and keeps the current create RPC working |
| `reading_list` | Add `is_ranked` (show position numbers) |
| `list_entry` | Add `item_id` and entry type `item`. An entry has exactly one of: comic, item, divider. An item appears at most once per list |
| `location` | Add `media_type` (default `comic`); names become unique per type, so Hoopla can serve both comics and audiobooks |
| `note` | Add `item_id`; each note belongs to one comic or one item |

Starting locations for the new types (proposed):

| Type | Locations |
| --- | --- |
| Books | Kindle, Audible, Hardback, Paperback, Libby, Hoopla |
| Movies | Netflix, Disney+, Max, Prime Video, Apple TV, Disc, Theater |
| Music | Spotify, Apple Music, Vinyl, CD |
| Games | Steam, PlayStation, Xbox, Switch, PC (other) |

### 4.4 Why comics stay in `book`

| Option | For | Against |
| --- | --- | --- |
| **A. Leave comics alone; new types share `media_item`** (proposed) | No live data moves. Extension, Stuart and Pull List are untouched. | Writes for completed, location and notes have a comic path and an item path |
| B. Move comics into `media_item` too | One path for everything | Rewrites about 1,400 live comics, plus every function, trigger and client that touches them, before anything new ships |
| C. Five unrelated tables | Simple to picture | Repeats status, notes, locations and covers four more times |

With A, the web app hides the split behind one `ListItem` shape (section 5.1). B stays possible later.

### 4.5 Rules

- **Completion belongs to the item, not the list**, as with comics today: finish a game once and it
  shows finished on every list.
- **The database enforces list type.** Adding a movie to a book list is refused. This includes
  `add_book_to_list`, so the extension can't put a comic on a games list.
- **Changing type:** a single-type list can always become mixed. A mixed list can become
  single-type only if every item already matches.
- **Duplicates:** adding an item that matches an existing `source` and `source_id` reuses it. For
  manual entries, the app shows items with a similar title before creating a new one.
- **Writes** go only through secret-checked RPCs, and direct writes stay blocked by RLS.

### 4.6 Covers

Comic covers are stored in the database: 771 of them take 95 MB of the 116 MB total. The new types
store a **link only**, because their providers offer stable image URLs meant for display. New covers
therefore won't show offline.

### 4.7 Write functions

| Function | Status |
| --- | --- |
| `reorder_list_entries_v2`, `delete_list_entry_v2`, divider functions | Work on entry IDs, so expected to be reusable as is. Add tests with item entries |
| `revert_list_entries_v2` | **Must change**: it only knows comics and dividers |
| `add_book_to_list` | Add the list-type check |
| `add_item_to_list`, `update_item`, `set_item_status`, `set_item_location`, `add_item_note` | New |
| `create_list` (with type), `set_list_type` | New; `create_reading_list` stays for the extension |

## 5. Web app

### 5.1 One item shape

`ListItem` is the common shape rows render: type, id, title, subtitle, cover, status, progress,
locations and notes. A small registry holds what differs by type: label, icon, subtitle format,
location choices and wording ("Read", "Watched", "Listened", "Played"). Adding a type later means a
detail table, a registry entry and a search provider.

### 5.2 Reuse

| Existing piece | Plan |
| --- | --- |
| `listOrder.ts`, `DividerRow`, `DividerInsertZone`, `EditableTitle`, `NoteList`, drag and drop | Reuse; widen "is a comic" checks to "is an item" |
| `BookRow` | Split into a shared `ItemRow` shell plus per-type details; comic rows must look unchanged |
| `ReadingListPage` | Reuse as the list page for every type |
| `HideReadToggle`, `ReadingStats` | Same logic, wording by type; date-gap stat for comic lists only |
| `listSnapshot.ts`, `readingListCache.ts` | Add items. Lists cached before the change have no `list_type`; treat them as `comic` |
| `BookThumbnail` | Comics only; other types use a plain linked image |
| Pull List, Stuart | Stay comics-only |

### 5.3 Moving between lists

- List picker grouped by type (Comics, Books, Movies, Music, Games, Mixed), with type icons.
- New list form: name, type, ranked or not.
- Each list gets a URL (`#/list/<id>`), so back, refresh and bookmarks work. `#/` keeps opening the
  last list used.
- On an item: **Also on** links to the other lists holding it, and **Add to another list**.

### 5.4 Adding items

The extension is the only way to add comics today, and it covers comic sites only. The new types need:

1. **Search and add in the web app:** pick a type (preset on single-type lists), search by title,
   choose a result, and it's added with cover and details filled in.
2. **Manual entry**, for anything search doesn't find.
3. **From the catalog:** add something already tracked. On mixed lists this includes comics.
4. **Paste a list** (later): one title per line, matched and reviewed before adding. Useful for
   published "top 100" lists.

### 5.5 Status and progress

- The checkbox stays and means "completed" for every type.
- Items also get a status menu and an optional progress field (percent and/or short note).
- Hide-completed hides `completed` and `abandoned` items (proposed).

## 6. Search providers

A new Supabase Edge Function, `media-search`, sits between the web app and the providers. It keeps
API keys out of the browser and returns one result format. Like Stuart, it has one adapter per
provider and checks the app's write secret.

| Type | Proposed | Key | Fallback |
| --- | --- | --- | --- |
| Books | Open Library | None | Google Books |
| Movies | TMDB | API key | Manual |
| Music | MusicBrainz + Cover Art Archive | None | Manual |
| Games | IGDB | Twitch client ID and secret | RAWG |

Checked on 2026-12-30:

| Provider | Result |
| --- | --- |
| Open Library | **Works.** One search returned author, year, cover, pages and ISBNs, in about 1.4 s. It has 2026 books. ISBNs and publishers cover every edition, so don't treat them as describing one copy |
| MusicBrainz | **Works, with care.** Two early requests got "server busy" (503); spaced-out retries succeeded, so the adapter needs retry with a delay |
| TMDB, IGDB, RAWG | Reachable, but each needs a key. Results not checked yet |
| Google Books | Refused a keyless request (429). Would need a key |
| Cover image hosts | Not checked |

**Songs need special handling.** Searching for "Billie Jean" by Michael Jackson returned 156
recordings: live versions, reissues and undated duplicates. Searching MusicBrainz *singles* instead
gave one clean dated result for "Thriller". Proposed: search albums and singles first, with
recordings as a fallback for songs never released as singles.

Limits and terms:

- Open Library allows 1 request/second, or 3 if the User-Agent includes a contact email.
- MusicBrainz allows 1 request/second per IP address, refuses everything while over it, and asks for
  a contact URL or email in the User-Agent. See Q10.
- Reported by web search, not yet confirmed at the source: TMDB requires attribution, a written
  agreement for commercial use, and JustWatch credit for "where to watch" data. IGDB signs in
  through Twitch and is commonly cited at 4 requests/second; its personal-use terms need checking.

## 7. Browser extension

No change is needed for the first release beyond listing only comic and mixed lists. Later, adapters
for sites such as Goodreads, Letterboxd or Steam could use the same capture flow.

## 8. Phases

Each phase ships on its own and leaves production working.

| Phase | Outcome |
| --- | --- |
| 0. Groundwork | Spec agreed, PR 21 settled, repo and production schema reconciled |
| 1. Foundation | Typed lists and new tables exist; the app looks the same |
| 2. Books | The "Books from 2026" list works end to end, including search |
| 3. Games | The "Top games" list works, with ranking and progress |
| 4. Mixed lists | The "Best of 2026" list works, comics included |
| 5. Movies and music | All five types supported |
| 6. Extras | Paste import, stats across types, extension adapters |

Books come first because they're closest to comics. Games come second because they exercise progress
and ranking. Mixed lists follow once two new types prove the shared design.

## 9. Risks and rollout

| Risk | Handling |
| --- | --- |
| **Repo and production have drifted.** Migrations 0014 and 0015 are live, but their files are only in open [PR 21](https://github.com/KdHardy/comic-reading-list/pull/21) | Settle PR 21 first. New migrations start at **0016** |
| **Constraint names differ.** Production has `list_entry_shape`; the repo's 0010 creates `list_entry_shape_check` | Drop both names in the migration, and test against a copy of production's real schema. Otherwise tests pass and every item insert fails live |
| **The current web build can't display item entries**; it assumes anything that isn't a divider is a comic | Order: migrate, deploy the web app, then add the first item |
| **Old open tabs** | The old revert ignores item entries. Test that it leaves them intact |
| **Write secret is visible in the browser (CL-1)** | Already true today. It would now also allow use of the search keys, so `media-search` needs a rate cap |
| **Lists are publicly readable** through the API key in the site | Already true for comics; now covers all media. See Q8 |

Database changes are additive, so the previous web version can be restored without undoing them, as
long as no item entries exist yet.

## 10. Open questions

Each has a default, so work can start without an answer. Q1 to Q3 are the most useful to settle
first, because they shape the Phase 1 tables.

| # | Question | Default |
| --- | --- | --- |
| Q1 | Is "own database" satisfied by separate tables in one Supabase project? | Yes |
| Q2 | Should re-reads and replays be tracked separately, or is one completion per item enough? | One per item, as for comics |
| Q3 | Should TV shows be a type too? | Not now; the design allows adding one |
| Q4 | "A way to move between them": moving between lists, or moving items from list to list? | Both (5.3) |
| Q5 | Should a "Best of the Year" list have a year, and suggest things finished or released that year? | Plain mixed list first |
| Q6 | Is progress a percent, a short note, or both? Hours played for games? | Percent and note; no hours |
| Q7 | Do you want ratings? | Not in the first release |
| Q8 | Is it fine that anyone with the site's API key can read all lists? | Leave as is |
| Q9 | Does the app need a new name? | Keep the name for now |
| Q10 | What contact should the app send to Open Library and MusicBrainz? | The app's public URL, not an email |
