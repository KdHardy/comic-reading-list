import type { ListWording } from '../lib/mediaTypes';

interface Props {
  wording: ListWording;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function HideReadToggle({ wording, checked, onChange }: Props) {
  return (
    <label className="hide-read-toggle">
      <span className="hide-read-toggle-label">Hide {wording.finished}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={`Hide ${wording.finished} ${wording.plural}`}
      />
    </label>
  );
}
