import { useState } from 'react';

interface Props {
  url: string | null;
  icon: string;
}

/** A cover on someone else's site. Shows the type's icon when there is none or it doesn't load. */
export function LinkedCover({ url, icon }: Props) {
  const [failed, setFailed] = useState(false);

  if (!url || failed) {
    return (
      <div className="book-thumbnail item-cover-placeholder" aria-hidden="true">
        {icon}
      </div>
    );
  }
  return (
    <img
      className="book-thumbnail"
      src={url}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
