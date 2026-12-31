import { useState, type FormEvent } from 'react';
import { addItemToList, searchMedia } from '../lib/api';
import { MEDIA_TYPES } from '../lib/mediaTypes';
import type { NewItem } from '../lib/types';
import { Dialog } from './Dialog';
import { LinkedCover } from './LinkedCover';

interface Props {
  listId: number;
  onAdded: () => void;
  onClose: () => void;
}

type Outcome = 'adding' | 'added' | 'already';

const OUTCOME_LABELS: Record<Outcome, string> = {
  adding: 'Adding…',
  added: '✓ Added',
  already: 'Already on this list',
};

const EMPTY_FORM = { title: '', creator: '', year: '' };

/** Search for books and add them, or type one in. Stays open so several can be added. */
export function AddBookDialog({ listId, onAdded, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<NewItem[] | null>(null);
  const [outcomes, setOutcomes] = useState<Record<number, Outcome>>({});
  const [manual, setManual] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function showError(e: unknown, fallback: string) {
    setError(e instanceof Error ? e.message : fallback);
  }

  async function add(item: NewItem): Promise<Outcome> {
    const { already_on_list } = await addItemToList(listId, item);
    if (!already_on_list) onAdded();
    return already_on_list ? 'already' : 'added';
  }

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    setSearching(true);
    setError(null);
    setMessage(null);
    try {
      setResults(await searchMedia('book', query.trim()));
      setOutcomes({});
    } catch (err) {
      setResults(null);
      showError(err, 'Search failed.');
    } finally {
      setSearching(false);
    }
  }

  async function handleAddResult(index: number, item: NewItem) {
    setError(null);
    setOutcomes((prev) => ({ ...prev, [index]: 'adding' }));
    try {
      const outcome = await add(item);
      setOutcomes((prev) => ({ ...prev, [index]: outcome }));
    } catch (err) {
      setOutcomes(({ [index]: _, ...rest }) => rest);
      showError(err, 'Failed to add.');
    }
  }

  async function handleAddManual(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    const title = form.title.trim();
    try {
      const outcome = await add({
        media_type: 'book',
        title,
        creator: form.creator.trim(),
        release_year: form.year ? Number(form.year) : null,
      });
      setMessage(outcome === 'added' ? `Added “${title}”.` : `“${title}” is already on this list.`);
      setForm(EMPTY_FORM);
    } catch (err) {
      showError(err, 'Failed to add.');
    } finally {
      setSaving(false);
    }
  }

  function openManual() {
    // Whatever was searched for is most likely the title.
    setForm({ ...EMPTY_FORM, title: query.trim() });
    setManual(true);
    setError(null);
    setMessage(null);
  }

  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm((prev) => ({ ...prev, [key]: e.target.value })),
  });

  return (
    <Dialog title="Add books" onClose={onClose}>
      {manual ? (
        <form className="item-form" onSubmit={handleAddManual}>
          <label>
            Title
            <input {...field('title')} autoFocus />
          </label>
          <label>
            Author
            <input {...field('creator')} />
          </label>
          <label>
            Year (optional)
            <input {...field('year')} type="number" min={1} max={2200} step={1} />
          </label>
          <div className="modal-actions">
            <button type="button" onClick={() => setManual(false)}>
              Back to search
            </button>
            <span className="modal-actions-spacer" />
            <button
              type="submit"
              className="modal-primary"
              disabled={!form.title.trim() || !form.creator.trim() || saving}
            >
              {saving ? 'Adding…' : 'Add book'}
            </button>
          </div>
        </form>
      ) : (
        <>
          <form className="item-search" onSubmit={handleSearch}>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Title, author or both"
              aria-label="Search for a book"
              maxLength={200}
              autoFocus
            />
            <button type="submit" disabled={!query.trim() || searching}>
              {searching ? 'Searching…' : 'Search'}
            </button>
          </form>
          {results && (
            <ul className="item-results">
              {results.map((item, index) => (
                <li key={item.identifiers?.[0]?.source_id ?? index}>
                  <LinkedCover url={item.cover_url ?? null} icon={MEDIA_TYPES.book.icon} />
                  <div className="item-result-text">
                    <div className="book-title">{item.title}</div>
                    <div className="book-meta">
                      {[item.creator ?? 'Unknown author', item.release_year].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={outcomes[index] !== undefined}
                    onClick={() => void handleAddResult(index, item)}
                    aria-label={outcomes[index] ? undefined : `Add ${item.title}`}
                  >
                    {outcomes[index] ? OUTCOME_LABELS[outcomes[index]] : 'Add'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {results?.length === 0 && <p className="item-form-hint">Nothing found.</p>}
        </>
      )}

      {message && (
        <p className="item-form-hint" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      {!manual && (
        <div className="modal-actions">
          <button type="button" onClick={openManual}>
            Enter it myself
          </button>
          <span className="modal-actions-spacer" />
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      )}
    </Dialog>
  );
}
