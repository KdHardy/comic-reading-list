/** Types the extension can add so far. Same names and icons as web/src/lib/mediaTypes.ts. */
const MEDIA_TYPES = {
  comic: { singular: 'comic', plural: 'comics', icon: '💬' },
  book: { singular: 'book', plural: 'books', icon: '📖' },
};

/** Comic-only adapters, and items queued before other types existed, don't say. */
function mediaTypeOf(item) {
  return item.mediaType ?? 'comic';
}

/** Whether a captured item has what it takes to be saved as this type. */
function canBe(item, mediaType) {
  return Boolean(mediaType === 'comic' ? item.series : item.title);
}

function listAccepts(list, items) {
  return list.list_type === 'mixed' || items.every((item) => mediaTypeOf(item) === list.list_type);
}

/** "1 book", "2 comics and 1 book" */
function describeCounts(counts) {
  return Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `${count} ${count === 1 ? MEDIA_TYPES[type].singular : MEDIA_TYPES[type].plural}`)
    .join(' and ');
}
