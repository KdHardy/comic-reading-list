import { arrayMove } from '@dnd-kit/sortable';
import { isContentEntry, isDone } from './listItem';
import type { ListEntry } from './types';

/**
 * Reinsert a visible-only order into the full list while hide-read is on.
 *
 * Hidden (completed) items stay anchored to the nearest preceding *visible
 * item* — never to a divider. That way, when a divider is placed immediately
 * before a visible unread item in the UI, it is also immediately before that
 * item in the persisted full order (no hidden reads between them).
 *
 * Hidden dividers (filtered out by hide-read visibility rules) are treated
 * like other hidden entries and keep their relative place in those packs.
 */
export function mergeVisibleEntryOrder(
  fullEntries: ListEntry[],
  reorderedVisibleEntryIds: number[],
  hideRead: boolean
): number[] {
  if (!hideRead) return reorderedVisibleEntryIds;

  const byId = new Map(fullEntries.map((entry) => [entry.entry_id, entry]));
  const visibleSet = new Set(reorderedVisibleEntryIds);

  const leadingHidden: number[] = [];
  const trailingHiddenByItem = new Map<number, number[]>();
  let anchorItemId: number | null = null;

  for (const entry of fullEntries) {
    if (visibleSet.has(entry.entry_id)) {
      if (isContentEntry(entry)) {
        anchorItemId = entry.entry_id;
        if (!trailingHiddenByItem.has(anchorItemId)) {
          trailingHiddenByItem.set(anchorItemId, []);
        }
      }
      continue;
    }

    if (anchorItemId == null) {
      leadingHidden.push(entry.entry_id);
    } else {
      trailingHiddenByItem.get(anchorItemId)!.push(entry.entry_id);
    }
  }

  const result: number[] = [...leadingHidden];
  for (const id of reorderedVisibleEntryIds) {
    result.push(id);
    const entry = byId.get(id);
    if (entry && isContentEntry(entry)) {
      result.push(...(trailingHiddenByItem.get(id) ?? []));
    }
  }
  return result;
}

/**
 * Under hide-read, a hover-insert above a visible unread item must pass that
 * item's entry_id as `p_before_entry_id` so the new divider lands immediately
 * before it in the full list (hidden reads above the item stay above the
 * divider). The visible entry id is already the correct before-target; this
 * helper exists so tests lock the mapping in one place.
 */
export function resolveDividerInsertBeforeEntryId(visibleEntryId: number): number {
  return visibleEntryId;
}

/**
 * "Hide read" hides items that are done with. A section divider is only meaningful
 * once it separates two visible (unread) sections, so a divider is shown
 * only when the run of items immediately above it (back to the previous
 * divider, or the start of the list) and the run immediately below it
 * (forward to the next divider, or the end of the list) each contain at
 * least one unread item. This naturally hides a divider that would
 * otherwise sit at the edge of the visible list, back-to-back with another
 * divider, or over a section that is entirely read.
 */
export function filterVisibleEntries(entries: ListEntry[], hideRead: boolean): ListEntry[] {
  if (!hideRead) return entries;

  const segments: boolean[] = [false];
  for (const entry of entries) {
    if (entry.entry_type === 'divider') {
      segments.push(false);
    } else if (!isDone(entry)) {
      segments[segments.length - 1] = true;
    }
  }

  const visible: ListEntry[] = [];
  let segmentIndex = 0;
  for (const entry of entries) {
    if (entry.entry_type === 'divider') {
      segmentIndex += 1;
      if (segments[segmentIndex - 1] && segments[segmentIndex]) {
        visible.push(entry);
      }
    } else if (!isDone(entry)) {
      visible.push(entry);
    }
  }
  return visible;
}

/** Pure helper backing drag-and-drop reordering; returns null for a no-op drag. */
export function computeDragReorder(
  visibleEntryIds: number[],
  activeId: number,
  overId: number
): number[] | null {
  if (activeId === overId) return null;
  const oldIndex = visibleEntryIds.indexOf(activeId);
  const newIndex = visibleEntryIds.indexOf(overId);
  if (oldIndex === -1 || newIndex === -1) return null;
  return arrayMove(visibleEntryIds, oldIndex, newIndex);
}

/** Pure helper backing the up/down move buttons; returns null when the move is a no-op. */
export function computeStepReorder(
  visibleEntryIds: number[],
  entryId: number,
  direction: 'up' | 'down'
): number[] | null {
  const index = visibleEntryIds.indexOf(entryId);
  if (index === -1) return null;
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= visibleEntryIds.length) return null;
  return arrayMove(visibleEntryIds, index, targetIndex);
}

export function hideReadStorageKey(listId: number): string {
  return `comic-reading-list:hideRead:${listId}`;
}

export function readHideReadPreference(listId: number): boolean {
  return localStorage.getItem(hideReadStorageKey(listId)) === '1';
}

export function writeHideReadPreference(listId: number, hideRead: boolean): void {
  localStorage.setItem(hideReadStorageKey(listId), hideRead ? '1' : '0');
}
