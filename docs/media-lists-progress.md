# Media Lists: progress

Tracks the work described in [media-lists-spec.md](./media-lists-spec.md). Update this file in the
same pull request as the work: tick the task, and log any decision that changes the spec.

**Now:** Phase 2. The database, search and app part is live. The
extension can add books from Amazon; it still needs checking on real Amazon pages.

| Phase | Status |
| --- | --- |
| 0. Groundwork | Done |
| 1. Foundation | Done |
| 2. Books | In progress |
| 3. Games | Not started |
| 4. Moving between lists | Not started |
| 5. Web pages and YouTube | Not started |
| 6. Movies and TV | Not started |
| 7. Music and podcasts | Not started |
| 8. Extras | Not started |

## Phase 0: Groundwork

- [x] Review the current app and production schema
- [x] Draft the spec
- [x] Try the search providers: Open Library and MusicBrainz work; the others need keys
- [x] Answer Q1 to Q3 (they shape the Phase 1 tables)
- [x] Merge [PR 21](https://github.com/KdHardy/comic-reading-list/pull/21), whose migrations were already live
- [x] Capture production's real schema as a test fixture (`web/scripts/fixtures/production-schema.json`); the repo's migrations now build exactly that schema

## Phase 1: Foundation

- [x] Migration 0016: `media_item`, `item_identifier`, `list_type` (default `mixed`), `is_ranked`, item entries, typed locations, item notes
- [x] RPCs: create list with an optional type, change type, add/update item, status, location, notes
- [x] Duplicate matching and link cleaning (spec 4.6)
- [x] Revert handles items; `add_book_to_list` refuses lists limited to another type
- [x] Migration tests: production constraint names, mixed lists take anything, limited lists only their type, reorder/delete/revert with items
- [x] Apply migration 0016 to production (2026-12-31; existing data verified unchanged)
- [x] `ListItem` shape, type registry, and `ItemRow` split out of `BookRow`
- [x] Web and offline cache read `list_type`; location menus filter by type
- [x] Extension skips lists limited to another type when adding comics
- [x] Check: all 8 existing lists and the Pull List render exactly as before (old and new builds compared on live data, nothing written); the extension popup still offers all 8. Stuart wasn't touched

## Phase 2: Books

- [x] Migration 0017: book locations (Hardback, Paperback, Kindle, Kobo, Audible, Libby); `owned` on comics and every other type, with revert support
- [x] Apply migration 0017 to production and deploy `media-search` (2026-12-31; existing data verified unchanged, real searches work from the live site)
- [x] Owned checkbox on every row, comics included
- [ ] Confirm Open Library cover links display in the app
- [x] `media-search` Edge Function with a book adapter and rate cap
- [x] New-list form with optional type (Mixed by default); type icons in the list picker and on mixed rows; `#/list/<id>` URLs
- [x] Search-and-add and manual entry
- [x] Book rows: author (always shown), year, location, status
- [x] Extension: `mediaType` on captured items, type menu, list picker that respects list types, neutral wording
- [x] Extension: Amazon adapter tells comics from books; tested on made-up pages (`web/src/extension/`)
- [ ] Check the Amazon adapter on real pages: print, Kindle, Audible, a comic issue and a graphic novel. Has to be done in a browser: Amazon refuses automated access
- [x] Check: the same book added from Amazon and from search gives one item (real extension, test database, made-up page)
- [ ] Check: build the "Books from 2026" list for real
- [x] Check: both sample lists can be added on a test database, and the book they share is one item
- [x] Check: search for every book on the two sample lists in `docs/sample-lists/` (2027-01-01, title and author, on the live site): 112 of 124 found, 107 of them first
- [ ] Search: show translated books under their English title. 8 of the 12 misses are there, but under the original title (seven translations) or the British one (Harry Potter)

## Phase 3: Games

- [ ] Confirm IGDB terms for personal use; get Twitch credentials
- [ ] `game` table, game locations and search adapter
- [ ] Extension: Steam adapter
- [ ] Status menu and progress on rows
- [ ] Ranked lists show positions
- [ ] Check: build the "Top games of all time" list for real

## Phase 4: Moving between lists

- [ ] Add from the catalog, comics included
- [ ] "Also on" and "Add to another list"
- [ ] Change a list's type
- [ ] Check: build a "Best of 2026" list with at least three types

## Phase 5: Web pages and YouTube

- [ ] Settle Q8 (who can read saved pages)
- [ ] `web_page` and `youtube_video` tables
- [ ] Paste a link in the web app, with the link guards in spec section 6
- [ ] Extension: add any page, using the `scripting` permission
- [ ] Extension: YouTube videos and playlists

## Phase 6: Movies and TV

- [ ] Settle Q11 (show, season or episode)
- [ ] Confirm TMDB terms; get a key; add attribution
- [ ] `movie` and `tv_show` tables, locations, search adapter and rows
- [ ] Extension: IMDb adapter

## Phase 7: Music and podcasts

- [ ] `music` and `podcast` tables and locations
- [ ] Music search (MusicBrainz, Cover Art Archive) with retry, and singles searched before recordings
- [ ] Podcast search (check iTunes Search for shows and episodes first)
- [ ] Rows for albums, songs, podcasts and episodes
- [ ] Extension: Apple Music and Apple Podcasts adapters

## Phase 8: Extras

- [ ] Paste-a-list import
- [ ] Stats across media types
- [ ] More extension sites (spec 7.1)
- [ ] Merge duplicate items
- [ ] Yearly list helpers (Q5)

## Decision log

"Proposed" means recommended in the spec but not yet confirmed.

| Date | Decision | Status |
| --- | --- | --- |
| 2026-12-30 | Extend this repo and app rather than start a new one | From the request |
| 2026-12-30 | Lists are single-type or mixed | Refined 2026-12-31 |
| 2026-12-30 | Nine types: comics, books, movies, TV, music, games, podcasts, YouTube videos, web pages (Q3; replaces the first five) | Confirmed |
| 2026-12-30 | Re-reads and replays aren't tracked (Q2) | Confirmed |
| 2026-12-30 | The extension can add the new types too, including books from Amazon and albums or songs from Apple Music | Confirmed |
| 2026-12-30 | One Supabase project, with separate tables per type (Q1) | Confirmed |
| 2026-12-30 | Comics stay in `book`; new types share `media_item` | Proposed |
| 2026-12-30 | Link to covers for new types instead of storing them | Proposed |
| 2026-12-30 | An item can hold several identifiers, so web search and the extension don't create duplicates | Proposed |
| 2026-12-30 | Web pages are saved as links, not copies | Proposed |
| 2026-12-30 | Build order: books, games, mixed, web pages and YouTube, movies and TV, music and podcasts | Proposed |
| 2026-12-31 | Every list starts as mixed, existing ones included. You can limit a list to one type when creating it; it then takes only that type | Confirmed |
| 2026-12-31 | The type limit is checked when adding, for the web app and extension alike, not built into the tables | Proposed |
| 2026-12-31 | A list's type can be changed later, if everything on it fits | Proposed |
| 2026-12-31 | `kind` (album or song, show or episode, show or season) lives on `media_item`, not the detail tables, so an album and its title song aren't merged | Built in 0016 |
| 2026-12-31 | Books match on title and author whatever the year, since editions differ | Built in 0016 |
| 2026-12-31 | A type's locations arrive with that type. The live web app shows every location on comics until the filter ships | Built in 0016 |
| 2026-12-31 | An unlimited list holding only one type is worded for that type; an empty one is worded for comics | Built |
| 2026-12-31 | "Read this week" and the streaks still count comics only, on every list. Counting other types waits for Phase 8 | Built |
| 2026-12-31 | Hiding finished items also hides abandoned ones | Built |
| 2026-12-31 | Books show their author on the list | Confirmed |
| 2026-12-31 | Book locations are Hardback, Paperback, Kindle, Kobo, Audible and Libby (replaces the proposed set, which had Hoopla and no Kobo) | Confirmed |
| 2026-12-31 | Every type, comics included, has a yes/no Owned value, separate from its location | Confirmed |
| 2026-12-31 | Two New York Times book lists are kept in the repo as sample data, not in the live database | Confirmed |
| 2026-12-31 | Comics at the location Local start as owned, the rest as not owned (Q12) | Confirmed |
| 2026-12-31 | Choosing Local for a comic later also marks it as owned; choosing somewhere else doesn't undo that | Built in 0017 |
| 2026-12-31 | No `prose_book` table yet: author, title and year are on `media_item`, and nothing shows or fills in its other fields. Add it when something does | Built in 0017 |
| 2026-12-31 | The new-list form offers Mixed, comics and books. Each other type joins when it can be added | Built |
| 2026-12-31 | Searches identify themselves as `MediaLists/1.0`, without a contact, and are capped at 30 a minute (Q10) | Built |
| 2027-01-01 | The Amazon adapter drops what sellers add to titles ("A Novel", series and edition notes in brackets) so a book matches the same one found by search | Built |
| 2027-01-01 | Graphic novels from Amazon start as comics; the type menu in the popup changes them to books. Sites that only have comics get no menu | Built |
| 2027-01-01 | The extension is now called "Add to My Lists" | Proposed |
