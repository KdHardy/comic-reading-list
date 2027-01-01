// Book search through Open Library (https://openlibrary.org/dev/docs/api/search). No key needed.

/** One search result, in the form `add_item_to_list` takes. */
export interface SearchResult {
  media_type: string;
  title: string;
  creator: string | null;
  release_year: number | null;
  url: string;
  cover_url: string | null;
  identifiers: { source: string; source_id: string }[];
}

interface OpenLibraryDoc {
  key?: string;
  title?: string;
  author_name?: string[];
  first_publish_year?: number;
  cover_i?: number;
}

const MAX_RESULTS = 12;
// Anthologies can credit dozens of people.
const MAX_AUTHORS = 3;
const TIMEOUT_MS = 10_000;

/** Open Library can credit one person twice, under separate author records. */
function authors(names: string[] = []): string | null {
  const unique = new Map(names.map((name) => [name.trim().toLowerCase(), name.trim()]));
  unique.delete('');
  return [...unique.values()].slice(0, MAX_AUTHORS).join(', ') || null;
}

export async function searchBooks(query: string, fetchFn: typeof fetch = fetch): Promise<SearchResult[]> {
  const params = new URLSearchParams({
    q: query,
    limit: String(MAX_RESULTS),
    fields: 'key,title,author_name,first_publish_year,cover_i',
  });
  const response = await fetchFn(`https://openlibrary.org/search.json?${params}`, {
    headers: { 'User-Agent': 'MediaLists/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Open Library answered ${response.status}`);
  const { docs = [] } = (await response.json()) as { docs?: OpenLibraryDoc[] };

  return docs.flatMap((doc) => {
    const workId = doc.key?.match(/^\/works\/(OL\d+W)$/)?.[1];
    if (!workId || !doc.title) return [];
    return [
      {
        media_type: 'book',
        title: doc.title,
        creator: authors(doc.author_name),
        release_year: doc.first_publish_year ?? null,
        url: `https://openlibrary.org/works/${workId}`,
        cover_url: doc.cover_i && doc.cover_i > 0 ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : null,
        identifiers: [{ source: 'openlibrary', source_id: workId }],
      },
    ];
  });
}
