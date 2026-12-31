import type { ItemType, ListEntry, ListType, ReadingListSummary } from './types';

interface MediaTypeInfo {
  /** One item, e.g. "comic". */
  singular: string;
  plural: string;
  /** What finishing one is called, e.g. "read". */
  finished: string;
  icon: string;
}

/** Everything that differs by type and isn't data. Adding a type starts here. */
export const MEDIA_TYPES: Record<ItemType, MediaTypeInfo> = {
  comic: { singular: 'comic', plural: 'comics', finished: 'read', icon: '💬' },
  book: { singular: 'book', plural: 'books', finished: 'read', icon: '📖' },
  movie: { singular: 'movie', plural: 'movies', finished: 'watched', icon: '🎬' },
  tv: { singular: 'TV show', plural: 'TV shows', finished: 'watched', icon: '📺' },
  music: { singular: 'music', plural: 'music', finished: 'listened to', icon: '🎵' },
  game: { singular: 'game', plural: 'games', finished: 'finished', icon: '🎮' },
  podcast: { singular: 'podcast', plural: 'podcasts', finished: 'listened to', icon: '🎙️' },
  youtube: { singular: 'video', plural: 'videos', finished: 'watched', icon: '▶️' },
  web_page: { singular: 'web page', plural: 'web pages', finished: 'read', icon: '🔗' },
};

/** Types there is a way to add so far. The new-list form offers these. */
export const ADDABLE_TYPES: ItemType[] = ['comic', 'book'];

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface ListWording {
  plural: string;
  finished: string;
}

/** Lists cached before types existed have no `list_type`; they take anything. */
export function listTypeOf(list: Pick<ReadingListSummary, 'list_type'>): ListType {
  return list.list_type ?? 'mixed';
}

export function itemTypeOf(entry: ListEntry): ItemType | null {
  if (entry.entry_type === 'divider') return null;
  return entry.entry_type === 'item' ? entry.item.media_type : 'comic';
}

/** The one type a list is about: its limit, or whatever everything on it is. Null if neither says. */
export function singleTypeOf(listType: ListType, entries: readonly ListEntry[]): ItemType | null {
  if (listType !== 'mixed') return listType;
  const types = new Set(entries.map(itemTypeOf).filter((type) => type !== null));
  return types.size === 1 ? [...types][0] : null;
}

export function wordingFor(type: ItemType | null): ListWording {
  return type ? MEDIA_TYPES[type] : { plural: 'items', finished: 'finished' };
}
