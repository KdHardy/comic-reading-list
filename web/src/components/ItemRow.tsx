import type { ReactNode } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { locationsFor, type ListItem } from '../lib/listItem';
import { MEDIA_TYPES } from '../lib/mediaTypes';
import type { LocationOption } from '../lib/types';
import { BookThumbnail } from './BookThumbnail';
import { LinkedCover } from './LinkedCover';
import { NoteList } from './NoteList';

export interface ComicCover {
  sourceUrl: string | null;
  cachedAt: string | null;
}

interface Props {
  entryId: number;
  item: ListItem;
  /** Comics store their covers; other types only link to one. */
  comicCover?: ComicCover;
  coverUrl?: string | null;
  /** Say what type this is, for lists that hold several. */
  showType?: boolean;
  /** Every location; the row offers the ones for its type. */
  locations: LocationOption[];
  isFirst: boolean;
  isLast: boolean;
  orderingDisabled: boolean;
  readOnly?: boolean;
  onToggleComplete: (item: ListItem, completed: boolean) => void;
  onOwnedChange: (item: ListItem, owned: boolean) => void;
  onMove: (entryId: number, direction: 'up' | 'down') => void;
  onLocationChange: (item: ListItem, slot: 1 | 2, locationId: number | null) => void;
  onRemove: (entryId: number, title: string) => void;
  onAddNote: (item: ListItem, text: string) => void | Promise<void>;
  onUpdateNote: (noteId: number, text: string) => void | Promise<void>;
  onDeleteNote: (noteId: number) => void | Promise<void>;
  onThumbnailCached: (bookId: number) => void;
}

/** One list row, for a comic or any other type of item. */
export function ItemRow({
  entryId,
  item,
  comicCover,
  coverUrl,
  showType = false,
  locations,
  isFirst,
  isLast,
  orderingDisabled,
  readOnly = false,
  onToggleComplete,
  onOwnedChange,
  onMove,
  onLocationChange,
  onRemove,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onThumbnailCached,
}: Props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: entryId,
    disabled: orderingDisabled,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const { title } = item;
  const typeLocations = locationsFor(item.type, locations);

  let cover: ReactNode;
  if (item.type !== 'comic') {
    cover = <LinkedCover key={coverUrl} url={coverUrl ?? null} icon={MEDIA_TYPES[item.type].icon} />;
  } else if (comicCover?.sourceUrl) {
    cover = (
      <BookThumbnail
        bookId={item.id}
        sourceUrl={comicCover.sourceUrl}
        cachedAt={comicCover.cachedAt}
        onCached={onThumbnailCached}
      />
    );
  } else {
    cover = <div className="book-thumbnail book-thumbnail-placeholder" />;
  }

  return (
    <div ref={setNodeRef} style={style} className={`book-row${item.completed ? ' book-row-completed' : ''}`}>
      <input
        type="checkbox"
        className="book-complete-checkbox"
        checked={item.completed}
        disabled={readOnly}
        onChange={(e) => onToggleComplete(item, e.target.checked)}
        aria-label={`Mark ${title} complete`}
      />

      <div className="book-nav-buttons">
        <button type="button" disabled={isFirst || orderingDisabled} onClick={() => onMove(entryId, 'up')} aria-label="Move up">
          ▲
        </button>
        <button type="button" disabled={isLast || orderingDisabled} onClick={() => onMove(entryId, 'down')} aria-label="Move down">
          ▼
        </button>
      </div>

      {cover}

      <div className="book-title">
        {showType && (
          <span className="item-type" role="img" aria-label={MEDIA_TYPES[item.type].singular} title={MEDIA_TYPES[item.type].singular}>
            {MEDIA_TYPES[item.type].icon}
          </span>
        )}
        {item.url ? (
          <a href={item.url} target="_blank" rel="noreferrer">
            {title}
          </a>
        ) : (
          title
        )}
      </div>

      <div className="book-meta">
        <div className="book-publisher">{item.creator}</div>
        {item.released && <div className="book-publish-date">{item.released}</div>}
        {item.progress && <div className="item-progress">{item.progress}</div>}
      </div>

      <div className="item-source">
        <div className="book-locations">
          {(item.type === 'comic' || typeLocations.length > 0) &&
            item.locationIds.map((locationId, idx) => (
              <select
                key={idx}
                value={locationId ?? ''}
                disabled={readOnly}
                onChange={(e) =>
                  onLocationChange(item, (idx + 1) as 1 | 2, e.target.value ? Number(e.target.value) : null)
                }
                aria-label={`Location ${idx + 1}`}
              >
                <option value="">—</option>
                {typeLocations.map((loc) => (
                  <option key={loc.location_id} value={loc.location_id}>
                    {loc.location_name}
                  </option>
                ))}
              </select>
            ))}
        </div>
        <label className="item-owned">
          <input
            type="checkbox"
            checked={item.owned}
            disabled={readOnly}
            onChange={(e) => onOwnedChange(item, e.target.checked)}
          />
          Owned
        </label>
      </div>

      <NoteList
        notes={item.notes}
        readOnly={readOnly}
        onAdd={(text) => onAddNote(item, text)}
        onUpdate={onUpdateNote}
        onDelete={onDeleteNote}
      />

      <button
        type="button"
        className="drag-handle"
        aria-label="Drag to reorder"
        disabled={orderingDisabled}
        title={orderingDisabled ? 'Requires network' : undefined}
        {...attributes}
        {...listeners}
      >
        ☰
      </button>

      <button
        type="button"
        className="book-delete-button"
        aria-label={`Remove ${title} from list`}
        title={readOnly ? 'Requires network' : 'Remove from list'}
        disabled={readOnly}
        onClick={() => onRemove(entryId, title)}
      >
        🗑
      </button>
    </div>
  );
}
