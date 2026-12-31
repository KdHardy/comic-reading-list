import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ListItem } from '../lib/listItem';
import type { DividerListEntry } from '../lib/types';
import { DividerRow } from './DividerRow';
import { ItemRow } from './ItemRow';

const item: ListItem = {
  type: 'comic',
  id: 7,
  title: 'Amazing Spider-Man #1',
  creator: 'Marvel',
  released: 'Jun 02, 2021',
  url: null,
  completed: false,
  owned: false,
  progress: null,
  locationIds: [null, null],
  notes: [],
};

const dividerEntry: DividerListEntry = {
  entry_id: 42,
  list_id: 1,
  entry_type: 'divider',
  book_id: null,
  divider_name: 'Act Two',
  read_order: 30,
  book: null,
};

describe('divider rows use the same drag/delete affordances as item rows', () => {
  it('renders identical drag-handle text and class', () => {
    const { unmount } = render(
      <ItemRow
        entryId={7}
        item={item}
        locations={[]}
        isFirst={false}
        isLast={false}
        orderingDisabled={false}
        onToggleComplete={vi.fn()}
        onOwnedChange={vi.fn()}
        onMove={vi.fn()}
        onLocationChange={vi.fn()}
        onRemove={vi.fn()}
        onAddNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onThumbnailCached={vi.fn()}
      />
    );
    const bookDragHandle = screen.getByRole('button', { name: 'Drag to reorder' });
    const bookDragClass = bookDragHandle.className;
    const bookDragText = bookDragHandle.textContent;
    const bookDeleteButton = screen.getByRole('button', { name: /Remove .* from list/ });
    const bookDeleteClass = bookDeleteButton.className;
    const bookDeleteText = bookDeleteButton.textContent;
    unmount();

    render(
      <DividerRow
        entry={dividerEntry}
        orderingDisabled={false}
        onSave={vi.fn().mockResolvedValue(undefined)}
        onDelete={vi.fn()}
      />
    );
    const dividerDragHandle = screen.getByRole('button', { name: 'Drag to reorder' });
    const dividerDeleteButton = screen.getByRole('button', { name: /Remove .* from list/ });

    expect(dividerDragHandle.className).toBe(bookDragClass);
    expect(dividerDragHandle.textContent).toBe(bookDragText);
    expect(dividerDeleteButton.className).toBe(bookDeleteClass);
    expect(dividerDeleteButton.textContent).toBe(bookDeleteText);
  });
});
