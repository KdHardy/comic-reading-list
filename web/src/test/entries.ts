import type { Book, BookListEntry, ItemListEntry, MediaItem } from '../lib/types';

export function comicEntry(entryId: number, book: Partial<Book> = {}): BookListEntry {
  const bookId = book.book_id ?? entryId;
  return {
    entry_id: entryId,
    list_id: 1,
    entry_type: 'book',
    book_id: bookId,
    divider_name: null,
    read_order: entryId * 10,
    book: {
      book_id: bookId,
      publisher: 'Marvel',
      series: 'Daredevil',
      volume: '1',
      number: '1',
      event: null,
      publish_date: '2024-03-01',
      thumbnail: null,
      thumbnail_mime: null,
      thumbnail_cached_at: null,
      location1_id: null,
      location2_id: null,
      location3_id: null,
      completed: false,
      completed_date: null,
      notes: [],
      ...book,
    },
  };
}

export function itemEntry(entryId: number, item: Partial<MediaItem> = {}): ItemListEntry {
  const itemId = item.item_id ?? entryId;
  return {
    entry_id: entryId,
    list_id: 1,
    entry_type: 'item',
    book_id: null,
    item_id: itemId,
    divider_name: null,
    read_order: entryId * 10,
    book: null,
    item: {
      item_id: itemId,
      media_type: 'game',
      kind: null,
      title: 'Hades',
      creator: 'Supergiant Games',
      url: null,
      release_date: null,
      release_year: 2020,
      cover_url: null,
      status: 'not_started',
      progress_percent: null,
      progress_note: null,
      completed_date: null,
      location1_id: null,
      location2_id: null,
      notes: [],
      ...item,
    },
  };
}
