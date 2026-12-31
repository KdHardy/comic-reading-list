/** The types that live in `media_item`. Here `book` is a novel or nonfiction book. */
export type MediaType = 'book' | 'movie' | 'tv' | 'music' | 'game' | 'podcast' | 'youtube' | 'web_page';

/** Anything a list can hold. Comics live in the `book` table; see `Book`. */
export type ItemType = 'comic' | MediaType;

/** `mixed` takes anything; any other value limits the list to that type. */
export type ListType = 'mixed' | ItemType;

export interface LocationOption {
  location_id: number;
  location_name: string;
  /** Missing in data cached before locations had a type. */
  media_type?: ItemType;
}

export interface Note {
  note_id: number;
  /** Set for a comic's note. */
  book_id?: number | null;
  /** Set for any other item's note. */
  item_id?: number | null;
  note_text: string;
  created_at: string;
}

/** A comic issue. */
export interface Book {
  book_id: number;
  publisher: string | null;
  series: string;
  volume: string | null;
  number: string | null;
  event: string | null;
  publish_date: string | null;
  thumbnail: string | null;
  thumbnail_mime: string | null;
  thumbnail_cached_at: string | null;
  location1_id: number | null;
  location2_id: number | null;
  location3_id: number | null;
  completed: boolean;
  completed_date: string | null;
  /** Missing in data cached before Owned existed. */
  owned?: boolean;
  notes: Note[];
}

export type ItemStatus = 'not_started' | 'in_progress' | 'completed' | 'abandoned';

/** An item of any type other than comics. */
export interface MediaItem {
  item_id: number;
  media_type: MediaType;
  kind: string | null;
  title: string;
  creator: string | null;
  url: string | null;
  release_date: string | null;
  release_year: number | null;
  cover_url: string | null;
  status: ItemStatus;
  progress_percent: number | null;
  progress_note: string | null;
  completed_date: string | null;
  location1_id: number | null;
  location2_id: number | null;
  owned?: boolean;
  notes: Note[];
}

/** An item to add to a list. Search results come in this form. */
export interface NewItem {
  media_type: MediaType;
  title: string;
  creator: string | null;
  release_year?: number | null;
  url?: string | null;
  cover_url?: string | null;
  identifiers?: { source: string; source_id: string }[];
}

/** PostgreSQL bigint entry IDs are currently within JavaScript's safe integer range. */
export type ListEntryId = number;

interface ListEntryBase {
  entry_id: ListEntryId;
  list_id: number;
  read_order: number;
}

export interface BookListEntry extends ListEntryBase {
  entry_type: 'book';
  book_id: number;
  divider_name: null;
  book: Book;
}

export interface DividerListEntry extends ListEntryBase {
  entry_type: 'divider';
  book_id: null;
  divider_name: string;
  book: null;
}

export interface ItemListEntry extends ListEntryBase {
  entry_type: 'item';
  book_id: null;
  item_id: number;
  divider_name: null;
  book: null;
  item: MediaItem;
}

export type ListEntry = BookListEntry | ItemListEntry | DividerListEntry;

export function isBookEntry(entry: ListEntry): entry is BookListEntry {
  return entry.entry_type === 'book';
}

export interface ReadingListSummary {
  list_id: number;
  list_name: string;
  completed: boolean;
  created_date: string;
  completed_date: string | null;
  /** Missing in data cached before lists had a type; use `listTypeOf`. */
  list_type?: ListType;
  /** Missing in data cached before lists could be ranked. */
  is_ranked?: boolean;
}

/** Snapshot of a list's editable state, captured on page load, used to power the Revert button. */
export interface ListSnapshot {
  list_name: string;
  books: {
    entry_id: number;
    book_id: number;
    read_order: number;
    completed: boolean;
    completed_date: string | null;
    location1_id: number | null;
    location2_id: number | null;
    location3_id: number | null;
    owned?: boolean;
  }[];
  items: {
    entry_id: number;
    item_id: number;
    read_order: number;
    status: ItemStatus;
    completed_date: string | null;
    progress_percent: number | null;
    progress_note: string | null;
    location1_id: number | null;
    location2_id: number | null;
    owned?: boolean;
  }[];
  dividers: {
    entry_id: number;
    divider_name: string;
    read_order: number;
  }[];
}

export type PullListStatus = 'read_all' | 'maybe' | 'skip';

/** A series is identified like book dedupe: (series, volume, publisher), with NULLs normalized to ''. */
export interface SeriesKey {
  series: string;
  volume: string;
  publisher: string;
}

/** Title art crop rectangle as fractions (0–1) of the cover's width and height. */
export interface TitleArtCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A row of `pull_list_series`: user-chosen metadata for one series. */
export interface PullListSeriesMeta extends SeriesKey {
  family: string | null;
  status: PullListStatus | null;
  sort_order: number | null;
  title_art_book_id: number | null;
  title_art_x: number | null;
  title_art_y: number | null;
  title_art_w: number | null;
  title_art_h: number | null;
}

/** Canonical series/volume Stuart matched a book to (from ComicVine). */
export interface SeriesVolume {
  series_volume_id: number;
  name: string;
  start_year: number | null;
  publisher: string | null;
  count_of_issues: number | null;
  is_ongoing: boolean | null;
  site_url: string | null;
}

/** A book that appears on at least one list, as needed by the Pull List. */
export interface PullListIssue {
  book_id: number;
  publisher: string | null;
  series: string;
  volume: string | null;
  number: string | null;
  publish_date: string | null;
  thumbnail: string | null;
  thumbnail_cached_at: string | null;
  completed: boolean;
  /** Set once Stuart has matched the book; the Pull List then groups by it. */
  series_volume?: SeriesVolume | null;
}

/** An open Stuart scan failure, shown from the Pull List. */
export interface StuartScanError {
  error_id: number;
  book_id: number | null;
  series: string | null;
  volume: string | null;
  publisher: string | null;
  number: string | null;
  adapter: string;
  code: string;
  message: string;
  details: unknown;
  created_at: string;
}

export interface PullListTitleArt {
  issue: PullListIssue;
  crop: TitleArtCrop;
  /** True when no cover was chosen and the first available cover's top band is shown. */
  isDefault: boolean;
}

export interface PullListSeries extends SeriesKey {
  key: string;
  family: string | null;
  status: PullListStatus | null;
  sortOrder: number | null;
  /** Distinct issues across every list, in reading order (publish date, then issue number). */
  issues: PullListIssue[];
  totalIssues: number;
  issuesRead: number;
  titleArt: PullListTitleArt | null;
  /** From Stuart's match, when there is one: issues in the whole run, and whether it's still coming out. */
  runIssueCount: number | null;
  isOngoing: boolean | null;
  sourceUrl: string | null;
}
