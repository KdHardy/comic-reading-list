import { describe, expect, it } from 'vitest';
import { StopRun, type GroupResult, type SeriesAdapter, type StorylineInfo, type VolumeInfo } from './adapter.ts';
import type { BookGroup, SeriesAlias } from './matching.ts';
import { MemoryVolumeCache } from './cache.ts';
import { ComicVineAdapter } from './comicvine.ts';
import { runScan, type PendingBookRow, type ScanError, type StuartStore } from './scan.ts';

class MemoryStore implements StuartStore {
  runs: { trigger: string; result?: unknown }[] = [];
  volumes: VolumeInfo[] = [];
  matches: { bookId: number; seriesVolumeId: number; sourceIssueId: string | null; storylines: StorylineInfo[] }[] = [];
  failures: { bookId: number; errors: ScanError[] }[] = [];
  known = new Map<string, { source: string; sourceId: string }>();
  skipped: { bookId: number; reason: string }[] = [];
  aliasList: SeriesAlias[] = [];

  constructor(private rows: PendingBookRow[]) {}

  async pendingBooks() {
    return this.rows;
  }
  async volumeCache() {
    return new MemoryVolumeCache();
  }
  async aliases() {
    return this.aliasList;
  }
  async skipBook(bookId: number, reason: string) {
    this.skipped.push({ bookId, reason });
  }
  async knownVolume(group: BookGroup) {
    return this.known.get(group.series) ?? null;
  }
  async knownStorylineIds() {
    return new Set<string>();
  }
  async upsertVolume(volume: VolumeInfo) {
    this.volumes.push(volume);
    return this.volumes.length;
  }
  async applyMatch(bookId: number, seriesVolumeId: number, sourceIssueId: string | null, _date: string | null, storylines: StorylineInfo[]) {
    this.matches.push({ bookId, seriesVolumeId, sourceIssueId, storylines });
  }
  async recordFailure(_runId: number, bookId: number, errors: ScanError[]) {
    this.failures.push({ bookId, errors });
  }
  async startRun(trigger: string) {
    this.runs.push({ trigger });
    return this.runs.length;
  }
  async finishRun(runId: number, result: unknown) {
    this.runs[runId - 1].result = result;
  }
}

function row(book_id: number, series: string, number = '1'): PendingBookRow {
  return { book_id, series, volume: null, publisher: 'Marvel', number, publish_date: '2021-05-12' };
}

const volume = (name: string): VolumeInfo => ({
  source: 'test',
  sourceId: name,
  name,
  startYear: 2020,
  publisher: 'Marvel',
  countOfIssues: 10,
  firstIssueNumber: '1',
  lastIssueNumber: '10',
  lastIssueDate: '2021-01-01',
  isOngoing: false,
  siteUrl: null,
});

function fakeAdapter(name: string, resolve: (group: BookGroup) => GroupResult | Promise<GroupResult>): SeriesAdapter & { seen: string[] } {
  const seen: string[] = [];
  return {
    name,
    source: 'test',
    seen,
    async resolve(group) {
      seen.push(group.series);
      return resolve(group);
    },
    requestCounts: () => ({ volumes: seen.length }),
  };
}

const matchAll = (group: BookGroup): GroupResult => ({
  kind: 'matched',
  volume: volume(group.series),
  issues: group.books.map((b) => ({ bookId: b.bookId, sourceIssueId: `i${b.bookId}`, publishDate: null, storylines: [] })),
  bookFailures: [],
  deferredBookIds: [],
});

describe('runScan', () => {
  it('matches each group once and logs the run', async () => {
    const store = new MemoryStore([row(1, 'Cable', '11'), row(2, 'Cable', '12'), row(3, 'Silk')]);
    const cv = fakeAdapter('comicvine', matchAll);

    const summary = await runScan({ store, adapters: [cv], trigger: 'nightly' });

    expect(cv.seen).toEqual(['Cable', 'Silk']);
    expect(store.matches.map((m) => [m.bookId, m.seriesVolumeId])).toEqual([[1, 1], [2, 1], [3, 2]]);
    expect(summary).toMatchObject({ status: 'completed', matched: 3, failed: 0, deferred: 0 });
    expect(store.runs[0]).toMatchObject({ trigger: 'nightly', result: { status: 'completed', matched: 3, failed: 0 } });
  });

  it('tries the next adapter, then records every adapter error on each book', async () => {
    const store = new MemoryStore([row(1, 'Mystery', '1'), row(2, 'Mystery', '2')]);
    const first = fakeAdapter('first', () => ({ kind: 'failed', code: 'not_found', message: 'nope' }));
    const second = fakeAdapter('second', () => ({ kind: 'failed', code: 'ambiguous', message: 'too many' }));

    const summary = await runScan({ store, adapters: [first, second], trigger: 'manual' });

    expect(second.seen).toEqual(['Mystery']);
    expect(store.failures).toEqual([
      { bookId: 1, errors: [{ adapter: 'first', code: 'not_found', message: 'nope', details: undefined }, { adapter: 'second', code: 'ambiguous', message: 'too many', details: undefined }] },
      { bookId: 2, errors: expect.any(Array) },
    ]);
    expect(summary).toMatchObject({ status: 'completed', matched: 0, failed: 2 });
  });

  it('records comics in a matched group that failed their own check', async () => {
    const store = new MemoryStore([row(1, 'Cable', '11'), row(2, 'Cable', '12')]);
    const cv = fakeAdapter('comicvine', (group) =>
      group.books.length === 1
        ? { kind: 'failed', code: 'no_candidates', message: 'no other run' }
        : {
            ...(matchAll(group) as GroupResult & { kind: 'matched' }),
            issues: [{ bookId: 1, sourceIssueId: 'i1', publishDate: null, storylines: [] }],
            bookFailures: [{ bookId: 2, code: 'date_mismatch', message: 'dates disagree' }],
          }
    );

    const summary = await runScan({ store, adapters: [cv], trigger: 'nightly' });

    expect(store.matches.map((m) => m.bookId)).toEqual([1]);
    expect(store.failures).toEqual([
      {
        bookId: 2,
        errors: [
          {
            adapter: 'comicvine',
            code: 'date_mismatch',
            message: 'dates disagree',
            details: { other_run: { adapter: 'comicvine', code: 'no_candidates', message: 'no other run', details: undefined } },
          },
        ],
      },
    ]);
    expect(summary).toMatchObject({ matched: 1, failed: 1, deferred: 0 });
    expect(summary.groups[0].bookFailures).toEqual([{ bookId: 2, code: 'date_mismatch', message: 'dates disagree' }]);
  });

  it('skips backup stories and extras without looking them up', async () => {
    const store = new MemoryStore([row(1, 'Buffy Season 9 short', ''), row(2, 'Angel extra', ''), row(3, 'Cable')]);
    const cv = fakeAdapter('comicvine', matchAll);

    const summary = await runScan({ store, adapters: [cv], trigger: 'nightly' });

    expect(cv.seen).toEqual(['Cable']);
    expect(store.skipped.map((s) => [s.bookId, s.reason])).toEqual([
      [1, 'short: not a standalone issue'],
      [2, 'extra: not a standalone issue'],
    ]);
    expect(summary).toMatchObject({ matched: 1, failed: 0, skipped: 2, deferred: 0 });
  });

  it('attaches a series alias to the group', async () => {
    const store = new MemoryStore([row(1, 'Buffy Classic')]);
    store.aliasList = [{ alias: 'Buffy Classic', title: 'Buffy the Vampire Slayer', startYear: 1998, publisher: 'Dark Horse Comics' }];
    let seenAlias: string | undefined;
    const cv: SeriesAdapter = {
      name: 'comicvine',
      source: 'test',
      async resolve(group) {
        seenAlias = group.alias?.title;
        return matchAll(group);
      },
      requestCounts: () => ({}),
    };

    const summary = await runScan({ store, adapters: [cv], trigger: 'nightly' });
    expect(seenAlias).toBe('Buffy the Vampire Slayer');
    expect(summary.groups[0].alias).toBe('Buffy the Vampire Slayer');
  });

  it('passes a previously matched volume to the adapter', async () => {
    const store = new MemoryStore([row(1, 'Cable')]);
    store.known.set('Cable', { source: 'test', sourceId: 'cv-77' });
    let seenKnown: string | null = null;
    const cv: SeriesAdapter = {
      name: 'comicvine',
      source: 'test',
      async resolve(group, context) {
        seenKnown = context.knownSourceId;
        return matchAll(group);
      },
      requestCounts: () => ({}),
    };

    await runScan({ store, adapters: [cv], trigger: 'nightly' });
    expect(seenKnown).toBe('cv-77');
  });

  it('ends the batch as partial when the adapter runs out of budget, leaving the rest pending', async () => {
    const store = new MemoryStore([row(1, 'Cable'), row(2, 'Silk'), row(3, 'Venom')]);
    const cv = fakeAdapter('comicvine', (group) => {
      if (group.series === 'Silk') throw new StopRun('request budget for this batch is used up', 'budget_exhausted', false);
      return matchAll(group);
    });

    const summary = await runScan({ store, adapters: [cv], trigger: 'nightly' });

    expect(cv.seen).toEqual(['Cable', 'Silk']);
    expect(store.failures).toEqual([]);
    expect(summary).toMatchObject({ status: 'partial', matched: 1, failed: 0, deferred: 2 });
    expect(summary.groups.map((g) => g.outcome)).toEqual(['matched', 'deferred']);
  });

  it('marks the run failed on a fatal adapter error', async () => {
    const store = new MemoryStore([row(1, 'Cable')]);
    const cv = fakeAdapter('comicvine', () => {
      throw new StopRun('ComicVine rejected the API key', 'invalid_api_key', true);
    });

    const summary = await runScan({ store, adapters: [cv], trigger: 'nightly' });
    expect(summary).toMatchObject({ status: 'failed', note: 'ComicVine rejected the API key' });
    expect(store.runs[0].result).toMatchObject({ status: 'failed' });
  });

  it('writes nothing in a dry run', async () => {
    const store = new MemoryStore([row(1, 'Cable'), row(2, 'Silk')]);
    const summary = await runScan({ store, adapters: [fakeAdapter('comicvine', matchAll)], trigger: 'manual', dryRun: true, maxGroups: 1 });

    expect(store.runs).toEqual([]);
    expect(store.matches).toEqual([]);
    expect(summary.runId).toBeNull();
    expect(summary.groups).toHaveLength(1);
    expect(summary.groups[0]).toMatchObject({ outcome: 'matched', volumeMatch: { name: 'Cable' }, issuesMatched: 1 });
  });
});

describe('runScan with several runs of the same name', () => {
  interface Run { id: number; name: string; year: string; issues: Record<string, string> }

  /** A ComicVine with these runs; searching returns all of them. */
  function comicVine(runs: Run[], options: { maxRequests?: number } = {}) {
    const volumeOf = (r: Run) => ({
      id: r.id, name: r.name, start_year: r.year, publisher: { name: 'Marvel' },
      count_of_issues: Object.keys(r.issues).length, first_issue: null, last_issue: null, site_detail_url: null,
    });
    const issuesOf = (r: Run) =>
      Object.entries(r.issues).map(([n, date]) => ({
        id: r.id * 100 + Number(n), issue_number: n, store_date: date, cover_date: null, volume: { id: r.id, name: r.name },
      }));
    const fetchFn = (async (input: string) => {
      const url = new URL(input);
      const path = url.pathname.replace('/api/', '');
      const filter = url.searchParams.get('filter') ?? '';
      let results: unknown = [];
      if (path === 'search/' || path === 'volumes/') results = runs.map(volumeOf);
      else if (path.startsWith('volume/')) results = volumeOf(runs.find((r) => path.includes(`-${r.id}/`))!);
      else if (path.startsWith('issue/')) results = { story_arc_credits: [] };
      else if (filter.startsWith('volume:')) {
        const [, id, number] = filter.match(/^volume:(\d+)(?:,issue_number:(.+))?$/)!;
        results = issuesOf(runs.find((r) => String(r.id) === id)!).filter((i) => !number || i.issue_number === number);
      } else {
        const [, number, start, end] = filter.match(/^issue_number:(.+),store_date:(\S+) \S+\|(\S+) /) ?? [];
        results = runs.flatMap(issuesOf).filter((i) => i.issue_number === number && i.store_date >= start && i.store_date <= end);
      }
      const total = Array.isArray(results) ? results.length : 1;
      return new Response(JSON.stringify({ status_code: 1, error: 'OK', number_of_total_results: total, results }), { status: 200 });
    }) as unknown as typeof fetch;
    return new ComicVineAdapter({ apiKey: 'k', fetch: fetchFn, sleep: async () => {}, minIntervalMs: 0, today: '2026-12-30', ...options });
  }

  const comic = (book_id: number, series: string, number: string, publish_date: string): PendingBookRow =>
    ({ book_id, series, volume: null, publisher: 'Marvel Comics', number, publish_date });
  const matchedTo = (store: MemoryStore) =>
    Object.fromEntries(store.matches.map((m) => [m.bookId, store.volumes[m.seriesVolumeId - 1].sourceId]));

  const xmen2019 = { id: 1, name: 'X-Men', year: '2019', issues: { '1': '2019-10-16', '2': '2019-11-13', '21': '2021-06-09' } };
  const xmen2021 = { id: 2, name: 'X-Men', year: '2021', issues: { '1': '2021-07-07', '2': '2021-08-04' } };

  it('looks for another run when dates do not fit the one matched before', async () => {
    const store = new MemoryStore([comic(1, 'X-Men', '1', '2021-07-07'), comic(2, 'X-Men', '2', '2021-08-04')]);
    store.known.set('X-Men', { source: 'comicvine', sourceId: '1' });
    const summary = await runScan({ store, adapters: [comicVine([xmen2019, xmen2021])], trigger: 'manual' });
    expect(matchedTo(store)).toEqual({ 1: '2', 2: '2' });
    expect(store.failures).toEqual([]);
    expect(summary).toMatchObject({ matched: 2, failed: 0, deferred: 0 });
  });

  it('splits one group between two runs', async () => {
    const store = new MemoryStore([comic(1, 'X-Men', '21', '2021-06-09'), comic(2, 'X-Men', '1', '2021-07-07')]);
    const summary = await runScan({ store, adapters: [comicVine([xmen2019, xmen2021])], trigger: 'manual' });
    expect(matchedTo(store)).toEqual({ 1: '1', 2: '2' });
    expect(summary.groups[0]).toMatchObject({ outcome: 'matched', issuesMatched: 2, otherVolumes: [{ sourceId: '2' }] });
  });

  it('does not let one wrong date stop the rest from matching', async () => {
    const buffy2023 = { id: 3, name: 'Last Slayer', year: '2023', issues: { '1': '2023-08-02', '2': '2023-09-06', '3': '2023-10-04' } };
    const buffy2021 = { id: 4, name: 'Last Slayer', year: '2021', issues: { '1': '2021-12-08', '2': '2022-01-12', '3': '2022-02-09' } };
    const store = new MemoryStore([
      comic(1, 'Last Slayer', '1', '2021-12-08'),
      comic(2, 'Last Slayer', '2', '2022-01-12'),
      comic(3, 'Last Slayer', '3', '2021-02-09'), // a year early
    ]);
    store.known.set('Last Slayer', { source: 'comicvine', sourceId: '3' });
    const summary = await runScan({ store, adapters: [comicVine([buffy2023, buffy2021])], trigger: 'manual' });
    expect(matchedTo(store)).toEqual({ 1: '4', 2: '4' });
    expect(store.failures.map((f) => [f.bookId, f.errors[0].code])).toEqual([[3, 'date_mismatch']]);
    expect(summary).toMatchObject({ matched: 2, failed: 1, deferred: 0 });
  });

  it('does not settle for a similar name when no other run fits', async () => {
    const red = { id: 5, name: 'X-Men: Red', year: '2021', issues: { '1': '2021-07-07' } };
    const store = new MemoryStore([comic(1, 'X-Men', '1', '2021-07-07')]);
    store.known.set('X-Men', { source: 'comicvine', sourceId: '1' });
    const summary = await runScan({ store, adapters: [comicVine([xmen2019, red])], trigger: 'manual' });
    expect(store.matches).toEqual([]);
    expect(store.failures).toMatchObject([{ bookId: 1, errors: [{ code: 'date_mismatch', details: { other_run: { code: 'no_candidates' } } }] }]);
    expect(summary).toMatchObject({ matched: 0, failed: 1 });
  });

  it('counts a try when one series uses up the whole batch, instead of repeating it forever', async () => {
    const store = new MemoryStore([comic(1, 'X-Men', '1', '2021-07-07')]);
    store.known.set('X-Men', { source: 'comicvine', sourceId: '1' });
    const summary = await runScan({ store, adapters: [comicVine([xmen2019, xmen2021], { maxRequests: 3 })], trigger: 'nightly' });
    expect(store.failures.map((f) => f.bookId)).toEqual([1]);
    expect(summary).toMatchObject({ status: 'partial', failed: 1, deferred: 0 });
  });
});
