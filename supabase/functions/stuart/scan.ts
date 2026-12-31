// Stuart's scan loop: group pending books, try each adapter in priority order,
// and record matches or failures. Storage is behind StuartStore so the loop can
// be tested without a database (see scan.test.ts).

import {
  StopRun,
  type GroupResult,
  type SeriesAdapter,
  type StorylineInfo,
  type VolumeCache,
  type VolumeInfo,
} from './adapter.ts';
import {
  findAlias,
  groupBooks,
  pickProbeBook,
  skippedFormat,
  type BookGroup,
  type GroupBook,
  type SeriesAlias,
} from './matching.ts';

/** How many more runs to look for when comics' dates don't fit the first one. */
const MAX_OTHER_RUNS = 2;

export interface PendingBookRow {
  book_id: number;
  series: string;
  volume: string | null;
  publisher: string | null;
  number: string | null;
  publish_date: string | null;
}

export interface ScanError {
  adapter: string;
  code: string;
  message: string;
  details?: unknown;
}

export interface StuartStore {
  pendingBooks(limit: number): Promise<PendingBookRow[]>;
  aliases(): Promise<SeriesAlias[]>;
  /** Stuart's stored volumes and issues for a source; readOnly for dry runs. */
  volumeCache(source: string, readOnly: boolean): Promise<VolumeCache>;
  /** Mark a book as not something Stuart matches (e.g. a backup story), clearing its errors. */
  skipBook(bookId: number, reason: string): Promise<void>;
  knownVolume(group: BookGroup): Promise<{ source: string; sourceId: string } | null>;
  knownStorylineIds(source: string): Promise<Set<string>>;
  upsertVolume(volume: VolumeInfo): Promise<number>;
  applyMatch(
    bookId: number,
    seriesVolumeId: number,
    sourceIssueId: string | null,
    publishDate: string | null,
    storylines: StorylineInfo[]
  ): Promise<void>;
  recordFailure(runId: number, bookId: number, errors: ScanError[]): Promise<void>;
  startRun(trigger: string): Promise<number>;
  finishRun(
    runId: number,
    result: { status: 'completed' | 'partial' | 'failed'; matched: number; failed: number; requests: unknown; note: string | null }
  ): Promise<void>;
}

export interface ScanOptions {
  store: StuartStore;
  adapters: SeriesAdapter[];
  trigger: string;
  /** Look things up and report what would change, without writing. */
  dryRun?: boolean;
  /** Stop after this many groups (useful for dry runs). */
  maxGroups?: number;
  maxBooks?: number;
}

export interface GroupReport {
  series: string;
  volume: string | null;
  publisher: string | null;
  bookIds: number[];
  outcome: 'matched' | 'failed' | 'deferred' | 'skipped';
  alias?: string;
  adapter?: string;
  volumeMatch?: { name: string; startYear: number | null; publisher: string | null; sourceId: string; url: string | null };
  /** Other runs with the same name that some of the comics belong to. */
  otherVolumes?: NonNullable<GroupReport['volumeMatch']>[];
  issuesMatched?: number;
  issuesWithoutSourceIssue?: number;
  storylines?: string[];
  errors?: ScanError[];
  bookFailures?: { bookId: number; code: string; message: string }[];
}

export interface ScanSummary {
  runId: number | null;
  status: 'completed' | 'partial' | 'failed';
  matched: number;
  failed: number;
  skipped: number;
  deferred: number;
  note: string | null;
  requests: Record<string, Record<string, number>>;
  groups: GroupReport[];
}

export async function runScan(options: ScanOptions): Promise<ScanSummary> {
  const { store, adapters, trigger, dryRun = false } = options;
  const runId = dryRun ? null : await store.startRun(trigger);
  const rows = await store.pendingBooks(options.maxBooks ?? 500);
  const groups = groupBooks(rows);
  const limit = options.maxGroups ?? groups.length;
  const aliases = await store.aliases();

  const storylineIds = new Map<string, Set<string>>();
  const caches = new Map<string, VolumeCache>();
  for (const adapter of adapters) {
    storylineIds.set(adapter.source, await store.knownStorylineIds(adapter.source));
    caches.set(adapter.source, await store.volumeCache(adapter.source, dryRun));
  }

  const reports: GroupReport[] = [];
  let matched = 0;
  let failed = 0;
  let skipped = 0;
  let status: ScanSummary['status'] = 'completed';
  let note: string | null = null;

  try {
    for (const group of groups.slice(0, limit)) {
      const report: GroupReport = {
        series: group.series,
        volume: group.volume,
        publisher: group.publisher,
        bookIds: group.books.map((b) => b.bookId),
        outcome: 'failed',
      };
      reports.push(report);

      const format = skippedFormat(group.series);
      if (format) {
        report.outcome = 'skipped';
        skipped += group.books.length;
        if (!dryRun) {
          for (const book of group.books) await store.skipBook(book.bookId, `${format}: not a standalone issue`);
        }
        continue;
      }

      group.alias = findAlias(group.series, aliases);
      if (group.alias) report.alias = group.alias.title;

      const known = await store.knownVolume(group);
      const excluded = new Map<string, Set<string>>(adapters.map((a) => [a.source, new Set<string>()]));
      /** Date mismatches against a run already tried, by book. */
      const mismatches = new Map<number, ScanError>();
      const recordMismatch = async (book: GroupBook, otherRun?: ScanError) => {
        const error = mismatches.get(book.bookId)!;
        failed += 1;
        (report.bookFailures ??= []).push({ bookId: book.bookId, code: error.code, message: error.message });
        if (dryRun) return;
        const details = otherRun ? { ...(error.details as object), other_run: otherRun } : error.details;
        await store.recordFailure(runId!, book.bookId, [{ ...error, details }]);
      };

      // One name can cover several runs ("X-Men" 2019 and 2021). Comics whose
      // dates don't fit the first run found are tried against others.
      let books = group.books;
      let deferred = false;
      for (let attempt = 0; books.length > 0; attempt += 1) {
        if (attempt > MAX_OTHER_RUNS) {
          for (const book of books) await recordMismatch(book);
          break;
        }

        const subgroup: BookGroup = { ...group, books };
        const errors: ScanError[] = [];
        let result: (GroupResult & { kind: 'matched' }) | null = null;
        let winner: SeriesAdapter | null = null;
        try {
          for (const adapter of adapters) {
            const outcome = await adapter.resolve(subgroup, {
              knownSourceId: known && known.source === adapter.source ? known.sourceId : null,
              knownStorylineIds: storylineIds.get(adapter.source)!,
              cache: caches.get(adapter.source)!,
              excludedSourceIds: excluded.get(adapter.source)!,
            });
            if (outcome.kind === 'matched') {
              result = outcome;
              winner = adapter;
              break;
            }
            errors.push({ adapter: adapter.name, code: outcome.code, message: outcome.message, details: outcome.details });
          }
        } catch (error) {
          // These books normally wait for the next batch. If this group had the
          // batch to itself, that would repeat forever, so count it as a try.
          if (attempt > 0 && reports.length === 1 && error instanceof StopRun && error.code === 'budget_exhausted') {
            for (const book of books) await recordMismatch(book);
          }
          throw error;
        }

        if (!result || !winner) {
          if (attempt === 0) {
            report.errors = errors;
            failed += books.length;
            if (!dryRun) {
              for (const book of books) await store.recordFailure(runId!, book.bookId, errors);
            }
            break;
          }
          // The run was looked up by one comic's date, which may be the wrong
          // one: set that comic aside and try again with the rest.
          const probe = pickProbeBook(subgroup) ?? books[0];
          await recordMismatch(probe, errors[0]);
          books = books.filter((b) => b !== probe);
          continue;
        }

        const v = result.volume;
        const volumeMatch = { name: v.name, startYear: v.startYear, publisher: v.publisher, sourceId: v.sourceId, url: v.siteUrl };
        if (attempt === 0) {
          report.adapter = winner.name;
          report.volumeMatch = volumeMatch;
        } else if (result.issues.length > 0) {
          (report.otherVolumes ??= []).push(volumeMatch);
        }
        if (result.issues.length > 0) report.outcome = 'matched';
        else if (result.deferredBookIds.length > 0 && report.outcome === 'failed') report.outcome = 'deferred';
        report.issuesMatched = (report.issuesMatched ?? 0) + result.issues.length;
        report.issuesWithoutSourceIssue =
          (report.issuesWithoutSourceIssue ?? 0) + result.issues.filter((i) => !i.sourceIssueId).length;
        report.storylines = [
          ...new Set([...(report.storylines ?? []), ...result.issues.flatMap((i) => i.storylines.map((s) => s.name))]),
        ];

        // A run none of these comics fit isn't stored just for being tried.
        if (!dryRun && (attempt === 0 || result.issues.length > 0)) {
          const seriesVolumeId = await store.upsertVolume(v);
          for (const issue of result.issues) {
            await store.applyMatch(issue.bookId, seriesVolumeId, issue.sourceIssueId, issue.publishDate, issue.storylines);
          }
        }
        matched += result.issues.length;

        for (const f of result.bookFailures) {
          if (!mismatches.has(f.bookId)) {
            mismatches.set(f.bookId, { adapter: winner.name, code: f.code, message: f.message, details: f.details });
          }
        }
        if (result.deferredBookIds.length > 0) {
          deferred = true;
          break;
        }
        const failedIds = new Set(result.bookFailures.map((f) => f.bookId));
        books = books.filter((b) => failedIds.has(b.bookId));
        excluded.get(winner.source)!.add(v.sourceId);
      }

      if (deferred) {
        status = 'partial';
        note = 'Request budget used up; remaining books continue in the next batch.';
        break;
      }
    }
  } catch (error) {
    if (!(error instanceof StopRun)) {
      status = 'failed';
      note = `Unexpected error: ${error instanceof Error ? error.message : String(error)}`;
    } else {
      status = error.fatal ? 'failed' : 'partial';
      note = error.message;
      const last = reports[reports.length - 1];
      if (last && last.outcome === 'failed' && !last.errors) last.outcome = 'deferred';
    }
  }

  const requests: ScanSummary['requests'] = {};
  for (const adapter of adapters) requests[adapter.name] = adapter.requestCounts();

  const deferred = rows.length - matched - failed - skipped;
  if (status === 'completed' && deferred > 0 && limit < groups.length) {
    note = note ?? `Stopped after ${limit} groups.`;
  }

  if (!dryRun) {
    await store.finishRun(runId!, { status, matched, failed, requests, note });
  }

  return { runId, status, matched, failed, skipped, deferred, note, requests, groups: reports };
}
