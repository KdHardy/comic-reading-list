import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import {
  addItemNote,
  addNote,
  createSectionDivider,
  deleteListEntry,
  deleteNote,
  fetchHistoricReadingData,
  fetchListDetail,
  fetchLocations,
  revertList,
  setBookCompleted,
  setBookLocation,
  setBookOwned,
  setItemLocation,
  setItemOwned,
  setItemStatus,
  reorderListEntries,
  updateListTitle,
  updateNote,
  updateSectionDivider,
} from '../lib/api';
import { defaultDividerName } from '../lib/divider';
import {
  isContentEntry,
  meansOwned,
  toListItem,
  updateItem,
  withCompleted,
  withLocation,
  withNotes,
  withOwned,
  type ContentEntry,
  type ListItem,
} from '../lib/listItem';
import {
  computeDragReorder,
  computeStepReorder,
  filterVisibleEntries,
  mergeVisibleEntryOrder,
  readHideReadPreference,
  resolveDividerInsertBeforeEntryId,
  writeHideReadPreference,
} from '../lib/listOrder';
import { snapshotFromEntries } from '../lib/listSnapshot';
import {
  readCachedListDetail,
  readCachedLocations,
  writeCachedListDetail,
  writeCachedLocations,
} from '../lib/readingListCache';
import { listTypeOf, singleTypeOf, wordingFor } from '../lib/mediaTypes';
import { calculateCurrentDateGap } from '../lib/currentDateGap';
import { calculateHistoricReadingStats, type HistoricReadingStats } from '../lib/historicReadingStats';
import { calculateListReadingStats, calculateReadingActivity, type ReadingActivity } from '../lib/readingStats';
import {
  isBookEntry,
  type ListEntry,
  type ListSnapshot,
  type ListType,
  type LocationOption,
  type Note,
} from '../lib/types';
import { EditableTitle } from './EditableTitle';
import { HideReadToggle } from './HideReadToggle';
import { AddBookDialog } from './AddBookDialog';
import { DividerInsertZone } from './DividerInsertZone';
import { DividerRow } from './DividerRow';
import { ItemRow } from './ItemRow';
import { ReadingStats } from './ReadingStats';

interface Props {
  listId: number;
  /** When true, block mutations (offline / read-only mode). */
  readOnly?: boolean;
  onListRenamed?: () => void;
  /** Notify the shell when this page is serving cached data after a failed fetch. */
  onServingFromCacheChange?: (fromCache: boolean) => void;
}

function requireOnline(readOnly: boolean): boolean {
  if (!readOnly) return true;
  alert('This action requires a network connection.');
  return false;
}

function howToAdd(listType: ListType): string {
  if (listType === 'book') return 'Use “+ Add books” above.';
  if (listType === 'mixed') return 'Add comics from the browser extension, or books with “+ Add books” above.';
  return 'Add some from the browser extension.';
}

export function ReadingListPage({ listId, readOnly = false, onListRenamed, onServingFromCacheChange }: Props) {
  const [listName, setListName] = useState('');
  const [listType, setListType] = useState<ListType>('mixed');
  const [entries, setEntries] = useState<ListEntry[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [snapshot, setSnapshot] = useState<ListSnapshot | null>(null);
  const [historicStats, setHistoricStats] = useState<HistoricReadingStats | null>(null);
  const [readingActivity, setReadingActivity] = useState<ReadingActivity | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addingBooks, setAddingBooks] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [hideRead, setHideRead] = useState(() => readHideReadPreference(listId));
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const onServingFromCacheChangeRef = useRef(onServingFromCacheChange);
  onServingFromCacheChangeRef.current = onServingFromCacheChange;

  useEffect(() => {
    setHideRead(readHideReadPreference(listId));
  }, [listId]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  function hydrateFromCache(silent: boolean, markAsCache: boolean): boolean {
    const cached = readCachedListDetail(listId);
    const locs = readCachedLocations();
    if (locs) setLocations(locs);
    if (!cached) return false;
    setListName(cached.list.list_name);
    setListType(listTypeOf(cached.list));
    setEntries(cached.entries);
    if (!silent) {
      setSnapshot(snapshotFromEntries(cached.list.list_name, cached.entries));
    }
    setError(null);
    if (markAsCache) onServingFromCacheChangeRef.current?.(true);
    return true;
  }

  async function load(options?: { silent?: boolean }) {
    const silent = options?.silent ?? false;
    if (!silent) setLoading(true);
    setError(null);
    void loadHistoricStats();
    try {
      const [{ list, entries: fetchedEntries }, locs] = await Promise.all([fetchListDetail(listId), fetchLocations()]);
      setListName(list.list_name);
      setListType(listTypeOf(list));
      setEntries(fetchedEntries);
      setLocations(locs);
      writeCachedListDetail(listId, list, fetchedEntries);
      writeCachedLocations(locs);
      onServingFromCacheChangeRef.current?.(false);
      if (!silent) {
        setSnapshot(snapshotFromEntries(list.list_name, fetchedEntries));
      }
    } catch (e) {
      if (silent && entriesRef.current.length > 0) {
        // Keep the last successful view on a quiet refresh failure.
        onServingFromCacheChangeRef.current?.(true);
        return;
      }
      if (hydrateFromCache(silent, true)) {
        return;
      }
      if (!silent) {
        setError(e instanceof Error ? e.message : 'Failed to load reading list.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  // Collection-wide records and reading activity are optional extras; a failure keeps the last
  // values rather than breaking the page.
  async function loadHistoricStats() {
    try {
      const { listBookCounts, completedDates } = await fetchHistoricReadingData();
      setHistoricStats(calculateHistoricReadingStats(listBookCounts, completedDates));
      setReadingActivity(calculateReadingActivity(completedDates));
    } catch {
      // Leave the previous records (or the placeholder) in place.
    }
  }

  useEffect(() => {
    // Prefer a warm cache paint, then refresh from the network when possible.
    // Do not mark "using cache" until a fetch actually fails.
    const hadCache = hydrateFromCache(false, false);
    if (hadCache) setLoading(false);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listId]);

  // Refresh when the tab becomes visible (e.g. after adding comics in the extension)
  // and poll quietly while the tab is open so changes appear without a manual reload.
  useEffect(() => {
    function refreshIfOnline() {
      if (navigator.onLine) {
        void load({ silent: true });
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'visible') {
        refreshIfOnline();
      }
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', refreshIfOnline);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshIfOnline();
      }
    }, 20000);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', refreshIfOnline);
      window.clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listId]);

  const visibleEntries = useMemo(() => filterVisibleEntries(entries, hideRead), [entries, hideRead]);
  const readingStats = useMemo(() => calculateListReadingStats(entries), [entries]);
  const singleType = useMemo(() => singleTypeOf(listType, entries), [listType, entries]);
  const wording = wordingFor(singleType);
  const takesBooks = listType === 'mixed' || listType === 'book';
  const currentDateGap = useMemo(
    () => (singleType === 'comic' ? calculateCurrentDateGap(entries) : undefined),
    [singleType, entries]
  );

  const visibleEntryIds = useMemo(
    () => visibleEntries.map((entry) => entry.entry_id),
    [visibleEntries]
  );

  function handleHideReadChange(checked: boolean) {
    setHideRead(checked);
    writeHideReadPreference(listId, checked);
  }

  async function persistOrder(reorderedIds: number[]) {
    if (!requireOnline(readOnly)) return;
    const mergedIds = mergeVisibleEntryOrder(entries, reorderedIds, hideRead);
    setEntries((prev) => {
      const byId = new Map(prev.map((entry) => [entry.entry_id, entry]));
      return mergedIds.map((id, idx) => ({ ...byId.get(id)!, read_order: (idx + 1) * 10 }));
    });
    try {
      await reorderListEntries(listId, mergedIds);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to reorder.');
      void load();
    }
  }

  async function handleTitleSave(newTitle: string) {
    if (!requireOnline(readOnly)) return;
    await updateListTitle(listId, newTitle);
    setListName(newTitle);
    onListRenamed?.();
  }

  async function handleToggleComplete(item: ListItem, completed: boolean) {
    if (!requireOnline(readOnly)) return;
    setEntries((prev) => updateItem(prev, item, (entry) => withCompleted(entry, completed)));
    try {
      if (item.type === 'comic') {
        await setBookCompleted(item.id, completed);
        void loadHistoricStats();
      } else {
        await setItemStatus(item.id, completed ? 'completed' : 'not_started');
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to update.');
      void load();
    }
  }

  async function handleLocationChange(item: ListItem, slot: 1 | 2, locationId: number | null) {
    if (!requireOnline(readOnly)) return;
    const owned = meansOwned(item.type, locations.find((location) => location.location_id === locationId));
    setEntries((prev) =>
      updateItem(prev, item, (entry) => {
        const moved = withLocation(entry, slot, locationId);
        return owned ? withOwned(moved, true) : moved;
      })
    );
    try {
      await (item.type === 'comic' ? setBookLocation : setItemLocation)(item.id, slot, locationId);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to update location.');
      void load();
    }
  }

  async function handleOwnedChange(item: ListItem, owned: boolean) {
    if (!requireOnline(readOnly)) return;
    setEntries((prev) => updateItem(prev, item, (entry) => withOwned(entry, owned)));
    try {
      await (item.type === 'comic' ? setBookOwned : setItemOwned)(item.id, owned);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to update.');
      void load();
    }
  }

  function handleMove(entryId: number, direction: 'up' | 'down') {
    if (!requireOnline(readOnly)) return;
    const reordered = computeStepReorder(visibleEntryIds, entryId, direction);
    if (!reordered) return;
    void persistOrder(reordered);
  }

  function handleDragEnd(event: DragEndEvent) {
    if (readOnly) return;
    const { active, over } = event;
    if (!over) return;
    const reordered = computeDragReorder(visibleEntryIds, Number(active.id), Number(over.id));
    if (!reordered) return;
    void persistOrder(reordered);
  }

  async function handleRemove(entryId: number, title: string) {
    if (!requireOnline(readOnly)) return;
    if (!window.confirm(`Remove "${title}" from this list?`)) return;
    const previousEntries = entries;
    setEntries((prev) => prev.filter((entry) => entry.entry_id !== entryId));
    try {
      await deleteListEntry(listId, entryId);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to remove.');
      setEntries(previousEntries);
    }
  }

  async function handleInsertDivider(below: ContentEntry) {
    if (!requireOnline(readOnly)) return;
    const name = defaultDividerName(toListItem(below));
    // Under hide-read, this is the visible unread item the divider
    // should precede — that maps 1:1 to the full-list insert target.
    const insertBeforeId = resolveDividerInsertBeforeEntryId(below.entry_id);
    try {
      await createSectionDivider(listId, name, insertBeforeId);
      await load({ silent: true });
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to add divider.');
    }
  }

  async function handleUpdateDivider(entryId: number, dividerName: string) {
    if (!requireOnline(readOnly)) return;
    await updateSectionDivider(entryId, dividerName);
    setEntries((prev) =>
      prev.map((entry) =>
        entry.entry_id === entryId && entry.entry_type === 'divider'
          ? { ...entry, divider_name: dividerName }
          : entry
      )
    );
  }

  async function handleAddNote(item: ListItem, text: string) {
    if (!requireOnline(readOnly)) return;
    try {
      const note = await (item.type === 'comic' ? addNote : addItemNote)(item.id, text);
      setEntries((prev) => updateItem(prev, item, (entry) => withNotes(entry, (notes) => [...notes, note])));
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to add note.');
    }
  }

  function changeNotes(change: (notes: Note[]) => Note[]) {
    setEntries((prev) => prev.map((entry) => (isContentEntry(entry) ? withNotes(entry, change) : entry)));
  }

  async function handleUpdateNote(noteId: number, text: string) {
    if (!requireOnline(readOnly)) return;
    const previousEntries = entries;
    changeNotes((notes) => notes.map((note) => (note.note_id === noteId ? { ...note, note_text: text } : note)));
    try {
      await updateNote(noteId, text);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to update note.');
      setEntries(previousEntries);
    }
  }

  async function handleDeleteNote(noteId: number) {
    if (!requireOnline(readOnly)) return;
    const previousEntries = entries;
    changeNotes((notes) => notes.filter((note) => note.note_id !== noteId));
    try {
      await deleteNote(noteId);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to delete note.');
      setEntries(previousEntries);
    }
  }

  function handleThumbnailCached(bookId: number) {
    const cachedAt = new Date().toISOString();
    setEntries((prev) =>
      prev.map((entry) =>
        isBookEntry(entry) && entry.book_id === bookId
          ? { ...entry, book: { ...entry.book, thumbnail_cached_at: cachedAt } }
          : entry
      )
    );
  }

  async function handleRevert() {
    if (!requireOnline(readOnly)) return;
    if (!snapshot) return;
    if (!window.confirm('Revert all changes made since this page was loaded?')) return;
    setReverting(true);
    try {
      await revertList(listId, snapshot);
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to revert.');
    } finally {
      setReverting(false);
    }
  }

  if (loading) return <div className="app-status">Loading list…</div>;
  if (error) return <div className="app-status app-status-error">{error}</div>;

  // Offline/read-only blocks reorder. Hide-read does not — visible order is
  // merged back into the full list via mergeVisibleEntryOrder (see 0f16313).
  const orderingDisabled = readOnly;

  return (
    <div className="reading-list-page">
      <div className="list-toolbar">
        <div className="list-toolbar-title">
          <EditableTitle title={listName} onSave={handleTitleSave} disabled={readOnly} />
        </div>
        {takesBooks && (
          <button
            type="button"
            className="add-item-button"
            onClick={() => setAddingBooks(true)}
            disabled={readOnly}
            title={readOnly ? 'Requires network' : undefined}
          >
            + Add books
          </button>
        )}
        <HideReadToggle wording={wording} checked={hideRead} onChange={handleHideReadChange} />
      </div>

      <ReadingStats
        wording={wording}
        stats={readingStats}
        activity={readingActivity}
        currentDateGap={currentDateGap}
        historicStats={historicStats}
      />

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={visibleEntryIds} strategy={verticalListSortingStrategy}>
          <div className="book-list">
            {visibleEntries.map((entry, idx) => (
              <Fragment key={entry.entry_id}>
                {isContentEntry(entry) && (
                  <DividerInsertZone
                    label={`Insert section divider above ${entry.book?.series ?? toListItem(entry).title}`}
                    disabled={readOnly}
                    onInsert={() => void handleInsertDivider(entry)}
                  />
                )}
                {isContentEntry(entry) ? (
                  <ItemRow
                    key={entry.entry_id}
                    entryId={entry.entry_id}
                    item={toListItem(entry)}
                    comicCover={
                      entry.entry_type === 'book'
                        ? { sourceUrl: entry.book.thumbnail, cachedAt: entry.book.thumbnail_cached_at }
                        : undefined
                    }
                    coverUrl={entry.entry_type === 'item' ? entry.item.cover_url : undefined}
                    showType={singleType === null}
                    locations={locations}
                    isFirst={idx === 0}
                    isLast={idx === visibleEntries.length - 1}
                    orderingDisabled={orderingDisabled}
                    readOnly={readOnly}
                    onToggleComplete={handleToggleComplete}
                    onOwnedChange={handleOwnedChange}
                    onMove={handleMove}
                    onLocationChange={handleLocationChange}
                    onRemove={handleRemove}
                    onAddNote={handleAddNote}
                    onUpdateNote={handleUpdateNote}
                    onDeleteNote={handleDeleteNote}
                    onThumbnailCached={handleThumbnailCached}
                  />
                ) : (
                  <DividerRow
                    key={entry.entry_id}
                    entry={entry}
                    orderingDisabled={orderingDisabled}
                    readOnly={readOnly}
                    onSave={handleUpdateDivider}
                    onDelete={handleRemove}
                  />
                )}
              </Fragment>
            ))}
            {entries.length === 0 && (
              <p className="app-status">{`No ${wording.plural} in this list yet. ${howToAdd(listType)}`}</p>
            )}
            {entries.length > 0 && hideRead && visibleEntries.length === 0 && (
              <p className="app-status">{`All ${wording.plural} in this list are marked ${wording.finished}.`}</p>
            )}
          </div>
        </SortableContext>
      </DndContext>

      {addingBooks && (
        <AddBookDialog
          listId={listId}
          onAdded={() => void load({ silent: true })}
          onClose={() => setAddingBooks(false)}
        />
      )}

      <button
        type="button"
        className="revert-button"
        onClick={handleRevert}
        disabled={reverting || readOnly}
        title={readOnly ? 'Requires network' : undefined}
      >
        {reverting ? 'Reverting…' : 'Revert'}
      </button>
    </div>
  );
}
