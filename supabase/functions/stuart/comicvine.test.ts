import { describe, expect, it } from 'vitest';
import { StopRun } from './adapter.ts';
import { MemoryVolumeCache } from './cache.ts';
import { ComicVineAdapter } from './comicvine.ts';
import type { BookGroup } from './matching.ts';

type Route = (url: URL) => unknown;

function fakeComicVine(routes: Record<string, Route>) {
  const calls: URL[] = [];
  const fetchFn = (async (input: string) => {
    const url = new URL(input);
    calls.push(url);
    const path = url.pathname.replace('/api/', '');
    const route = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
    const results = route ? route[1](url) : [];
    const body =
      results && typeof results === 'object' && 'status_code' in (results as object)
        ? results
        : {
            status_code: 1,
            error: 'OK',
            number_of_total_results: Array.isArray(results) ? results.length : 1,
            results,
          };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

function adapter(fetchFn: typeof fetch, overrides: Partial<ConstructorParameters<typeof ComicVineAdapter>[0]> = {}) {
  return new ComicVineAdapter({
    apiKey: 'test-key',
    fetch: fetchFn,
    sleep: async () => {},
    minIntervalMs: 0,
    today: '2026-11-13',
    ...overrides,
  });
}

const catwomanVolumes = [
  { id: 100, name: 'Catwoman', start_year: '2011', publisher: { name: 'DC Comics' }, count_of_issues: 52, last_issue: { issue_number: '52' }, site_detail_url: 'cv/100' },
  { id: 200, name: 'Catwoman', start_year: '2018', publisher: { name: 'DC Comics' }, count_of_issues: 70, last_issue: { issue_number: '70' }, site_detail_url: 'cv/200' },
];

const group: BookGroup = {
  series: 'Catwoman',
  volume: null,
  publisher: 'DC Comics',
  books: [
    { bookId: 1, number: '31', publishDate: '2021-05-18' },
    { bookId: 2, number: '32', publishDate: '2021-06-15' },
  ],
};

function catwomanRoutes(): Record<string, Route> {
  return {
    'search/': () => catwomanVolumes,
    'issues/': (url) => {
      const filter = url.searchParams.get('filter')!;
      if (filter === 'volume:200,issue_number:31') return [{ id: 31, issue_number: '31', store_date: '2021-05-18', cover_date: '2021-07-01' }];
      if (filter === 'volume:200') {
        return [
          { id: 31, issue_number: '31', store_date: '2021-05-18', cover_date: '2021-07-01' },
          { id: 32, issue_number: '32', store_date: '2021-06-15', cover_date: '2021-08-01' },
          { id: 70, issue_number: '70', store_date: '2026-10-20', cover_date: '2026-12-01' },
        ];
      }
      return [];
    },
    'issue/4000-31/': () => ({ id: 31, story_arc_credits: [{ id: 9, name: 'Fear State', site_detail_url: 'cv/arc/9' }] }),
    'issue/4000-32/': () => ({ id: 32, story_arc_credits: [] }),
    'story_arc/4045-9/': () => ({ id: 9, publisher: { name: 'DC Comics' }, count_of_issue_appearances: 60 }),
  };
}

describe('ComicVineAdapter', () => {
  it('matches a group by verifying the issue date, then maps issues and story arcs', async () => {
    const { fetchFn, calls } = fakeComicVine(catwomanRoutes());
    const result = await adapter(fetchFn).resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() });

    expect(result.kind).toBe('matched');
    if (result.kind !== 'matched') return;
    expect(result.volume).toMatchObject({
      source: 'comicvine',
      sourceId: '200',
      name: 'Catwoman',
      startYear: 2018,
      publisher: 'DC Comics',
      countOfIssues: 70,
      lastIssueNumber: '70',
      lastIssueDate: '2026-10-20',
      isOngoing: true,
    });
    expect(result.issues).toEqual([
      {
        bookId: 1,
        sourceIssueId: '31',
        publishDate: '2021-05-18',
        storylines: [{ sourceId: '9', name: 'Fear State', siteUrl: 'cv/arc/9', publisher: 'DC Comics', issueCount: 60 }],
      },
      { bookId: 2, sourceIssueId: '32', publishDate: '2021-06-15', storylines: [] },
    ]);
    expect(result.deferredBookIds).toEqual([]);
    expect(result.bookFailures).toEqual([]);

    // The newest run (2018) is checked first and agrees within a week, so 2011 is never fetched.
    expect(calls.some((c) => c.searchParams.get('filter') === 'volume:100,issue_number:31')).toBe(false);
    expect(calls.every((c) => c.searchParams.get('api_key') === 'test-key' && c.searchParams.get('format') === 'json')).toBe(true);
  });

  it('reuses a known volume without searching again', async () => {
    const routes = catwomanRoutes();
    routes['volume/4050-200/'] = () => catwomanVolumes[1];
    const { fetchFn, calls } = fakeComicVine(routes);
    const result = await adapter(fetchFn).resolve(group, { knownSourceId: '200', knownStorylineIds: new Set(['9']), cache: new MemoryVolumeCache() });

    expect(result.kind).toBe('matched');
    expect(calls.some((c) => c.pathname.endsWith('/search/'))).toBe(false);
    expect(calls.some((c) => c.pathname.includes('story_arc'))).toBe(false);
  });

  it('fails with the checked candidates when no volume has the issue in the same year and quarter', async () => {
    const routes = catwomanRoutes();
    routes['issues/'] = () => [{ id: 1, issue_number: '31', store_date: '2021-10-20', cover_date: null }];
    const { fetchFn } = fakeComicVine(routes);
    const result = await adapter(fetchFn).resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() });

    expect(result).toMatchObject({ kind: 'failed', code: 'no_date_match' });
    if (result.kind === 'failed') {
      const checked = (result.details as { checked: { id: string; days_apart: number }[] }).checked;
      expect(checked.map((c) => [c.id, c.days_apart])).toEqual([['200', 155], ['100', 155]]);
    }
  });

  it('picks the candidate whose issue date is closest', async () => {
    const routes = catwomanRoutes();
    const verify = routes['issues/'];
    routes['issues/'] = (url) => {
      const filter = url.searchParams.get('filter')!;
      if (filter === 'volume:200,issue_number:31') return [{ id: 31, issue_number: '31', store_date: '2021-07-20', cover_date: null }];
      if (filter === 'volume:100,issue_number:31') return [{ id: 9, issue_number: '31', store_date: '2021-05-19', cover_date: null }];
      if (filter === 'volume:100') return [{ id: 9, issue_number: '31', store_date: '2021-05-19', cover_date: null }];
      return verify(url);
    };
    routes['issue/4000-9/'] = () => ({ id: 9, story_arc_credits: [] });
    const { fetchFn } = fakeComicVine(routes);
    const result = await adapter(fetchFn).resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() });

    expect(result.kind === 'matched' && result.volume.sourceId).toBe('100');
  });

  it('reports a comic whose own date disagrees with its issue instead of attaching it', async () => {
    const routes = catwomanRoutes();
    const base = routes['issues/'];
    routes['issues/'] = (url) =>
      url.searchParams.get('filter') === 'volume:200'
        ? [
            { id: 31, issue_number: '31', store_date: '2021-05-18', cover_date: null },
            { id: 32, issue_number: '32', store_date: '2022-03-01', cover_date: null },
          ]
        : base(url);
    const { fetchFn } = fakeComicVine(routes);
    const result = await adapter(fetchFn).resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() });

    expect(result.kind).toBe('matched');
    if (result.kind !== 'matched') return;
    expect(result.issues.map((i) => i.bookId)).toEqual([1]);
    expect(result.bookFailures).toEqual([
      expect.objectContaining({ bookId: 2, code: 'date_mismatch', details: expect.objectContaining({ store_date: '2022-03-01' }) }),
    ]);
  });

  it('does not match a series whose comics have no publish date', async () => {
    const { fetchFn, calls } = fakeComicVine(catwomanRoutes());
    const result = await adapter(fetchFn).resolve(
      { ...group, books: [{ bookId: 1, number: '31', publishDate: null }] },
      { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() }
    );
    expect(result).toMatchObject({ kind: 'failed', code: 'no_date' });
    expect(calls.map((c) => c.pathname)).toEqual(['/api/search/']);
  });

  it('falls back to the name filter and reports when nothing has a matching title', async () => {
    const { fetchFn, calls } = fakeComicVine({
      'search/': () => [{ id: 5, name: 'Charmed Season Nine', start_year: '2011', publisher: { name: 'Zenescope' }, count_of_issues: 25, last_issue: null, site_detail_url: null }],
      'volumes/': () => [{ id: 6, name: 'Soldiers of Fortune', start_year: '1951', publisher: { name: 'ACG' }, count_of_issues: 13, last_issue: null, site_detail_url: null }],
    });
    const result = await adapter(fetchFn).resolve(
      { series: 'Buffy Season 9', volume: null, publisher: 'Dark Horse Comics', books: [{ bookId: 1, number: '1', publishDate: '2011-09-14' }] },
      { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() }
    );

    // Search, name filter, then the issue lookup (store and cover date, ±1 month then ±1 quarter).
    expect(calls.map((c) => c.pathname)).toEqual(['/api/search/', '/api/volumes/', ...Array(4).fill('/api/issues/')]);
    expect(result).toMatchObject({ kind: 'failed', code: 'no_candidates' });
  });

  it('confirms a loose title match with the issue date', async () => {
    const buffy = { id: 42820, name: 'Buffy the Vampire Slayer Season Nine', start_year: '2011', publisher: { name: 'Dark Horse Comics' }, count_of_issues: 25, last_issue: null, site_detail_url: null };
    const { fetchFn } = fakeComicVine({
      'search/': () => [buffy],
      'issues/': () => [{ id: 7, issue_number: '1', store_date: '2011-09-14', cover_date: null }],
      'issue/4000-7/': () => ({ id: 7, story_arc_credits: [] }),
    });
    const result = await adapter(fetchFn).resolve(
      { series: 'Buffy Season 9', volume: null, publisher: 'Dark Horse Comics', books: [{ bookId: 1, number: '1', publishDate: '2011-09-14' }] },
      { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() }
    );
    expect(result.kind === 'matched' && result.volume.name).toBe('Buffy the Vampire Slayer Season Nine');
  });

  it('searches by the alias title', async () => {
    const { fetchFn, calls } = fakeComicVine({ 'search/': () => [] , 'volumes/': () => [] });
    await adapter(fetchFn).resolve(
      {
        series: 'Buffy Classic',
        volume: null,
        publisher: 'Dark Horse Comics',
        books: [{ bookId: 1, number: '1', publishDate: null }],
        alias: { alias: 'Buffy Classic', title: 'Buffy the Vampire Slayer', startYear: 1998, publisher: 'Dark Horse Comics' },
      },
      { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() }
    );
    expect(calls[0].searchParams.get('query')).toBe('Buffy the Vampire Slayer');
  });

  it('looks the issue up by number and date when search misses the run', async () => {
    const batman2016 = { id: 91273, name: 'Batman', start_year: '2016', publisher: { name: 'DC Comics' }, count_of_issues: 160, last_issue: { issue_number: '160' }, site_detail_url: 'cv/91273' };
    const { fetchFn, calls } = fakeComicVine({
      'search/': () => [{ id: 796, name: 'Batman', start_year: '1940', publisher: { name: 'DC Comics' }, count_of_issues: 713, last_issue: null, site_detail_url: null }],
      'issues/': (url) => {
        const filter = url.searchParams.get('filter')!;
        if (filter === 'volume:796,issue_number:109') return [{ id: 1, issue_number: '109', store_date: '1957-08-01', cover_date: null }];
        if (filter.startsWith('issue_number:109,store_date:2021-05-01 00:00:00|2021-07-02 23:59:59')) {
          return [
            { id: 5, issue_number: '109', store_date: '2021-04-20', cover_date: null, volume: { id: 35462, name: 'Scooby-Doo, Where Are You?' } },
            { id: 856435, issue_number: '109', store_date: '2021-06-01', cover_date: '2021-08-01', volume: { id: 91273, name: 'Batman' } },
          ];
        }
        if (filter === 'volume:91273') return [{ id: 856435, issue_number: '109', store_date: '2021-06-01', cover_date: '2021-08-01' }];
        return [];
      },
      'volume/4050-91273/': () => batman2016,
      'issue/4000-856435/': () => ({ id: 856435, story_arc_credits: [] }),
    });

    const result = await adapter(fetchFn).resolve(
      { series: 'Batman', volume: null, publisher: 'DC Comics', books: [{ bookId: 1, number: '109', publishDate: '2021-06-01' }] },
      { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() }
    );

    expect(result.kind === 'matched' && [result.volume.sourceId, result.volume.startYear]).toEqual(['91273', 2016]);
    expect(result.kind === 'matched' && result.issues.map((i) => i.sourceIssueId)).toEqual(['856435']);
    expect(calls.some((c) => c.pathname.endsWith('/volume/4050-91273/'))).toBe(true);
  });

  it('reports the issue lookup when it finds nothing either', async () => {
    const routes = catwomanRoutes();
    routes['issues/'] = (url) => {
      const filter = url.searchParams.get('filter')!;
      if (filter.startsWith('issue_number:')) return [];
      return [{ id: 1, issue_number: '31', store_date: '2019-01-01', cover_date: null }];
    };
    const { fetchFn } = fakeComicVine(routes);
    const result = await adapter(fetchFn).resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() });

    expect(result).toMatchObject({ kind: 'failed', code: 'no_date_match' });
    if (result.kind === 'failed') {
      const lookup = (result.details as { issue_lookup: { issue_number: string; tries: { field: string; window: string[] }[] } }).issue_lookup;
      // Looked up by the highest-numbered comic (#32), a month either side, then a quarter.
      expect(lookup.issue_number).toBe('32');
      expect(lookup.tries.map((t) => [t.field, ...t.window])).toEqual([
        ['store_date', '2021-05-15', '2021-07-16'],
        ['cover_date', '2021-05-15', '2021-07-16'],
        ['store_date', '2021-03-15', '2021-09-15'],
        ['cover_date', '2021-03-15', '2021-09-15'],
      ]);
    }
  });

  it('stops before going over the hourly limit for a resource', async () => {
    const { fetchFn } = fakeComicVine(catwomanRoutes());
    const error = await adapter(fetchFn, { remainingByResource: { search: 0 } })
      .resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StopRun);
    expect(error).toMatchObject({ code: 'budget_exhausted', fatal: false });
    expect((error as Error).message).toMatch(/hourly ComicVine limit for "search"/);
  });

  it('stops the batch on a rejected API key', async () => {
    const { fetchFn } = fakeComicVine({
      'search/': () => ({ status_code: 100, error: 'Invalid API Key', number_of_total_results: 0, results: [] }),
    });
    const error = await adapter(fetchFn)
      .resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StopRun);
    expect(error).toMatchObject({ code: 'invalid_api_key', fatal: true });
  });

  it('defers books once the request budget runs out', async () => {
    const { fetchFn } = fakeComicVine(catwomanRoutes());
    // search + verify + issue list + issue 31 detail = 4 (arc detail skipped: low budget).
    const result = await adapter(fetchFn, { maxRequests: 4 }).resolve(group, {
      knownSourceId: null,
      knownStorylineIds: new Set(),
      cache: new MemoryVolumeCache(),
    });

    expect(result.kind).toBe('matched');
    if (result.kind !== 'matched') return;
    expect(result.issues.map((i) => i.bookId)).toEqual([1]);
    expect(result.issues[0].storylines).toEqual([{ sourceId: '9', name: 'Fear State', siteUrl: 'cv/arc/9' }]);
    expect(result.deferredBookIds).toEqual([2]);
  });

  it('spaces requests out', async () => {
    const { fetchFn } = fakeComicVine(catwomanRoutes());
    let clock = 0;
    const waits: number[] = [];
    const cv = adapter(fetchFn, {
      minIntervalMs: 1100,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    await cv.resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache: new MemoryVolumeCache() });
    expect(waits.length).toBeGreaterThan(0);
    expect(waits.every((ms) => ms === 1100)).toBe(true);
  });
});

describe('ComicVineAdapter with Stuart\'s stored volumes', () => {
  const stored = {
    sourceId: '200',
    name: 'Catwoman',
    startYear: 2018,
    publisher: 'DC Comics',
    countOfIssues: 70,
    siteUrl: 'cv/200',
    firstIssueNumber: '1',
    lastIssueNumber: '70',
    lastIssueDate: '2024-01-01',
    isOngoing: false,
    detailsSyncedAt: '2024-02-01T00:00:00Z',
    issuesSyncedAt: '2024-02-01T00:00:00Z',
  };
  const storedIssues = () => [
    { sourceIssueId: '31', issueNumber: '31', storeDate: '2021-05-18', coverDate: '2021-07-01', storylines: [{ sourceId: '9', name: 'Fear State' }] },
    { sourceIssueId: '32', issueNumber: '32', storeDate: '2021-06-15', coverDate: '2021-08-01', storylines: null },
  ];

  it('matches from the store without asking ComicVine, fetching only missing story arcs', async () => {
    const { fetchFn, calls } = fakeComicVine(catwomanRoutes());
    const cache = new MemoryVolumeCache([stored], { '200': storedIssues() });
    const cv = adapter(fetchFn);

    const result = await cv.resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache });

    expect(result.kind === 'matched' && result.volume.sourceId).toBe('200');
    if (result.kind !== 'matched') return;
    expect(result.issues.map((i) => [i.bookId, i.sourceIssueId, i.storylines.map((s) => s.name)])).toEqual([
      [1, '31', ['Fear State']],
      [2, '32', []],
    ]);
    // Only #32's arcs were unknown.
    expect(calls.map((c) => c.pathname)).toEqual(['/api/issue/4000-32/']);
    // Its (empty) arc list is now stored too, and the finished run's details weren't refetched.
    expect((await cache.issues('200'))!.find((i) => i.sourceIssueId === '32')!.storylines).toEqual([]);
    expect(cache.saved.at(-1)).toMatchObject({ detailsSynced: false, issues: undefined });
    expect(cv.requestCounts()).toEqual({ issue: 1, cache_hits: 1 });
  });

  it('verifies a stored volume with one issue lookup when its issues were never stored', async () => {
    const { fetchFn, calls } = fakeComicVine(catwomanRoutes());
    const cache = new MemoryVolumeCache([{ ...stored, issuesSyncedAt: null }]);

    const result = await adapter(fetchFn).resolve(group, { knownSourceId: null, knownStorylineIds: new Set(['9']), cache });

    expect(result.kind === 'matched' && result.volume.sourceId).toBe('200');
    expect(calls.map((c) => `${c.pathname} ${c.searchParams.get('filter') ?? ''}`.trim())).toEqual([
      '/api/issues/ volume:200,issue_number:31',
      '/api/issues/ volume:200',
      '/api/issue/4000-31/',
      '/api/issue/4000-32/',
    ]);
    // The issue list is now stored.
    expect(cache.saved.at(-1)!.issues!.map((i) => i.issueNumber)).toEqual(['31', '32', '70']);
  });

  it('refreshes an ongoing run whose stored details are over a month old', async () => {
    const routes = catwomanRoutes();
    routes['volume/4050-200/'] = () => catwomanVolumes[1];
    const { fetchFn, calls } = fakeComicVine(routes);
    const cache = new MemoryVolumeCache(
      [{ ...stored, isOngoing: true, detailsSyncedAt: '2026-09-01T00:00:00Z' }],
      { '200': storedIssues() }
    );

    await adapter(fetchFn).resolve(group, { knownSourceId: null, knownStorylineIds: new Set(['9']), cache });

    expect(calls[0].pathname).toBe('/api/volume/4050-200/');
    expect(cache.saved.at(-1)).toMatchObject({ detailsSynced: true });
  });

  it('refetches an ongoing run\'s issue list for a number it doesn\'t have yet', async () => {
    const { fetchFn, calls } = fakeComicVine(catwomanRoutes());
    const cache = new MemoryVolumeCache(
      [{ ...stored, isOngoing: true, detailsSyncedAt: '2026-11-01T00:00:00Z' }],
      { '200': storedIssues().slice(0, 1) }
    );

    const result = await adapter(fetchFn).resolve(group, { knownSourceId: null, knownStorylineIds: new Set(['9']), cache });

    expect(result.kind === 'matched' && result.issues.map((i) => i.sourceIssueId)).toEqual(['31', '32']);
    expect(calls.some((c) => c.searchParams.get('filter') === 'volume:200')).toBe(true);
    // Arcs already stored for #31 survive the refresh.
    expect((await cache.issues('200'))!.find((i) => i.sourceIssueId === '31')!.storylines).toEqual([{ sourceId: '9', name: 'Fear State' }]);
  });

  it('falls back to ComicVine search when no stored volume fits the date', async () => {
    const { fetchFn, calls } = fakeComicVine(catwomanRoutes());
    const cache = new MemoryVolumeCache(
      [{ ...stored, sourceId: '100', startYear: 2011, lastIssueNumber: '52' }],
      { '100': [{ sourceIssueId: 'x', issueNumber: '31', storeDate: '2014-05-01', coverDate: null, storylines: [] }] }
    );

    const result = await adapter(fetchFn).resolve(group, { knownSourceId: null, knownStorylineIds: new Set(), cache });

    expect(result.kind === 'matched' && result.volume.sourceId).toBe('200');
    expect(calls[0].pathname).toBe('/api/search/');
    expect(cache.volumes.map((v) => v.sourceId).sort()).toEqual(['100', '200']);
  });
});

describe('ComicVineAdapter review fixes', () => {
  const cvVolume = (id: number, name: string, year: string) => ({
    id, name, start_year: year, publisher: { name: 'Marvel' }, count_of_issues: 12,
    first_issue: { issue_number: '1' }, last_issue: { issue_number: '12' }, site_detail_url: `cv/${id}`,
  });
  const cachedVolume = (overrides: Record<string, unknown> = {}) => ({
    sourceId: '1', name: 'Star Wars: Jedi Knights', startYear: 2025, publisher: 'Marvel', countOfIssues: 12, siteUrl: null,
    firstIssueNumber: '1', lastIssueNumber: '12', lastIssueDate: '2026-11-04', isOngoing: true as boolean | null,
    detailsSyncedAt: '2026-11-01T00:00:00Z', issuesSyncedAt: '2026-11-01T00:00:00Z', ...overrides,
  });
  const cachedIssue = (id: string, number: string, date: string, storylines: { sourceId: string; name: string }[] | null = [{ sourceId: '9', name: 'Arc' }]) =>
    ({ sourceIssueId: id, issueNumber: number, storeDate: date, coverDate: null, storylines });
  const cvIssue = (id: number, number: string, date: string) => ({ id, issue_number: number, store_date: date, cover_date: null });
  const comic = (series: string, number: string, publishDate: string | null): BookGroup =>
    ({ series, volume: null, publisher: 'Marvel', books: [{ bookId: 1, number, publishDate }] });
  const context = (cache = new MemoryVolumeCache(), knownSourceId: string | null = null) =>
    ({ knownSourceId, knownStorylineIds: new Set(['9']), cache });
  const filterOf = (url: URL) => url.searchParams.get('filter') ?? '';

  const jediIssue = { ...cvIssue(19, '9', '2025-11-19'), volume: { id: 1, name: 'Star Wars: Jedi Knights' } };
  const lookupRoutes = (searchResult: unknown[]): Record<string, Route> => ({
    'search/': () => searchResult,
    'issues/': (url) => {
      const filter = filterOf(url);
      if (filter.startsWith('issue_number:9,store_date')) return [jediIssue];
      if (filter === 'volume:1') return [jediIssue];
      if (filter.startsWith('volume:2')) return [cvIssue(29, '9', '2026-01-14')];
      return [];
    },
    'volume/4050-1/': () => cvVolume(1, 'Star Wars: Jedi Knights', '2025'),
    'issue/': () => ({ story_arc_credits: [] }),
  });

  it('does not look up a similar title when the exact title fits but its date does not', async () => {
    const { fetchFn } = fakeComicVine(lookupRoutes([cvVolume(2, 'Star Wars', '2025')]));
    const result = await adapter(fetchFn).resolve(comic('Star Wars', '9', '2025-12-08'), context());
    expect(result).toMatchObject({ kind: 'failed', code: 'no_date_match', details: { issue_lookup: { loose_allowed: false } } });
  });

  it('still looks up a similar title when exact titles are from another publisher', async () => {
    const other = { ...cvVolume(2, 'Star Wars', '2025'), publisher: { name: 'Dark Horse Comics' } };
    const { fetchFn } = fakeComicVine(lookupRoutes([other]));
    const result = await adapter(fetchFn).resolve(comic('Star Wars', '9', '2025-12-08'), context());
    expect(result).toMatchObject({ kind: 'matched', volume: { sourceId: '1' } });
  });

  it('prefers an exact title in a wider window over a closer similar one', async () => {
    const routes = lookupRoutes([]);
    routes['issues/'] = (url) => {
      const filter = filterOf(url);
      if (filter.startsWith('issue_number:9,store_date:2025-11')) return [jediIssue];
      if (filter.startsWith('issue_number:9,store_date')) return [jediIssue, { ...cvIssue(29, '9', '2025-10-01'), volume: { id: 2, name: 'Star Wars' } }];
      if (filter === 'volume:2') return [cvIssue(29, '9', '2025-10-01')];
      return [];
    };
    routes['volume/4050-2/'] = () => cvVolume(2, 'Star Wars', '2025');
    const { fetchFn } = fakeComicVine(routes);
    const result = await adapter(fetchFn).resolve(comic('Star Wars', '9', '2025-12-08'), context());
    expect(result).toMatchObject({ kind: 'matched', volume: { sourceId: '2' } });
  });

  it('searches for the exact title when the store only has a similar one', async () => {
    const { fetchFn, calls } = fakeComicVine({
      'search/': () => [cvVolume(2, 'Star Wars', '2025')],
      'issues/': (url) => (filterOf(url).startsWith('volume:2') ? [cvIssue(29, '9', '2025-12-10')] : []),
      'issue/': () => ({ story_arc_credits: [] }),
    });
    const cache = new MemoryVolumeCache([cachedVolume()], { '1': [cachedIssue('19', '9', '2025-11-19')] });
    const result = await adapter(fetchFn).resolve(comic('Star Wars', '9', '2025-12-08'), context(cache));
    expect(calls[0].pathname).toBe('/api/search/');
    expect(result).toMatchObject({ kind: 'matched', volume: { sourceId: '2' } });
  });

  const batman = { name: 'Batman', lastIssueDate: '2026-07-01' };
  const batmanIssues = [cachedIssue('11', '1', '2025-09-03'), cachedIssue('20', '10', '2026-07-01')];

  it('refetches the issue list before calling an ongoing run finished', async () => {
    const { fetchFn } = fakeComicVine({
      'issues/': () => [cvIssue(11, '1', '2025-09-03'), cvIssue(20, '10', '2026-07-01'), cvIssue(24, '14', '2026-11-04')],
    });
    const cache = new MemoryVolumeCache([cachedVolume(batman)], { '1': batmanIssues });
    const result = await adapter(fetchFn).resolve(comic('Batman', '1', '2025-09-03'), context(cache, '1'));
    expect(result).toMatchObject({ kind: 'matched', volume: { isOngoing: true, lastIssueDate: '2026-11-04' } });
  });

  it('marks a run finished once a fresh list confirms it', async () => {
    const { fetchFn } = fakeComicVine({ 'issues/': () => [cvIssue(11, '1', '2025-09-03'), cvIssue(20, '10', '2026-07-01')] });
    const cache = new MemoryVolumeCache([cachedVolume(batman)], { '1': batmanIssues });
    const result = await adapter(fetchFn).resolve(comic('Batman', '1', '2025-09-03'), context(cache, '1'));
    expect(result).toMatchObject({ kind: 'matched', volume: { isOngoing: false } });
  });

  it('refetches a finished run for a newer comic, but not for an older missing number', async () => {
    const routes: Record<string, Route> = {
      'issues/': () => [cvIssue(11, '1', '2025-09-03'), cvIssue(20, '10', '2026-07-01'), cvIssue(24, '14', '2026-11-04')],
      'issue/': () => ({ story_arc_credits: [] }),
    };
    const finished = () => new MemoryVolumeCache([cachedVolume({ ...batman, isOngoing: false })], { '1': batmanIssues });

    const newer = fakeComicVine(routes);
    const result = await adapter(newer.fetchFn).resolve(comic('Batman', '14', '2026-11-04'), context(finished(), '1'));
    expect(result).toMatchObject({ kind: 'matched', volume: { isOngoing: true }, issues: [{ sourceIssueId: '24' }] });

    const older = fakeComicVine(routes);
    await adapter(older.fetchFn).resolve(comic('Batman', '5', '2026-01-07'), context(finished(), '1'));
    expect(older.calls).toEqual([]);
  });

  const failingPageTwo = (): Record<string, Route> => ({
    'volume/4050-1/': () => cvVolume(1, 'Batman', '2016'),
    'issues/': (url) =>
      url.searchParams.get('offset') === '100'
        ? { status_code: 103, error: 'error', number_of_total_results: 0, results: [] }
        : {
            status_code: 1, error: 'OK', number_of_total_results: 150,
            results: Array.from({ length: 100 }, (_, i) => cvIssue(i + 1, String(i + 1), '2016-06-01')),
          },
  });

  it('stores nothing when part of an issue list fails', async () => {
    const { fetchFn } = fakeComicVine(failingPageTwo());
    const cache = new MemoryVolumeCache();
    const result = await adapter(fetchFn).resolve(comic('Batman', '140', '2026-11-04'), context(cache, '1'));
    expect(result).toMatchObject({ kind: 'failed', code: 'issue_list_error' });
    expect(cache.saved).toEqual([]);
  });

  it('keeps the stored list and ongoing state when a refetch fails', async () => {
    const { fetchFn } = fakeComicVine(failingPageTwo());
    const cache = new MemoryVolumeCache([cachedVolume(batman)], { '1': batmanIssues });
    const result = await adapter(fetchFn).resolve(comic('Batman', '1', '2025-09-03'), context(cache, '1'));
    expect(result).toMatchObject({ kind: 'matched', volume: { isOngoing: true }, issues: [{ sourceIssueId: '11' }] });
    expect(await cache.issues('1')).toHaveLength(2);
  });

  it('refetches release dates when a comic disagrees with the stored one', async () => {
    const { fetchFn } = fakeComicVine({ 'issues/': () => [cvIssue(20, '10', '2027-02-10')] });
    const cache = new MemoryVolumeCache(
      [cachedVolume({ ...batman, lastIssueDate: '2026-11-18' })],
      { '1': [cachedIssue('20', '10', '2026-11-18')] }
    );
    const result = await adapter(fetchFn).resolve(comic('Batman', '10', '2027-02-10'), context(cache, '1'));
    expect(result).toMatchObject({ kind: 'matched', bookFailures: [], issues: [{ sourceIssueId: '20' }], volume: { lastIssueDate: '2027-02-10' } });
  });

  it('asks again for story arcs when none were stored, and does not store a failed answer', async () => {
    const cacheWith = (arcs: [] | null) =>
      new MemoryVolumeCache([cachedVolume({ ...batman, isOngoing: false })], { '1': [cachedIssue('20', '10', '2026-07-01', arcs)] });
    const found = fakeComicVine({ 'issue/': () => ({ story_arc_credits: [{ id: 9, name: 'Arc' }] }) });
    const result = await adapter(found.fetchFn).resolve(comic('Batman', '10', '2026-07-01'), context(cacheWith([]), '1'));
    expect(result).toMatchObject({ kind: 'matched', issues: [{ storylines: [{ name: 'Arc' }] }] });

    const failing = fakeComicVine({ 'issue/': () => ({ status_code: 101, error: 'Object Not Found', number_of_total_results: 0, results: [] }) });
    const cache = cacheWith(null);
    await adapter(failing.fetchFn).resolve(comic('Batman', '10', '2026-07-01'), context(cache, '1'));
    expect((await cache.issues('1'))![0].storylines).toBeNull();
  });
});
