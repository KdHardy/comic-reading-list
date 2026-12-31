import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../lib/api');

import * as api from '../lib/api';
import { AddBookDialog } from './AddBookDialog';

const overstory = {
  media_type: 'book' as const,
  title: 'The Overstory',
  creator: 'Richard Powers',
  release_year: 2018,
  identifiers: [{ source: 'openlibrary', source_id: 'OL1W' }],
};
const onAdded = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.addItemToList).mockResolvedValue({ already_on_list: false });
  render(<AddBookDialog listId={3} onAdded={onAdded} onClose={vi.fn()} />);
});

async function search(text: string) {
  await userEvent.type(screen.getByRole('searchbox'), `${text}{Enter}`);
}

it('searches, shows the author, and adds a result', async () => {
  vi.mocked(api.searchMedia).mockResolvedValue([overstory]);
  await search('overstory');

  expect(api.searchMedia).toHaveBeenCalledWith('book', 'overstory');
  expect(await screen.findByText('Richard Powers · 2018')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Add The Overstory' }));
  expect(await screen.findByRole('button', { name: '✓ Added' })).toBeDisabled();
  expect(api.addItemToList).toHaveBeenCalledWith(3, overstory);
  expect(onAdded).toHaveBeenCalledTimes(1);
});

it('says so when a book is already on the list', async () => {
  vi.mocked(api.searchMedia).mockResolvedValue([overstory]);
  vi.mocked(api.addItemToList).mockResolvedValue({ already_on_list: true });
  await search('overstory');
  await userEvent.click(await screen.findByRole('button', { name: 'Add The Overstory' }));
  expect(await screen.findByRole('button', { name: 'Already on this list' })).toBeInTheDocument();
  expect(onAdded).not.toHaveBeenCalled();
});

it('takes a book typed in, author required, when search fails', async () => {
  vi.mocked(api.searchMedia).mockRejectedValue(new Error('Too many searches.'));
  await search('My zine');
  expect(await screen.findByRole('alert')).toHaveTextContent('Too many searches.');

  await userEvent.click(screen.getByRole('button', { name: 'Enter it myself' }));
  expect(screen.getByLabelText('Title')).toHaveValue('My zine');
  const add = screen.getByRole('button', { name: 'Add book' });
  expect(add).toBeDisabled();
  await userEvent.type(screen.getByLabelText('Author'), 'Me');
  await userEvent.type(screen.getByLabelText('Year (optional)'), '1999');
  await userEvent.click(add);
  expect(await screen.findByRole('status')).toHaveTextContent('Added “My zine”.');
  expect(api.addItemToList).toHaveBeenCalledWith(3, {
    media_type: 'book', title: 'My zine', creator: 'Me', release_year: 1999,
  });
});
