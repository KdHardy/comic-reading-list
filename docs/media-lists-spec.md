# Media Lists: spec

Extends Comic Reading List from comics to **books, movies, TV, music, games, podcasts, YouTube videos
and web pages**. Any list can hold a mix; you can limit a list to one type.

- **Status:** draft v0.4 (2026-12-31). Phase 1 is built: the database foundation, and an app that can show any
  type. There is no way to add the new types yet.
- **Progress and decision log:** [media-lists-progress.md](./media-lists-progress.md)
- **Current app:** [comiclist-page.md](./comiclist-page.md), [pull-list-page.md](./pull-list-page.md)

Items marked **(proposed)** are recommendations that haven't been confirmed. Open questions are in
[section 10](#10-open-questions).

## 1. Goals

1. Track nine media types: comics, books (novels and nonfiction), movies, TV shows, music (albums or
   songs), computer/video games, podcasts (shows or episodes), YouTube videos, and web pages.
2. Give each type its own catalog, with fields that suit it, as comics have today.
3. Lists are **mixed** by default and hold any type. A list can be **limited to one type** when it's
   created. Make it easy to move between lists.
4. Reuse the existing list features: ordering, dividers, notes, hide-completed, revert, offline cache.
5. Add items of any type from the browser extension, as well as from the web app.
6. Keep every existing comic list, the Pull List, Stuart and the browser extension working throughout.

**Not in scope for now:** multiple users or sharing, recommendations, playing or streaming media,
saving copies of web pages, tracking re-reads or replays, and replacing the shared write secret (CL-1).

## 2. Example lists the design must support

| List | Limited to | What it needs |
| --- | --- | --- |
| Books I'd like to read from 2026 | Books | Where I'll read or listen to each: Kindle, Audible, hardback, paperback |
| Top games of all time | Games | Ranked order; whether I've finished each game, or how far I've gotten |
| Best of 2026 | Nothing (mixed) | Any of the nine types together, in one order |

Existing lists become mixed lists. They hold only comics today, and look and behave as they do now.

## 3. Terms

The database already uses `book` to mean a **comic issue**. Renaming it would break the extension,
Stuart and the Pull List, so it stays, and new code avoids the ambiguity:

| Say | Means | In the database |
| --- | --- | --- |
| Comic | A comic issue | `book` (existing) |
| Book | A novel or nonfiction book | `media_item` + `prose_book` |
| Item | Anything that can be on a list, comics included | either of the above |
| Entry | One row of a list: an item or a divider | `list_entry` |

## 4. Data model

Each type gets its own **tables** in the existing Supabase project (confirmed). Mixed lists need
to join across types, and the database can only enforce those links within one project.

```mermaid
erDiagram
    reading_list ||--o{ list_entry : contains
    book |o--o{ list_entry : "comic"
    media_item |o--o{ list_entry : "every other type"
    media_item ||--o| detail_table : "one per type"
    media_item ||--o{ item_identifier : "known as"
    book ||--o{ note : has
    media_item ||--o{ note : has
    location ||--o{ media_item : "where"
```

### 4.1 `media_item`: what the eight new types share

| Column | Notes |
| --- | --- |
| `item_id` | Primary key |
| `media_type` | `book`, `movie`, `tv`, `music`, `game`, `podcast`, `youtube`, `web_page` |
| `kind` | What one item is: `album` or `song`, podcast `show` or `episode`, TV `show` or `season`. Required for those three types, empty for the rest |
| `title` | Required |
| `creator` | Author (always shown on book rows), director, artist, developer, podcast host, channel or site. Used for the row subtitle and for spotting duplicates |
| `url` | Page to open the item. Required for web pages and YouTube videos |
| `release_date`, `release_year` | Year alone is common; the date is filled when known |
| `cover_url` | Link to the provider's image (see 4.7) |
| `status` | `not_started` (default), `in_progress`, `completed`, `abandoned` |
| `progress_percent`, `progress_note` | Both optional, e.g. 40 and "Act 2" |
| `completed_date` | Set and cleared with `completed` status, as for comics |
| `location1_id`, `location2_id` | Where to read, watch, listen or play |
| `owned` | Yes or no, default no. Yes: it's in my collection. No: I'm looking to get it, or would use a service to read, watch or listen. Added in Phase 2, to comics too (4.4) |
| `created_at` | |

### 4.2 Detail tables: what differs

Each has `item_id` as both primary key and foreign key. Each table is added in the phase that
introduces its type, so its fields can be settled with real data.

| Type | Table | One item is | Fields |
| --- | --- | --- | --- |
| Books | `prose_book` | A book, any edition | publisher, series name and number, page count, fiction/nonfiction |
| Movies | `movie` | A movie | runtime |
| TV | `tv_show` | A show or one season (proposed, Q11) | season number, season and episode counts, network, still airing |
| Music | `music` | An album or a song | album title (for songs), track count, duration |
| Games | `game` | A game | publisher, release platforms, platform I'm playing on |
| Podcasts | `podcast` | A podcast or one episode | podcast name (for episodes), duration, feed URL |
| YouTube | `youtube_video` | One video | video ID, duration |
| Web pages | `web_page` | One page | site name, description |

A check on `media_type` (composite foreign key) stops, say, a movie from getting a `game` row.

### 4.3 `item_identifier`: recognizing the same item

The same book can arrive from Amazon (ASIN) and from an Open Library search (work ID). To avoid two
copies, an item can hold several identifiers: `item_id`, `media_type`, `source`, `source_id`, unique
per `(media_type, source, source_id)`. Section 4.6 has the matching rules.

### 4.4 Changes to existing tables

| Table | Change |
| --- | --- |
| `reading_list` | Add `list_type`: `mixed`, `comic`, or one of the eight types above. **Default `mixed`**, for existing lists and any created without a choice |
| `reading_list` | Add `is_ranked` (show position numbers) |
| `list_entry` | Add `item_id` and entry type `item`. An entry has exactly one of: comic, item, divider. An item appears at most once per list |
| `location` | Add `media_type` (default `comic`); names become unique per type, so Hoopla can serve both comics and audiobooks |
| `note` | Add `item_id`; each note belongs to one comic or one item |
| `book` (comics) | Add `owned`, the same as on `media_item`. Migration 0017, Phase 2 |

Starting locations for the new types (books confirmed, the rest proposed). Each set is added in the phase that introduces its
type, once the web app filters location menus by type:

| Type | Locations |
| --- | --- |
| Books | Hardback, Paperback, Kindle, Kobo, Audible, Libby |
| Movies | Netflix, Disney+, Max, Prime Video, Apple TV, Disc, Theater |
| Music | Spotify, Apple Music, Vinyl, CD |
| Games | Steam, PlayStation, Xbox, Switch, PC (other) |
| TV | Same as movies, without Theater |
| Podcasts | Apple Podcasts, Spotify, Overcast |
| YouTube, web pages | None; the link is the location |

### 4.5 Why comics stay in `book`

| Option | For | Against |
| --- | --- | --- |
| **A. Leave comics alone; new types share `media_item`** (proposed) | No live data moves. Extension, Stuart and Pull List are untouched. | Writes for completed, location and notes have a comic path and an item path |
| B. Move comics into `media_item` too | One path for everything | Rewrites about 1,400 live comics, plus every function, trigger and client that touches them, before anything new ships |
| C. Nine unrelated tables | Simple to picture | Repeats status, notes, locations and covers eight more times |

With A, the web app hides the split behind one `ListItem` shape (section 5.1). B stays possible later.

### 4.6 Rules

- **Completion belongs to the item, not the list**, as with comics today: finish a game once and it
  shows finished on every list.
- **Owned belongs to the item too**, and is separate from its location: a book can be marked Kindle
  and not owned yet. Every type has it, comics included. Revert restores it.
- **Lists are mixed unless you choose a type.** The type is a choice made in the new-list form, never
  worked out from what's on the list. A mixed list takes anything.
- **A list limited to a type takes only that type.** The add functions check this, `add_book_to_list`
  included, so the web app and the extension follow the same rule. It's one check when adding, not a
  constraint on the tables.
- **Changing it later** (proposed): a limited list can go back to mixed at any time. A mixed list can
  be limited only if everything on it already matches.
- **Duplicates:** when adding, look for (1) a shared identifier, then (2) the same type, title and
  creator, ignoring case and punctuation, with no conflicting year. Items of different kinds never
  match. Nor do two items that one source lists separately. Books ignore the year and that last
  rule, because one book covers every edition. Web pages and videos match by link only. A match is reused, learns any new
  identifiers and has gaps filled in. Anything less certain creates a new item. The web app also shows similar titles
  before adding, and a merge tool can come later.
- **Links** are cleaned before matching: tracking parameters such as `utm_*` are dropped, and
  YouTube URLs are reduced to the video ID.
- **Re-reads and replays aren't tracked** (confirmed): one completion per item.
- **Writes** go only through secret-checked RPCs, and direct writes stay blocked by RLS.

### 4.7 Covers

Comic covers are stored in the database: 771 of them take 95 MB of the 116 MB total. The new types
store a **link only**. New covers therefore won't show offline, and a link can break if the site
moves the image, most likely for web pages. A placeholder with the type's icon covers both cases.

### 4.8 Write functions

| Function | Status |
| --- | --- |
| `reorder_list_entries_v2`, `delete_list_entry_v2`, divider functions | Work on entry IDs, so expected to be reusable as is. Add tests with item entries |
| `revert_list_entries_v2` | **Must change**: it only knows comics and dividers |
| `add_book_to_list` | Add the list-type check |
| `add_item_to_list`, `update_item`, `set_item_status`, `set_item_progress`, `set_item_location`, `add_item_note` | New |
| `create_list` (with optional type), `set_list_type` | New; `create_reading_list` stays for the extension and makes mixed lists |

## 5. Web app

### 5.1 One item shape

`ListItem` is the common shape rows render: type, id, title, subtitle, cover, status, progress,
locations and notes. A small registry holds what differs by type: label, icon
and wording. Location choices come from `location.media_type`. Adding a type
later means a detail table, a registry entry, and a search provider or extension adapter.

### 5.2 Reuse

| Existing piece | Plan |
| --- | --- |
| `listOrder.ts`, `DividerRow`, `DividerInsertZone`, `EditableTitle`, `NoteList`, drag and drop | Reuse; widen "is a comic" checks to "is an item" |
| `BookRow` | Split into a shared `ItemRow` shell plus per-type details; comic rows must look unchanged |
| `ReadingListPage` | Reuse as the list page for every type |
| `HideReadToggle`, `ReadingStats` | Same logic, wording by type, neutral when types are mixed; date-gap stat only when everything on the list is a comic |
| `listSnapshot.ts`, `readingListCache.ts` | Add items. Lists cached before the change have no `list_type`; treat them as `mixed` |
| `BookThumbnail` | Comics only; other types use a plain linked image |
| Pull List, Stuart | Stay comics-only |

### 5.3 Moving between lists

- List picker with a type icon on lists limited to one type.
- New list form: name, type (Mixed unless changed), ranked or not.
- Each list gets a URL (`#/list/<id>`), so back, refresh and bookmarks work. `#/` keeps opening the
  last list used.
- On an item: **Also on** links to the other lists holding it, and **Add to another list**.

### 5.4 Adding items

The extension is the only way to add comics today. The new types can be added from the extension
([section 7](#7-browser-extension)) or in the web app, which also works on a phone:

1. **Search and add in the web app:** pick a type (preset on lists limited to one), search by title,
   choose a result, and it's added with cover and details filled in.
2. **Manual entry**, for anything search doesn't find.
3. **Paste a link** for a web page, YouTube video or podcast episode; the details are looked up.
4. **From the catalog:** add something already tracked, comics included.
5. **Paste a list** (later): one title per line, matched and reviewed before adding. Useful for
   published "top 100" lists.

### 5.5 Status and progress

- The checkbox stays and means "completed" for every type.
- Items also get a status menu and an optional progress field: a percent and/or a
  short note such as "Act 2" or "S2 E4".
- Every row, comics included, gets an **Owned** checkbox.
- Hide-completed hides `completed` and `abandoned` items (proposed).

## 6. Search providers

A new Supabase Edge Function, `media-search`, sits between the web app and the providers. It keeps
API keys out of the browser and returns one result format. Like Stuart, it has one adapter per
provider and checks the app's write secret.

| Type | Proposed | Key | Fallback |
| --- | --- | --- | --- |
| Books | Open Library | None | Google Books |
| Movies, TV | TMDB | API key | Manual |
| Music | MusicBrainz + Cover Art Archive | None | iTunes Search |
| Games | IGDB | Twitch client ID and secret | RAWG |
| Podcasts | iTunes Search | None | Manual |
| YouTube | Paste a link (YouTube oEmbed, no search) | None | YouTube Data API, which adds duration and search but needs a key |
| Web pages | Paste a link (read the page's own title, image and description) | None | Manual |

Checked on 2026-12-30:

| Provider | Result |
| --- | --- |
| Open Library | **Works.** One search returned author, year, cover, pages and ISBNs, in about 1.4 s. It has 2026 books. ISBNs and publishers cover every edition, so don't treat them as describing one copy |
| MusicBrainz | **Works, with care.** Two early requests got "server busy" (503); spaced-out retries succeeded, so the adapter needs retry with a delay |
| TMDB, IGDB, RAWG | Reachable, but each needs a key. Results not checked yet |
| Google Books | Refused a keyless request (429). Would need a key |
| iTunes Search, YouTube oEmbed, cover image hosts | Not checked |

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
  Apple documents about 20 iTunes Search calls/minute, though developers report refusals below that.

**Fetching pasted links needs guarding.** The app's write secret is visible in the browser, so the
function must not become an open relay. It accepts only public `https` addresses (checked again after
each redirect), limits size and time, and returns only the extracted fields, never the page itself.

## 7. Browser extension

The extension becomes a way to add **any** type, from the page you're on. The capture flow stays the
same: click **Add from Page**, click the item, review the queue, submit.

### 7.1 Sites

| Type | First site | Later |
| --- | --- | --- |
| Books | Amazon (print, Kindle and Audible editions) | Goodreads, Audible |
| Games | Steam | PlayStation, Xbox and Nintendo stores |
| Web pages | Any page | |
| YouTube | Video pages, and playlists as lists of videos | |
| Movies, TV | IMDb | Letterboxd, Netflix |
| Music | Apple Music album and song pages | Spotify, Bandcamp |
| Podcasts | Apple Podcasts show and episode pages | Spotify |

All comic sites keep working as they do now. Site choices beyond Amazon and Apple Music are proposed.

### 7.2 What has to change

| Today | Change |
| --- | --- |
| Adapters return comic fields only | Each captured item carries a `mediaType` and matching fields. Missing means `comic`, so existing adapters and queued items keep working |
| **The Amazon adapter treats every product page as a comic**, so a novel would be saved as one | Tell them apart from the page: an issue number like `(2019-2021) #31` or a comics category means comic; other books are prose |
| Everything submits through `add_book_to_list` | Comics still do; other types use `add_item_to_list` |
| The popup shows series and issue number | Show type icon, title and creator, with a **type menu** to correct a wrong guess, such as a graphic novel |
| The list picker shows every list | Disable lists limited to a different type from what's queued. New lists created here are mixed unless you choose a type |
| Adapters load only on listed sites | For any other page, inject a general web page reader when the button is clicked. This needs the `scripting` permission, but not standing access to every site |
| Text says "comic" throughout | Neutral wording and a new extension name |

### 7.3 Reading pages

- Prefer the structured data many sites publish for search engines and link previews (JSON-LD, Open
  Graph) over page layout, which changes more often. Which sites provide it needs checking live.
- Apple Music and YouTube change pages without a full reload, so adapters must read the page at
  click time and confirm the data matches the current URL.
- If a site has its own adapter but the page isn't recognized, offer to add it as a web page.
- Save sample pages for each adapter and test against them, as `test-locg-adapter.mjs` does.

The extension runs on desktop Edge and Firefox only. On a phone, use the web app's search or paste a
link.

## 8. Phases

Each phase ships on its own and leaves production working.

| Phase | Outcome |
| --- | --- |
| 0. Groundwork | Spec agreed, PR 21 settled, repo and production schema reconciled |
| 1. Foundation | Shared tables exist and every list is mixed; the app looks the same |
| 2. Books | The "Books from 2026" list works end to end: web search, and the extension on Amazon |
| 3. Games | The "Top games" list works, with ranking and progress; extension on Steam |
| 4. Moving between lists | The "Best of 2026" list works, comics included; items can be added across lists |
| 5. Web pages and YouTube | Add any page or video from the extension or a pasted link |
| 6. Movies and TV | Search, and extension on IMDb |
| 7. Music and podcasts | Search, and extension on Apple Music and Apple Podcasts |
| 8. Extras | Paste-a-list import, stats across types, more sites |

Books come first because they're closest to comics, and they carry the extension's shared
multi-type work. Games exercise progress and ranking. Lists can mix types as soon as books arrive;
phase 4 adds the tools for working across lists. Web pages and YouTube are next because they need no keys or search.

## 9. Risks and rollout

| Risk | Handling |
| --- | --- |
| **Repo and production can drift.** Migrations 0014 and 0015 were live before their files were merged in [PR 21](https://github.com/KdHardy/comic-reading-list/pull/21) | Check the live schema before each migration. New ones start at **0016** |
| **Constraint names differ.** Production has `list_entry_shape`; the repo's 0010 creates `list_entry_shape_check` | Drop both names in the migration, and test against a copy of production's real schema. Otherwise tests pass and every item insert fails live |
| **The current web build can't display item entries**; it assumes anything that isn't a divider is a comic, and every existing list now accepts items | Order: migrate, deploy the web app, then add the first item |
| **Old open tabs** | The old revert ignores item entries. Test that it leaves them intact |
| **Write secret is visible in the browser (CL-1)** | Already true today. It would now also allow use of the search keys, so `media-search` needs a rate cap and the link guards in section 6 |
| **Lists are publicly readable** through the API key in the site | Already true for comics. Saved web pages can reveal more than comics do, such as private document links. See Q8 |
| **Site layouts change** and break extension adapters | Prefer structured data; test against saved pages; web search and manual entry remain as fallbacks |

Database changes are additive, so the previous web version can be restored without undoing them, as
long as no item entries exist yet.

## 10. Open questions

Settled questions are in the [decision log](./media-lists-progress.md#decision-log). Each open one
has a default, so work can start without an answer. None blocks Phase 1, but **Q8 should be settled
before Phase 5**, when web pages arrive.

| # | Question | Default |
| --- | --- | --- |
| Q4 | "A way to move between them": moving between lists, or moving items from list to list? | Both (5.3) |
| Q5 | Should a "Best of the Year" list have a year, and suggest things finished or released that year? | Plain mixed list first |
| Q6 | Is progress a percent, a short note, or both? Hours played for games? | Percent and note; no hours |
| Q7 | Do you want ratings? | Not in the first release |
| Q8 | Is it fine that anyone with the site's API key can read all lists, saved web pages included? | Leave as is until Phase 5 |
| Q9 | Does the app need a new name? | Keep the name for now |
| Q10 | What contact should the app send to Open Library and MusicBrainz? | The app's public URL, not an email |
| Q12 | Which existing comics start as owned? 137 have the location Local | None; mark them as you go |
| Q11 | On a TV list, is one item a show, a season or an episode? | Show or season; track the episode in the progress note |
