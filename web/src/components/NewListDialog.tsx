import { useState, type FormEvent } from 'react';
import { ADDABLE_TYPES, MEDIA_TYPES, capitalize } from '../lib/mediaTypes';
import type { ListType } from '../lib/types';
import { Dialog } from './Dialog';

interface Props {
  /** Rejects with a message to show if the list can't be created. */
  onCreate: (name: string, type: ListType) => Promise<void>;
  onClose: () => void;
}

export function NewListDialog({ onCreate, onClose }: Props) {
  const [name, setName] = useState('');
  const [type, setType] = useState<ListType>('mixed');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onCreate(name.trim(), type);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create list.');
      setSaving(false);
    }
  }

  return (
    <Dialog title="New list" onClose={onClose}>
      <form className="item-form" onSubmit={handleSubmit}>
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label>
          What it holds
          <select value={type} onChange={(e) => setType(e.target.value as ListType)}>
            <option value="mixed">Mixed: anything</option>
            {ADDABLE_TYPES.map((option) => (
              <option key={option} value={option}>
                {`${MEDIA_TYPES[option].icon} Only ${MEDIA_TYPES[option].plural}`}
              </option>
            ))}
          </select>
        </label>
        {type !== 'mixed' && (
          <p className="item-form-hint">{`${capitalize(MEDIA_TYPES[type].plural)} are all you'll be able to add to this list.`}</p>
        )}
        {error && <p className="field-error">{error}</p>}
        <div className="modal-actions">
          <span className="modal-actions-spacer" />
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="modal-primary" disabled={!name.trim() || saving}>
            {saving ? 'Creating…' : 'Create list'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
