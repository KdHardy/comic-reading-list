import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { comicEntry, itemEntry } from '../test/entries';

vi.mock('../lib/api');

import * as api from '../lib/api';
import { ReadingListPage } from './ReadingListPage';

const list = { list_id: 1, list_name: 'Best of 2026', completed: false, created_date: '', completed_date: null };

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(api.fetchHistoricReadingData).mockResolvedValue({ listBookCounts: [], completedDates: [] });
  vi.mocked(api.fetchLocations).mockResolvedValue([
    { location_id: 1, location_name: 'Local', media_type: 'comic' },
    { location_id: 9, location_name: 'Steam', media_type: 'game' },
  ]);
  // The same ID in both tables, so a mix-up between them would show.
  vi.mocked(api.fetchListDetail).mockResolvedValue({
    list: { ...list, list_type: 'mixed' },
    entries: [comicEntry(1, { book_id: 7 }), itemEntry(2, { item_id: 7, url: 'https://example.com/hades' })],
  });
});

async function rows() {
  const comic = (await screen.findByText('Daredevil (Vol 1) #1')).closest<HTMLElement>('.book-row')!;
  const game = screen.getByText('Hades').closest<HTMLElement>('.book-row')!;
  return { comic: within(comic), game: within(game) };
}

it('shows comics and other items together, each with its own locations', async () => {
  render(<ReadingListPage listId={1} />);
  const { comic, game } = await rows();

  const options = (row: typeof comic) =>
    within(row.getByLabelText('Location 1')).getAllByRole('option').map((option) => option.textContent);
  expect(options(comic)).toEqual(['—', 'Local']);
  expect(options(game)).toEqual(['—', 'Steam']);
  expect(game.getByRole('link', { name: 'Hades' })).toHaveAttribute('href', 'https://example.com/hades');
  expect(screen.getByText('Total items')).toBeInTheDocument();
  expect(screen.queryByText('Current date gap')).not.toBeInTheDocument();
});

it('saves changes to an item with the item functions, leaving the comic alone', async () => {
  vi.mocked(api.addItemNote).mockResolvedValue({ note_id: 5, item_id: 7, note_text: 'Great', created_at: '' });
  render(<ReadingListPage listId={1} />);
  const { comic, game } = await rows();

  await userEvent.click(game.getByRole('checkbox', { name: /^Mark/ }));
  await userEvent.selectOptions(game.getByLabelText('Location 1'), 'Steam');
  await userEvent.click(game.getByRole('button', { name: 'Add note' }));
  await userEvent.type(game.getByPlaceholderText('Type a note…'), 'Great');
  await userEvent.tab();

  expect(await game.findByText('Great')).toBeInTheDocument();
  expect(api.setItemStatus).toHaveBeenCalledWith(7, 'completed');
  expect(api.setItemLocation).toHaveBeenCalledWith(7, 1, 9);
  expect(api.addItemNote).toHaveBeenCalledWith(7, 'Great');
  expect(game.getByRole('checkbox', { name: /^Mark/ })).toBeChecked();
  expect(comic.getByRole('checkbox', { name: /^Mark/ })).not.toBeChecked();
  expect(comic.queryByText('Great')).not.toBeInTheDocument();
  expect(api.setBookCompleted).not.toHaveBeenCalled();
  expect(api.setBookLocation).not.toHaveBeenCalled();
  expect(api.addNote).not.toHaveBeenCalled();
});

it('still saves changes to a comic with the comic functions', async () => {
  render(<ReadingListPage listId={1} />);
  const { comic, game } = await rows();

  await userEvent.click(comic.getByRole('checkbox', { name: /^Mark/ }));
  await userEvent.selectOptions(comic.getByLabelText('Location 2'), 'Local');

  expect(api.setBookCompleted).toHaveBeenCalledWith(7, true);
  expect(api.setBookLocation).toHaveBeenCalledWith(7, 2, 1);
  expect(game.getByRole('checkbox', { name: /^Mark/ })).not.toBeChecked();
  expect(api.setItemStatus).not.toHaveBeenCalled();
});

it('marks comics and items as owned, and a comic at Local as owned', async () => {
  render(<ReadingListPage listId={1} />);
  const { comic, game } = await rows();

  await userEvent.click(game.getByLabelText('Owned'));
  expect(api.setItemOwned).toHaveBeenCalledWith(7, true);
  expect(comic.getByLabelText('Owned')).not.toBeChecked();

  await userEvent.selectOptions(comic.getByLabelText('Location 1'), 'Local');
  expect(comic.getByLabelText('Owned')).toBeChecked();
  expect(api.setBookOwned).not.toHaveBeenCalled(); // the database does it with the location

  await userEvent.click(comic.getByLabelText('Owned'));
  expect(api.setBookOwned).toHaveBeenCalledWith(7, false);
});

it('offers adding books only on lists that take them', async () => {
  const { unmount } = render(<ReadingListPage listId={1} />);
  await rows();
  expect(screen.getByRole('button', { name: '+ Add books' })).toBeInTheDocument();
  unmount();

  localStorage.clear();
  vi.mocked(api.fetchListDetail).mockResolvedValue({ list: { ...list, list_type: 'comic' }, entries: [] });
  render(<ReadingListPage listId={1} />);
  expect(await screen.findByText(/No comics in this list yet/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '+ Add books' })).not.toBeInTheDocument();
});
