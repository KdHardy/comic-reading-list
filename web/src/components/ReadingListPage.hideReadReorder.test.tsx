import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListEntry, LocationOption, ReadingListSummary } from '../lib/types';
import { hideReadStorageKey } from '../lib/listOrder';

vi.mock('../lib/api', () => ({
  fetchListDetail: vi.fn(),
  fetchLocations: vi.fn(),
  fetchHistoricReadingData: vi.fn(),
  addNote: vi.fn(),
  createSectionDivider: vi.fn(),
  deleteListEntry: vi.fn(),
  deleteNote: vi.fn(),
  revertList: vi.fn(),
  setBookCompleted: vi.fn(),
  setBookLocation: vi.fn(),
  reorderListEntries: vi.fn(),
  updateListTitle: vi.fn(),
  updateNote: vi.fn(),
  updateSectionDivider: vi.fn(),
}));

import * as api from '../lib/api';
import { ReadingListPage } from './ReadingListPage';

const list: ReadingListSummary = {
  list_id: 8,
  list_name: 'Trial of Destinies Inifinite Inferno',
  completed: false,
  created_date: '2026-09-20T22:19:50Z',
  completed_date: null,
};

function bookEntry(
  entryId: number,
  bookId: number,
  series: string,
  number: string,
  completed: boolean,
  readOrder: number
): ListEntry {
  return {
    entry_id: entryId,
    list_id: 8,
    entry_type: 'book',
    book_id: bookId,
    divider_name: null,
    read_order: readOrder,
    book: {
      book_id: bookId,
      publisher: 'Marvel',
      series,
      volume: '1',
      number,
      event: null,
      publish_date: '2021-07-07',
      thumbnail: null,
      thumbnail_mime: null,
      thumbnail_cached_at: null,
      location1_id: null,
      location2_id: null,
      location3_id: null,
      completed,
      completed_date: completed ? '2026-01-01T00:00:00Z' : null,
      notes: [],
    },
  };
}

const entries: ListEntry[] = [
  bookEntry(1, 100, 'X-Men', '1', true, 10),
  bookEntry(2, 101, 'Marauders', '1', false, 20),
  bookEntry(3, 102, 'Excalibur', '1', false, 30),
];

const locations: LocationOption[] = [{ location_id: 1, location_name: 'Local' }];

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.fetchHistoricReadingData).mockResolvedValue({
    listBookCounts: [3],
    completedDates: [],
  });
  vi.mocked(api.fetchListDetail).mockResolvedValue({ list, entries });
  vi.mocked(api.fetchLocations).mockResolvedValue(locations);
  vi.mocked(api.reorderListEntries).mockResolvedValue(undefined);
});

describe('ReadingListPage hide-read reorder', () => {
  it('keeps ▲/▼ and drag enabled while Hide read is on (offline-cache regression)', async () => {
    const user = userEvent.setup();
    localStorage.setItem(hideReadStorageKey(8), '1');

    render(<ReadingListPage listId={8} />);

    await waitFor(() => {
      expect(screen.getByText('Marauders (Vol 1) #1')).toBeInTheDocument();
    });
    expect(screen.queryByText('X-Men (Vol 1) #1')).not.toBeInTheDocument();

    const moveDownButtons = screen.getAllByRole('button', { name: 'Move down' });
    const dragHandles = screen.getAllByRole('button', { name: 'Drag to reorder' });

    // First visible unread can move down; last row's ▼ stays edge-disabled.
    expect(moveDownButtons[0]).not.toBeDisabled();
    expect(moveDownButtons[1]).toBeDisabled();
    expect(dragHandles[0]).not.toBeDisabled();
    expect(dragHandles[0]).not.toHaveAttribute('title', 'Show read comics to reorder');

    await user.click(moveDownButtons[0]);

    await waitFor(() => {
      expect(api.reorderListEntries).toHaveBeenCalledTimes(1);
    });

    // Visible reorder [2,3] → [3,2]; hidden completed book 1 stays anchored before Marauders.
    expect(api.reorderListEntries).toHaveBeenCalledWith(8, [1, 3, 2]);
  });

  it('still disables reorder controls when read-only / offline', async () => {
    localStorage.setItem(hideReadStorageKey(8), '1');

    render(<ReadingListPage listId={8} readOnly />);

    await waitFor(() => {
      expect(screen.getByText('Marauders (Vol 1) #1')).toBeInTheDocument();
    });

    for (const button of screen.getAllByRole('button', { name: 'Move down' })) {
      expect(button).toBeDisabled();
    }
    for (const handle of screen.getAllByRole('button', { name: 'Drag to reorder' })) {
      expect(handle).toBeDisabled();
    }
  });
});
