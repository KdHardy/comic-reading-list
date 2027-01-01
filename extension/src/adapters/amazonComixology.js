/**
 * Adapter for Amazon product pages: comics (Comixology issues are sold as Kindle books) and
 * prose books in print, Kindle and Audible editions.
 *
 * It returns the fields for both, plus its best guess in `mediaType`, so a wrong guess can be
 * corrected in the popup. Other products aren't recognized.
 *
 * Amazon publishes no structured data, so this depends on its page layout.
 * Tests: web/src/extension/amazon.test.js.
 */
(function () {
  const AUTHOR_ROLES = /\b(author|writer)\b/i;
  const BOOK_ROLES = /\b(author|writer|editor|illustrator|artist|narrator|translator|penciller|inker|colou?rist|letterer)\b/i;
  const COMIC_CATEGORIES = /\b(comics?|manga|graphic novels?)\b/i;
  const MAX_AUTHORS = 3;

  function getPageType() {
    return document.querySelector('#productTitle') && (isIssue(titleText()) || isBookProduct()) ? 'detail' : null;
  }

  function isBookProduct() {
    return (
      contributors().some(({ role }) => BOOK_ROLES.test(role)) ||
      ['ISBN-10', 'ISBN-13', 'Print length', 'Listening Length'].some((label) => detailValue(label))
    );
  }

  function parseDetailPage() {
    const title = titleText();
    const asin = productId();
    const releaseDate = normalizeDate(
      detailValue('Publication date') ?? detailValue('Audible.com Release Date') ?? dateInPublisher()
    );
    const cover =
      document.querySelector('#landingImage, #ebooksImgBlkFront, #imgBlkFront, #main-image')?.getAttribute('src') ?? null;
    // Until a picture loads, Amazon puts a tiny placeholder in the page itself.
    const coverUrl = cover?.startsWith('https://') ? cover : null;

    return {
      mediaType: isIssue(title) || isInComicsCategory() ? 'comic' : 'book',

      // As a comic
      ...parseIssueTitle(title),
      publisher: publisher(),
      publishDate: releaseDate,
      thumbnail: coverUrl,

      // As a book
      title: bookTitle(title),
      creator: authors(),
      releaseDate,
      coverUrl,
      url: asin ? `https://www.amazon.com/dp/${asin}` : location.origin + location.pathname,
      identifiers: asin ? [{ source: 'amazon', source_id: asin }] : [],
    };
  }

  // Amazon scatters invisible text-direction marks around its labels and values.
  function clean(text) {
    return (text ?? '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim();
  }

  function titleText() {
    return clean(document.querySelector('#productTitle')?.textContent);
  }

  function productId() {
    const fromUrl = location.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/(?:[a-z-]+\/)?([A-Z0-9]{10})(?=\/|$)/i);
    return (fromUrl?.[1] ?? document.querySelector('input#ASIN')?.value ?? '').trim().toUpperCase() || null;
  }

  /** "Richard Powers (Author), Suzanne Toren (Narrator)" */
  function contributors() {
    return Array.from(document.querySelectorAll('#bylineInfo .author')).map((el) => ({
      name: clean(el.querySelector('a')?.textContent),
      role: clean(el.querySelector('.contribution')?.textContent),
    }));
  }

  function authors() {
    const people = contributors().filter(({ name }) => name);
    const writers = people.filter(({ role }) => AUTHOR_ROLES.test(role));
    const names = (writers.length > 0 ? writers : people.slice(0, 1)).map(({ name }) => name);
    return [...new Set(names)].slice(0, MAX_AUTHORS).join(', ') || clean(detailValue('Author')) || null;
  }

  // Product details are a bullet list ("Publisher : Marvel") or a table, depending on the product.
  function detailValue(label) {
    const wanted = label.toLowerCase();
    for (const row of document.querySelectorAll('#detailBullets_feature_div li, [id^="productDetails"] tr, #audibleProductDetails tr')) {
      const heading = row.querySelector('th');
      const [key, ...rest] = heading
        ? [clean(heading.textContent), clean(row.querySelector('td')?.textContent)]
        : clean(row.textContent).split(':');
      if (key.trim().toLowerCase() === wanted) return rest.join(':').trim() || null;
    }
    return null;
  }

  // "W. W. Norton & Company; Reprint edition (April 2, 2019)"
  function publisher() {
    return detailValue('Publisher')?.replace(/\s*\([^()]*\d{4}\)$/, '').replace(/;[^;]*$/, '').trim() || null;
  }

  function dateInPublisher() {
    return detailValue('Publisher')?.match(/\(([^()]*\d{4})\)$/)?.[1] ?? null;
  }

  // A number in brackets is a book's place in its series: "Some Novel (Some Series, #2)".
  function isIssue(title) {
    return /#\d/.test(title.replace(/\([^)]*\)/g, ''));
  }

  function isInComicsCategory() {
    const breadcrumbs = clean(document.querySelector('#wayfinding-breadcrumbs_feature_div')?.textContent);
    return COMIC_CATEGORIES.test(breadcrumbs || detailValue('Best Sellers Rank') || '');
  }

  // "Daredevil (2019-2021) #31" -> series/volume(year range)/number.
  function parseIssueTitle(text) {
    const match = text.match(/^(.*?)\s*\(([\d]{4}(?:-[\d]{4})?-?)\)\s*#(\d+[A-Za-z]?)/);
    if (match) return { series: match[1].trim(), volume: match[2], number: match[3] };
    return { series: text, volume: null, number: null };
  }

  // Drop what sellers add, so the title matches the same book found by search:
  // "The Overstory: A Novel (Some Series Book 1)" -> "The Overstory".
  function bookTitle(text) {
    let title = text;
    for (let before = null; before !== title; ) {
      before = title;
      title = title
        .replace(/\s*[([][^()[\]]*\b(book|books|vol|volume|series|edition|classics|trilogy|novel|library|#?\d+)\b[^()[\]]*[)\]]$/i, '')
        .replace(/\s*:\s*an? (novel|memoir|thriller|mystery)$/i, '');
    }
    return title || text;
  }

  function normalizeDate(text) {
    if (!text) return null;
    const parsed = new Date(`${text} UTC`);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  }

  initAdapter({ getPageType, parseDetailPage });
})();
