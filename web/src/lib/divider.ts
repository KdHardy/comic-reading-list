import type { ListItem } from './listItem';

/**
 * Default section-divider name, computed once — at the moment a divider is
 * inserted — from the item that will sit immediately below it. The result
 * is persisted as plain `divider_name` text, exactly like a user-typed
 * name, so it is never recomputed afterward: moving the divider (or the
 * items around it) never changes an already-assigned default.
 */
export function defaultDividerName(item: Pick<ListItem, 'creator' | 'released'>): string {
  return [item.creator?.trim(), item.released].filter(Boolean).join(' + ') || 'New Section';
}
