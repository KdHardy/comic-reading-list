import { searchBooks, type SearchResult } from './openLibrary.ts';

interface Provider {
  name: string;
  /** Kept under the provider's own limit, for everyone using the app together. */
  perMinute: number;
  search: (query: string) => Promise<SearchResult[]>;
}

// One entry per type that can be searched.
const PROVIDERS: Record<string, Provider> = {
  book: { name: 'openlibrary', perMinute: 30, search: searchBooks },
};

export interface Dependencies {
  isSecretValid: (secret: string) => Promise<boolean>;
  /** Counts one search; false when the provider's allowance is used up. */
  takeSearch: (provider: string, perMinute: number) => Promise<boolean>;
  providers?: Record<string, Provider>;
}

const MAX_QUERY_LENGTH = 200;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-app-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

export async function handleSearch(
  request: Request,
  { isSecretValid, takeSearch, providers = PROVIDERS }: Dependencies
): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);

  try {
    const secret = request.headers.get('x-app-secret');
    if (!secret || !(await isSecretValid(secret))) return json({ error: 'unauthorized' }, 401);

    const body = (await request.json().catch(() => null)) as { type?: unknown; query?: unknown } | null;
    const provider =
      typeof body?.type === 'string' && Object.hasOwn(providers, body.type) ? providers[body.type] : null;
    if (!provider) return json({ error: "This type can't be searched yet." }, 400);
    const query = typeof body?.query === 'string' ? body.query.trim() : '';
    if (!query) return json({ error: 'Type something to search for.' }, 400);
    if (query.length > MAX_QUERY_LENGTH) return json({ error: 'That search is too long.' }, 400);

    if (!(await takeSearch(provider.name, provider.perMinute))) {
      return json({ error: 'Too many searches. Wait a minute and try again.' }, 429);
    }
    return json({ results: await provider.search(query) });
  } catch (error) {
    console.error('media-search failed', error);
    return json({ error: "The search service isn't answering. Try again, or enter it yourself." }, 502);
  }
}
