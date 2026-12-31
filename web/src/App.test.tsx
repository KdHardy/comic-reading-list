import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReadingListSummary } from './lib/types';

vi.mock('./lib/api');
vi.mock('./components/ReadingListPage', () => ({
  ReadingListPage: ({ listId }: { listId: number }) => <p>Showing list {listId}</p>,
}));

import App from './App';
import * as api from './lib/api';

const list = (list_id: number, list_name: string, list_type: ReadingListSummary['list_type']): ReadingListSummary => ({
  list_id, list_name, list_type, completed: false, created_date: '', completed_date: null,
});

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
  vi.resetAllMocks();
  vi.mocked(api.fetchLists).mockResolvedValue([list(1, 'Bat-Family', 'mixed'), list(2, 'Novels', 'book')]);
});

it('opens the list in the address, and follows back and forward', async () => {
  window.location.hash = '#/list/2';
  render(<App />);
  expect(await screen.findByText('Showing list 2')).toBeInTheDocument();

  await userEvent.selectOptions(screen.getByLabelText('Choose reading list'), 'Bat-Family');
  expect(screen.getByText('Showing list 1')).toBeInTheDocument();
  expect(window.location.hash).toBe('#/list/1');

  act(() => {
    window.location.hash = '#/list/2';
  });
  expect(await screen.findByText('Showing list 2')).toBeInTheDocument();
});

it('falls back to the last list used when the address has none, or one that is gone', async () => {
  localStorage.setItem('comic-reading-list:lastListId', '2');
  window.location.hash = '#/list/99';
  render(<App />);
  expect(await screen.findByText('Showing list 2')).toBeInTheDocument();
});

it('creates a mixed list unless a type is chosen', async () => {
  vi.mocked(api.createList).mockResolvedValue(2);
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: '+ New list' }));
  await userEvent.type(screen.getByLabelText('Name'), 'Best of 2026');
  await userEvent.click(screen.getByRole('button', { name: 'Create list' }));
  expect(api.createList).toHaveBeenLastCalledWith('Best of 2026', 'mixed');
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(screen.getByText('Showing list 2')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '+ New list' }));
  await userEvent.type(screen.getByLabelText('Name'), 'Novels');
  await userEvent.selectOptions(screen.getByLabelText('What it holds'), 'book');
  await userEvent.click(screen.getByRole('button', { name: 'Create list' }));
  expect(api.createList).toHaveBeenLastCalledWith('Novels', 'book');
});
