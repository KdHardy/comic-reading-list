import { describe, expect, it } from 'vitest';
import { comicEntry, itemEntry } from '../test/entries';
import { locationsFor, toListItem, updateItem, withCompleted } from './listItem';
import { filterVisibleEntries, mergeVisibleEntryOrder } from './listOrder';
import { snapshotFromEntries } from './listSnapshot';
import { listTypeOf, singleTypeOf } from './mediaTypes';
import type { ListEntry } from './types';

describe('toListItem', () => {
  it('words a comic the way comic rows always have', () => {
    expect(toListItem(comicEntry(1))).toMatchObject({
      type: 'comic',
      title: 'Daredevil (Vol 1) #1',
      creator: 'Marvel',
      released: 'Mar 01, 2024',
    });
  });

  it('shows a year when that is all there is, and joins progress', () => {
    const item = toListItem(itemEntry(1, { progress_percent: 0, progress_note: 'Act 1' }));
    expect(item).toMatchObject({ type: 'game', title: 'Hades', released: '2020', progress: '0% · Act 1' });
  });
});

describe('updateItem', () => {
  it('tells a comic and an item with the same ID apart', () => {
    const entries = [comicEntry(1, { book_id: 7 }), itemEntry(2, { item_id: 7 })];
    const [comic, game] = updateItem(entries, { type: 'game', id: 7 }, (entry) => withCompleted(entry, true));
    expect(comic.book?.completed).toBe(false);
    expect(game).toMatchObject({ item: { status: 'completed' } });
  });
});

describe('locationsFor', () => {
  it('offers only places for that type, treating old cached locations as comic ones', () => {
    const local = { location_id: 1, location_name: 'Local' };
    const steam = { location_id: 9, location_name: 'Steam', media_type: 'game' as const };
    expect(locationsFor('comic', [local, steam])).toEqual([local]);
    expect(locationsFor('game', [local, steam])).toEqual([steam]);
  });
});

describe('singleTypeOf', () => {
  it('uses the limit, then what is on the list', () => {
    expect(singleTypeOf('game', [])).toBe('game');
    expect(singleTypeOf('mixed', [])).toBeNull();
    expect(singleTypeOf('mixed', [comicEntry(1)])).toBe('comic');
    expect(singleTypeOf('mixed', [itemEntry(1)])).toBe('game');
    expect(singleTypeOf('mixed', [comicEntry(1), itemEntry(2)])).toBeNull();
  });

  it('treats a list cached before types existed as mixed', () => {
    expect(listTypeOf({})).toBe('mixed');
  });
});

describe('items in list order and snapshots', () => {
  it('hides completed and abandoned items, and keeps them after the item above when reordering', () => {
    const entries: ListEntry[] = [
      itemEntry(1),
      itemEntry(2, { status: 'completed' }),
      itemEntry(3, { status: 'abandoned' }),
      itemEntry(4, { status: 'in_progress' }),
    ];
    expect(filterVisibleEntries(entries, true).map((entry) => entry.entry_id)).toEqual([1, 4]);
    expect(mergeVisibleEntryOrder(entries, [4, 1], true)).toEqual([4, 1, 2, 3]);
  });

  it('puts items in their own part of the snapshot', () => {
    const snapshot = snapshotFromEntries('Mixed', [comicEntry(1), itemEntry(2, { location1_id: 9, owned: true })]);
    expect(snapshot.books).toHaveLength(1);
    expect(snapshot.items).toEqual([
      {
        entry_id: 2,
        item_id: 2,
        read_order: 20,
        status: 'not_started',
        completed_date: null,
        progress_percent: null,
        progress_note: null,
        location1_id: 9,
        location2_id: null,
        owned: true,
      },
    ]);
  });
});
