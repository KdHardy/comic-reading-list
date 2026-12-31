# Comic Reading List

Single-user app: React web app (`web/`), Supabase backend (`supabase/`), browser extension
(`extension/`, no build step).

## Current project: Media Lists

Extending the app to books, movies, TV, music, games, podcasts, YouTube videos and
web pages. Before working on it, read
`docs/media-lists-spec.md` and `docs/media-lists-progress.md`. Keep the progress file up to date in
the same PR as the work, and log decisions there.

## Commands (run in `web/`)

- `npm ci`
- `npm test`: unit tests
- `npm run test:migration`: runs migrations against in-memory Postgres
- `npm run build`: type-check and build. It modifies the tracked `tsconfig.tsbuildinfo`; don't
  commit that change on its own

CI runs all three checks on pull requests.

## Things to know

- The `book` table and the `Book` type mean a **comic issue**, not a novel.
- `list_entry` is the source of truth for list order; `reading_order` is a compatibility mirror.
- All writes go through RPCs that call `_check_secret`. RLS blocks direct writes.
- Migrations are numbered files in `supabase/migrations/`. Production has differed from them, so
  check the live schema before writing one. `web/scripts/production-db.mjs` builds a
  production-shaped test database; `fixtures/production-schema.json` is the schema it must match.
- Production holds real reading data. Merging to `master` deploys the web app, but not migrations
  or Edge Functions.
