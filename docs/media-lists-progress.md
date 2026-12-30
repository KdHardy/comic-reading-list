# Media Lists: progress

Tracks the work described in [media-lists-spec.md](./media-lists-spec.md). Update this file in the
same pull request as the work: tick the task, and log any decision that changes the spec.

**Now:** Phase 0. **Next:** answer Q1 to Q3 in the spec, then settle PR 21.

| Phase | Status |
| --- | --- |
| 0. Groundwork | In progress |
| 1. Foundation | Not started |
| 2. Books | Not started |
| 3. Games | Not started |
| 4. Mixed lists | Not started |
| 5. Movies and music | Not started |
| 6. Extras | Not started |

## Phase 0: Groundwork

- [x] Review the current app and production schema
- [x] Draft the spec
- [x] Try the search providers: Open Library and MusicBrainz work; the others need keys
- [ ] Answer Q1 to Q3 (they shape the Phase 1 tables)
- [ ] Merge or close [PR 21](https://github.com/KdHardy/comic-reading-list/pull/21), whose migrations are already live
- [ ] Capture production's real schema as a test fixture

## Phase 1: Foundation

- [ ] Migration 0016: `media_item`, detail tables, `list_type`, `is_ranked`, item entries, typed locations, item notes
- [ ] RPCs: create typed list, change type, add/update item, status, location, notes
- [ ] Revert handles items; `add_book_to_list` checks list type
- [ ] Migration tests: production constraint names, list-type rules, reorder/delete/revert with items
- [ ] `ListItem` shape, type registry, and `ItemRow` split out of `BookRow`
- [ ] Web and offline cache read `list_type`; location menus filter by type
- [ ] Extension lists only comic and mixed lists
- [ ] Check: comic lists, Pull List, Stuart and extension behave as before

## Phase 2: Books

- [ ] Confirm Open Library cover links display in the app
- [ ] `media-search` Edge Function with a book adapter and rate cap
- [ ] New-list form with type; list picker grouped by type; `#/list/<id>` URLs
- [ ] Search-and-add and manual entry
- [ ] Book rows: author, year, location, status
- [ ] Check: build the "Books from 2026" list for real

## Phase 3: Games

- [ ] Confirm IGDB terms for personal use; get Twitch credentials
- [ ] Game adapter
- [ ] Status menu and progress on rows
- [ ] Ranked lists show positions
- [ ] Check: build the "Top games of all time" list for real

## Phase 4: Mixed lists

- [ ] Mixed lists in the new-list form; type icon on each row
- [ ] Add from the catalog, comics included
- [ ] "Also on" and "Add to another list"
- [ ] Change a list's type
- [ ] Check: build a "Best of 2026" list with at least three types

## Phase 5: Movies and music

- [ ] Confirm TMDB terms; get a key; add attribution
- [ ] Movie adapter and rows
- [ ] Music adapter (MusicBrainz, Cover Art Archive) with retry, and singles searched before recordings
- [ ] Rows for albums and songs

## Phase 6: Extras

- [ ] Paste-a-list import
- [ ] Stats across media types
- [ ] Extension adapters for non-comic sites
- [ ] Yearly list helpers (Q5)

## Decision log

"Proposed" means recommended in the spec but not yet confirmed.

| Date | Decision | Status |
| --- | --- | --- |
| 2026-12-30 | Extend this repo and app rather than start a new one | From the request |
| 2026-12-30 | Five types: comics, books, movies, music, games; lists are single-type or mixed | From the request |
| 2026-12-30 | One Supabase project, with separate tables per type | Proposed |
| 2026-12-30 | Comics stay in `book`; new types share `media_item` | Proposed |
| 2026-12-30 | Link to covers for new types instead of storing them | Proposed |
| 2026-12-30 | Build order: books, games, mixed, then movies and music | Proposed |
