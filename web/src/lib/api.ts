import { supabase, WRITE_SECRET } from './supabaseClient';
import { isContentEntry, withNotes } from './listItem';
import { blobToBase64 } from './thumbnailCache';
import {
  type ListEntry,
  type ListSnapshot,
  type ItemStatus,
  type ListType,
  type LocationOption,
  type MediaType,
  type NewItem,
  type Note,
  type PullListIssue,
  type PullListSeriesMeta,
  type PullListStatus,
  type ReadingListSummary,
  type SeriesKey,
  type StuartScanError,
  type TitleArtCrop,
} from './types';

const BOOK_FIELDS = `
  book_id, publisher, series, volume, number, event, publish_date,
  thumbnail, thumbnail_mime, thumbnail_cached_at,
  location1_id, location2_id, location3_id, completed, completed_date, owned
`;

const NOTE_FIELDS = 'note_id, note_text, created_at';

const MEDIA_ITEM_FIELDS = `
  item_id, media_type, kind, title, creator, url, release_date, release_year, cover_url,
  status, progress_percent, progress_note, completed_date, location1_id, location2_id, owned
`;

export async function fetchLists(): Promise<ReadingListSummary[]> {
  const { data, error } = await supabase
    .from('reading_list')
    .select('list_id, list_name, completed, created_date, completed_date, list_type, is_ranked')
    .order('created_date', { ascending: true });

  if (error) throw error;
  return data ?? [];
}

const PAGE_SIZE = 1000;

// Supabase caps each response at 1000 rows, so page through collection-wide reads.
async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

export async function fetchHistoricReadingData(): Promise<{
  listBookCounts: number[];
  completedDates: string[];
}> {
  const [bookEntries, completedBooks] = await Promise.all([
    fetchAllPages<{ list_id: number }>((from, to) =>
      supabase
        .from('list_entry')
        .select('list_id')
        .neq('entry_type', 'divider')
        .order('entry_id', { ascending: true })
        .range(from, to)
    ),
    fetchAllPages<{ completed_date: string }>((from, to) =>
      supabase
        .from('book')
        .select('completed_date')
        .eq('completed', true)
        .not('completed_date', 'is', null)
        .order('book_id', { ascending: true })
        .range(from, to)
    ),
  ]);

  const countsByList = new Map<number, number>();
  for (const { list_id } of bookEntries) {
    countsByList.set(list_id, (countsByList.get(list_id) ?? 0) + 1);
  }

  return {
    listBookCounts: [...countsByList.values()],
    completedDates: completedBooks.map((book) => book.completed_date),
  };
}

export async function fetchLocations(): Promise<LocationOption[]> {
  const { data, error } = await supabase
    .from('location')
    .select('location_id, location_name, media_type')
    .order('location_id', { ascending: true });

  if (error) throw error;
  return data ?? [];
}

function oldestFirst(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
}

export async function fetchListDetail(
  listId: number
): Promise<{ list: ReadingListSummary; entries: ListEntry[] }> {
  const [{ data: list, error: listError }, { data: entries, error: entriesError }] = await Promise.all([
    supabase.from('reading_list').select('*').eq('list_id', listId).single(),
    supabase
      .from('list_entry')
      .select(
        `entry_id, list_id, entry_type, book_id, item_id, divider_name, read_order,
        book:book_id(${BOOK_FIELDS}, notes:note(book_id, ${NOTE_FIELDS})),
        item:item_id(${MEDIA_ITEM_FIELDS}, notes:note(item_id, ${NOTE_FIELDS}))`
      )
      .eq('list_id', listId)
      .order('read_order', { ascending: true })
      .order('entry_id', { ascending: true }),
  ]);

  if (listError) throw listError;
  if (entriesError) throw entriesError;

  return {
    list: list as ReadingListSummary,
    entries: ((entries ?? []) as unknown as ListEntry[]).map((entry) =>
      isContentEntry(entry) ? withNotes(entry, oldestFirst) : entry
    ),
  };
}

export async function createList(listName: string, listType: ListType): Promise<number> {
  const { data, error } = await supabase.rpc('create_list', {
    p_secret: WRITE_SECRET,
    p_list_name: listName,
    p_list_type: listType,
  });
  if (error) throw error;
  return data as number;
}

export async function updateListTitle(listId: number, newTitle: string): Promise<void> {
  const { error } = await supabase.rpc('update_list_title', {
    p_secret: WRITE_SECRET,
    p_list_id: listId,
    p_new_title: newTitle,
  });
  if (error) throw error;
}

export async function setBookCompleted(bookId: number, completed: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_book_completed', {
    p_secret: WRITE_SECRET,
    p_book_id: bookId,
    p_completed: completed,
  });
  if (error) throw error;
}

export async function setBookLocation(bookId: number, slot: 1 | 2 | 3, locationId: number | null): Promise<void> {
  const { error } = await supabase.rpc('set_book_location', {
    p_secret: WRITE_SECRET,
    p_book_id: bookId,
    p_slot: slot,
    p_location_id: locationId,
  });
  if (error) throw error;
}

export async function setBookOwned(bookId: number, owned: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_book_owned', {
    p_secret: WRITE_SECRET,
    p_book_id: bookId,
    p_owned: owned,
  });
  if (error) throw error;
}

export async function setItemOwned(itemId: number, owned: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_item_owned', {
    p_secret: WRITE_SECRET,
    p_item_id: itemId,
    p_owned: owned,
  });
  if (error) throw error;
}

/** Look items up through the media-search Edge Function. Errors carry a message fit to show. */
export async function searchMedia(type: MediaType, query: string): Promise<NewItem[]> {
  const { data, error } = await supabase.functions.invoke('media-search', {
    body: { type, query },
    headers: { 'x-app-secret': WRITE_SECRET },
  });
  if (error) {
    const response = (error as { context?: unknown }).context;
    const body = response instanceof Response ? await response.json().catch(() => null) : null;
    throw new Error(body?.error ?? "Search isn't available right now. You can still enter it yourself.");
  }
  return data.results;
}

export async function addItemToList(listId: number, item: NewItem): Promise<{ already_on_list: boolean }> {
  const { data, error } = await supabase.rpc('add_item_to_list', {
    p_secret: WRITE_SECRET,
    p_list_id: listId,
    p_item: item,
  });
  if (error) throw error;
  return data;
}

export async function setItemStatus(itemId: number, status: ItemStatus): Promise<void> {
  const { error } = await supabase.rpc('set_item_status', {
    p_secret: WRITE_SECRET,
    p_item_id: itemId,
    p_status: status,
  });
  if (error) throw error;
}

export async function setItemLocation(itemId: number, slot: 1 | 2, locationId: number | null): Promise<void> {
  const { error } = await supabase.rpc('set_item_location', {
    p_secret: WRITE_SECRET,
    p_item_id: itemId,
    p_slot: slot,
    p_location_id: locationId,
  });
  if (error) throw error;
}

export async function deleteListEntry(listId: number, entryId: number): Promise<void> {
  const { error } = await supabase.rpc('delete_list_entry_v2', {
    p_secret: WRITE_SECRET,
    p_list_id: listId,
    p_entry_id: entryId,
  });
  if (error) throw error;
}

export async function createSectionDivider(
  listId: number,
  dividerName: string,
  beforeEntryId: number | null = null
): Promise<number> {
  const { data, error } = await supabase.rpc('create_section_divider_v2', {
    p_secret: WRITE_SECRET,
    p_list_id: listId,
    p_divider_name: dividerName,
    p_before_entry_id: beforeEntryId,
  });
  if (error) throw error;
  return Number(data);
}

export async function updateSectionDivider(entryId: number, dividerName: string): Promise<void> {
  const { error } = await supabase.rpc('update_section_divider_v2', {
    p_secret: WRITE_SECRET,
    p_divider_id: entryId,
    p_divider_name: dividerName,
  });
  if (error) throw error;
}

export async function reorderListEntries(listId: number, entryIdsInOrder: number[]): Promise<void> {
  const { error } = await supabase.rpc('reorder_list_entries_v2', {
    p_secret: WRITE_SECRET,
    p_list_id: listId,
    p_entry_ids: entryIdsInOrder,
  });
  if (error) throw error;
}

export async function revertList(listId: number, snapshot: ListSnapshot): Promise<void> {
  const { error } = await supabase.rpc('revert_list_entries_v2', {
    p_secret: WRITE_SECRET,
    p_list_id: listId,
    p_snapshot: snapshot,
  });
  if (error) throw error;
}

export async function addNote(bookId: number, noteText: string): Promise<Note> {
  const { data, error } = await supabase.rpc('add_note', {
    p_secret: WRITE_SECRET,
    p_book_id: bookId,
    p_note_text: noteText,
  });
  if (error) throw error;
  return {
    note_id: data as number,
    book_id: bookId,
    note_text: noteText.trim(),
    created_at: new Date().toISOString(),
  };
}

export async function addItemNote(itemId: number, noteText: string): Promise<Note> {
  const { data, error } = await supabase.rpc('add_item_note', {
    p_secret: WRITE_SECRET,
    p_item_id: itemId,
    p_note_text: noteText,
  });
  if (error) throw error;
  return {
    note_id: data as number,
    item_id: itemId,
    note_text: noteText.trim(),
    created_at: new Date().toISOString(),
  };
}

export async function updateNote(noteId: number, noteText: string): Promise<void> {
  const { error } = await supabase.rpc('update_note', {
    p_secret: WRITE_SECRET,
    p_note_id: noteId,
    p_note_text: noteText,
  });
  if (error) throw error;
}

export async function deleteNote(noteId: number): Promise<void> {
  const { error } = await supabase.rpc('delete_note', {
    p_secret: WRITE_SECRET,
    p_note_id: noteId,
  });
  if (error) throw error;
}

export async function fetchBookThumbnail(
  bookId: number
): Promise<{ mime: string; data: string } | null> {
  const { data, error } = await supabase
    .from('book')
    .select('thumbnail_data, thumbnail_mime')
    .eq('book_id', bookId)
    .single();

  if (error) throw error;
  if (!data?.thumbnail_data) return null;

  return {
    mime: data.thumbnail_mime ?? 'image/jpeg',
    data: data.thumbnail_data as string,
  };
}

export async function saveBookThumbnail(bookId: number, blob: Blob): Promise<void> {
  const base64 = await blobToBase64(blob);
  const { error } = await supabase.rpc('save_book_thumbnail', {
    p_secret: WRITE_SECRET,
    p_book_id: bookId,
    p_thumbnail_data: base64,
    p_thumbnail_mime: blob.type || 'image/jpeg',
  });
  if (error) throw error;
}

const PULL_LIST_ISSUE_FIELDS = `
  book_id, publisher, series, volume, number, publish_date,
  thumbnail, thumbnail_cached_at, completed,
  series_volume:series_volume_id(series_volume_id, name, start_year, publisher, count_of_issues, is_ongoing, site_url)
`;

/** Every book on any list (once per list it appears on), for rolling up into series. */
export async function fetchPullListIssues(): Promise<PullListIssue[]> {
  const entries = await fetchAllPages<{ book: PullListIssue | null }>((from, to) =>
    supabase
      .from('list_entry')
      .select(`book:book_id(${PULL_LIST_ISSUE_FIELDS})`)
      .eq('entry_type', 'book')
      .order('entry_id', { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: { book: PullListIssue | null }[] | null; error: unknown }>
  );
  return entries.flatMap((entry) => (entry.book ? [entry.book] : []));
}

export async function fetchPullListSeriesMeta(): Promise<PullListSeriesMeta[]> {
  return fetchAllPages<PullListSeriesMeta>((from, to) =>
    supabase
      .from('pull_list_series')
      .select(
        'series, volume, publisher, family, status, sort_order, title_art_book_id, title_art_x, title_art_y, title_art_w, title_art_h'
      )
      .order('pull_list_series_id', { ascending: true })
      .range(from, to)
  );
}

function seriesKeyParams(key: SeriesKey) {
  return { p_series: key.series, p_volume: key.volume, p_publisher: key.publisher };
}

export async function setPullListSeriesStatus(key: SeriesKey, status: PullListStatus | null): Promise<void> {
  const { error } = await supabase.rpc('set_pull_list_series_status', {
    p_secret: WRITE_SECRET,
    ...seriesKeyParams(key),
    p_status: status,
  });
  if (error) throw error;
}

export async function setPullListSeriesFamily(key: SeriesKey, family: string | null): Promise<void> {
  const { error } = await supabase.rpc('set_pull_list_series_family', {
    p_secret: WRITE_SECRET,
    ...seriesKeyParams(key),
    p_family: family,
  });
  if (error) throw error;
}

/** Pass `bookId = null` to go back to the default title art. */
export async function setPullListSeriesTitleArt(
  key: SeriesKey,
  bookId: number | null,
  crop: TitleArtCrop | null
): Promise<void> {
  const { error } = await supabase.rpc('set_pull_list_series_title_art', {
    p_secret: WRITE_SECRET,
    ...seriesKeyParams(key),
    p_book_id: bookId,
    p_x: crop?.x ?? null,
    p_y: crop?.y ?? null,
    p_w: crop?.w ?? null,
    p_h: crop?.h ?? null,
  });
  if (error) throw error;
}

export async function reorderPullListSeries(keysInOrder: SeriesKey[]): Promise<void> {
  const { error } = await supabase.rpc('reorder_pull_list_series', {
    p_secret: WRITE_SECRET,
    p_series_keys: keysInOrder.map(({ series, volume, publisher }) => ({ series, volume, publisher })),
  });
  if (error) throw error;
}

/** Stuart scan failures that haven't been resolved by a later match. */
export async function fetchOpenStuartErrors(): Promise<StuartScanError[]> {
  const { data, error } = await supabase
    .from('stuart_scan_error')
    .select('error_id, book_id, series, volume, publisher, number, adapter, code, message, details, created_at')
    .is('cleared_at', null)
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as StuartScanError[];
}
