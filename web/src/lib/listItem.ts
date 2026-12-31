import { formatPublishDate } from './formatDate';
import type {
  BookListEntry,
  ItemListEntry,
  ItemStatus,
  ItemType,
  ListEntry,
  LocationOption,
  Note,
} from './types';

/** What a row shows, whichever table the item comes from. */
export interface ListItem {
  type: ItemType;
  /** `book_id` for comics, `item_id` for everything else. Only unique within one of those. */
  id: number;
  title: string;
  creator: string | null;
  /** Formatted for display: a full date, or just a year. */
  released: string | null;
  url: string | null;
  completed: boolean;
  owned: boolean;
  progress: string | null;
  locationIds: [number | null, number | null];
  notes: Note[];
}

export type ContentEntry = BookListEntry | ItemListEntry;

export function isContentEntry(entry: ListEntry): entry is ContentEntry {
  return entry.entry_type !== 'divider';
}

function progressText(percent: number | null, note: string | null): string | null {
  return [percent === null ? null : `${percent}%`, note].filter(Boolean).join(' · ') || null;
}

export function toListItem(entry: ContentEntry): ListItem {
  if (entry.entry_type === 'item') {
    const { item } = entry;
    return {
      type: item.media_type,
      id: item.item_id,
      title: item.title,
      creator: item.creator,
      released: formatPublishDate(item.release_date) ?? item.release_year?.toString() ?? null,
      url: item.url,
      completed: item.status === 'completed',
      owned: item.owned ?? false,
      progress: progressText(item.progress_percent, item.progress_note),
      locationIds: [item.location1_id, item.location2_id],
      notes: item.notes,
    };
  }
  const { book } = entry;
  return {
    type: 'comic',
    id: book.book_id,
    title: `${book.series}${book.volume ? ` (Vol ${book.volume})` : ''}${book.number ? ` #${book.number}` : ''}`,
    creator: book.publisher,
    released: formatPublishDate(book.publish_date),
    url: null,
    completed: book.completed,
    owned: book.owned ?? false,
    progress: null,
    // Location 3 is kept in the data model but hidden from the UI for now.
    locationIds: [book.location1_id, book.location2_id],
    notes: book.notes,
  };
}

/** Finished with, so "hide read" hides it: completed, or given up on. */
export function isDone(entry: ContentEntry): boolean {
  return entry.entry_type === 'item'
    ? entry.item.status === 'completed' || entry.item.status === 'abandoned'
    : entry.book.completed;
}

/** Locations cached before they had a type are all for comics. */
export function locationsFor(type: ItemType, locations: LocationOption[]): LocationOption[] {
  return locations.filter((location) => (location.media_type ?? 'comic') === type);
}

/** Apply a change to every entry showing this item. */
export function updateItem(
  entries: ListEntry[],
  item: Pick<ListItem, 'type' | 'id'>,
  change: (entry: ContentEntry) => ContentEntry
): ListEntry[] {
  return entries.map((entry) => {
    const matches =
      item.type === 'comic'
        ? entry.entry_type === 'book' && entry.book_id === item.id
        : entry.entry_type === 'item' && entry.item_id === item.id;
    return matches ? change(entry as ContentEntry) : entry;
  });
}

export function withCompleted(entry: ContentEntry, completed: boolean): ContentEntry {
  const completed_date = completed ? new Date().toISOString() : null;
  if (entry.entry_type === 'item') {
    const status: ItemStatus = completed ? 'completed' : 'not_started';
    return { ...entry, item: { ...entry.item, status, completed_date } };
  }
  return { ...entry, book: { ...entry.book, completed, completed_date } };
}

export function withLocation(entry: ContentEntry, slot: 1 | 2, locationId: number | null): ContentEntry {
  const field = slot === 1 ? 'location1_id' : 'location2_id';
  return entry.entry_type === 'item'
    ? { ...entry, item: { ...entry.item, [field]: locationId } }
    : { ...entry, book: { ...entry.book, [field]: locationId } };
}

export function withOwned(entry: ContentEntry, owned: boolean): ContentEntry {
  return entry.entry_type === 'item'
    ? { ...entry, item: { ...entry.item, owned } }
    : { ...entry, book: { ...entry.book, owned } };
}

/** Choosing this place for a comic marks it as owned; the database does the same. */
export function meansOwned(type: ItemType, location: LocationOption | undefined): boolean {
  return type === 'comic' && location?.location_name === 'Local';
}

export function withNotes(entry: ContentEntry, change: (notes: Note[]) => Note[]): ContentEntry {
  return entry.entry_type === 'item'
    ? { ...entry, item: { ...entry.item, notes: change(entry.item.notes) } }
    : { ...entry, book: { ...entry.book, notes: change(entry.book.notes) } };
}
