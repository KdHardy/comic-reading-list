import { describe, expect, it, vi } from 'vitest';
import { handleSearch, type Dependencies } from './handler.ts';
import { searchBooks } from './openLibrary.ts';

const answer = (body: unknown, status = 200) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('searchBooks', () => {
  it('turns Open Library works into items', async () => {
    const fetchFn = answer({
      docs: [
        { key: '/works/OL17860744W', title: 'The Overstory', author_name: ['Richard Powers', 'Richard Powers '], first_publish_year: 2018, cover_i: 8 },
        { key: '/works/OL2W', title: 'Anthology', author_name: ['A', 'B', 'C', 'D'], cover_i: -1 },
        { key: '/works/OL3W', title: 'Anonymous' },
        { key: '/authors/OL4A', title: 'Not a work' },
        { key: '/works/OL5W' },
      ],
    });
    const results = await searchBooks('the overstory & more', fetchFn);

    expect(String(vi.mocked(fetchFn).mock.calls[0][0])).toContain('q=the+overstory+%26+more');
    expect(results).toHaveLength(3);
    expect(results[0]).toEqual({
      media_type: 'book',
      title: 'The Overstory',
      creator: 'Richard Powers',
      release_year: 2018,
      url: 'https://openlibrary.org/works/OL17860744W',
      cover_url: 'https://covers.openlibrary.org/b/id/8-M.jpg',
      identifiers: [{ source: 'openlibrary', source_id: 'OL17860744W' }],
    });
    expect(results[1]).toMatchObject({ creator: 'A, B, C', release_year: null, cover_url: null });
    expect(results[2].creator).toBeNull();
  });

  it('fails when Open Library does', async () => {
    await expect(searchBooks('x', answer({}, 503))).rejects.toThrow('503');
  });
});

describe('handleSearch', () => {
  const search = vi.fn().mockResolvedValue([]);
  const deps = (changes: Partial<Dependencies> = {}): Dependencies => ({
    isSecretValid: async (secret) => secret === 'right',
    takeSearch: async () => true,
    providers: { book: { name: 'openlibrary', perMinute: 30, search } },
    ...changes,
  });
  const ask = (body: unknown, secret = 'right') =>
    new Request('https://x.test', { method: 'POST', headers: { 'x-app-secret': secret }, body: JSON.stringify(body) });

  it('searches for the trimmed text', async () => {
    const response = await handleSearch(ask({ type: 'book', query: ' dune ' }), deps());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ results: [] });
    expect(search).toHaveBeenCalledWith('dune');
  });

  it('refuses before reaching the provider', async () => {
    search.mockClear();
    const status = async (request: Request, changes?: Partial<Dependencies>) =>
      (await handleSearch(request, deps(changes))).status;
    expect(await status(ask({ type: 'book', query: 'x' }, 'wrong'))).toBe(401);
    expect(await status(ask({ type: 'movie', query: 'x' }))).toBe(400);
    expect(await status(ask({ type: 'constructor', query: 'x' }))).toBe(400);
    expect(await status(ask({ type: 'book', query: ' ' }))).toBe(400);
    expect(await status(ask({ type: 'book', query: 'x'.repeat(201) }))).toBe(400);
    expect(await status(ask({ type: 'book', query: 'x' }), { takeSearch: async () => false })).toBe(429);
    expect(search).not.toHaveBeenCalled();
  });

  it('answers the browser preflight, and hides provider errors', async () => {
    const preflight = await handleSearch(new Request('https://x.test', { method: 'OPTIONS' }), deps());
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('x-app-secret');

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    search.mockRejectedValueOnce(new Error('internal detail'));
    const response = await handleSearch(ask({ type: 'book', query: 'x' }), deps());
    expect(response.status).toBe(502);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await response.text()).not.toContain('internal detail');
    log.mockRestore();
  });
});
