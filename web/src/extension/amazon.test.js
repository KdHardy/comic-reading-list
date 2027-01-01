import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';
import source from '../../../extension/src/adapters/amazonComixology.js?raw';

// Made-up pages with the parts of Amazon's layout that the adapter reads. Its pages are too large,
// and not ours, to keep here.

function load(path, html) {
  const { window } = new JSDOM(html, { url: `https://www.amazon.com${path}`, runScripts: 'outside-only' });
  let adapter;
  window.initAdapter = (given) => {
    adapter = given;
  };
  window.eval(source);
  return adapter;
}

const title = (text) => `<span id="productTitle">  ${text}  </span>`;
const byline = (...people) =>
  `<div id="bylineInfo">by ${people
    .map(
      ([name, role]) =>
        `<span class="author notFaded"><a class="a-link-normal" href="/e/1">${name}</a>
         <span class="contribution"><span class="a-color-secondary">(${role})${','} </span></span></span>`
    )
    .join('')}</div>`;
const breadcrumbs = (...names) =>
  `<div id="wayfinding-breadcrumbs_feature_div"><ul>${names.map((n) => `<li><a>${n}</a></li>`).join('<li>›</li>')}</ul></div>`;
const bullets = (details) =>
  `<div id="detailBullets_feature_div"><ul>${Object.entries(details)
    .map(
      ([label, value]) =>
        `<li><span class="a-list-item"><span class="a-text-bold">${label}
         \u200f : \u200e </span> <span>${value}</span></span></li>`
    )
    .join('')}</ul></div>`;
const table = (details) =>
  `<table id="productDetailsTable">${Object.entries(details)
    .map(([label, value]) => `<tr><th> ${label} </th><td> \u200e${value} </td></tr>`)
    .join('')}</table>`;
const cover = '<img id="landingImage" src="https://m.media-amazon.com/images/I/cover.jpg">';

it('reads a print book', () => {
  const adapter = load(
    '/Overstory-Novel-Richard-Powers/dp/039335668X/ref=sr_1_1?keywords=overstory',
    title('The Overstory: A Novel') +
      byline(['Richard Powers', 'Author']) +
      breadcrumbs('Books', 'Literature &amp; Fiction', 'Genre Fiction') +
      cover +
      bullets({
        Publisher: 'W. W. Norton &amp; Company; Reprint edition (April 2, 2019)',
        'Publication date': 'April 2, 2019',
        'ISBN-10': '039335668X',
      })
  );
  expect(adapter.getPageType()).toBe('detail');
  expect(adapter.parseDetailPage()).toMatchObject({
    mediaType: 'book',
    title: 'The Overstory',
    creator: 'Richard Powers',
    releaseDate: '2019-04-02',
    coverUrl: 'https://m.media-amazon.com/images/I/cover.jpg',
    url: 'https://www.amazon.com/dp/039335668X',
    identifiers: [{ source: 'amazon', source_id: '039335668X' }],
    publisher: 'W. W. Norton & Company',
  });
});

it('reads an audiobook, leaving out the narrator', () => {
  const adapter = load(
    '/dp/B002V0QUOC',
    title('Wolf Hall: A Novel (Wolf Hall Trilogy, Book 1)') +
      byline(['Hilary Mantel', 'Author'], ['Simon Slater', 'Narrator'], ['Macmillan Audio', 'Publisher']) +
      table({ 'Listening Length': '24 hours', 'Audible.com Release Date': 'October 13, 2009', Publisher: 'Macmillan Audio' })
  );
  expect(adapter.parseDetailPage()).toMatchObject({
    mediaType: 'book',
    title: 'Wolf Hall',
    creator: 'Hilary Mantel',
    releaseDate: '2009-10-13',
    publisher: 'Macmillan Audio',
  });
});

it('reads a comic issue as before', () => {
  const adapter = load(
    '/gp/product/B08XYZ1234',
    title('Daredevil (2019-2021) #31') +
      byline(['Chip Zdarsky', 'Author'], ['Mike Hawthorne', 'Artist']) +
      breadcrumbs('Kindle Store', 'Kindle eBooks') +
      cover +
      bullets({ Publisher: 'Marvel (June 23, 2021)', 'Publication date': 'June 23, 2021' })
  );
  expect(adapter.parseDetailPage()).toMatchObject({
    mediaType: 'comic',
    series: 'Daredevil',
    volume: '2019-2021',
    number: '31',
    publisher: 'Marvel',
    publishDate: '2021-06-23',
    thumbnail: 'https://m.media-amazon.com/images/I/cover.jpg',
  });
});

it.each([
  ['a comics category', 'Saga Volume 1', breadcrumbs('Books', 'Comics &amp; Graphic Novels'), 'comic'],
  ['manga', 'One Piece, Vol. 1', breadcrumbs('Kindle Store', 'Comics, Manga &amp; Graphic Novels'), 'comic'],
  ['a comics best-seller rank', 'Saga Volume 1', bullets({ 'Best Sellers Rank': '#9 in Image Comics &amp; Graphic Novels' }), 'comic'],
  ['an issue number alone', 'Saga #1', '', 'comic'],
  ['a place in a series', 'Leviathan Wakes (The Expanse, #1)', breadcrumbs('Books', 'Science Fiction'), 'book'],
])('tells comics from books by %s', (_, name, rest, expected) => {
  const adapter = load('/dp/B000000001', title(name) + byline(['Someone', 'Author']) + rest);
  expect(adapter.parseDetailPage().mediaType).toBe(expected);
});

it.each([
  ['1984 (Signet Classics)', '1984'],
  ['Station Eleven: A novel', 'Station Eleven'],
  ['Pachinko (National Book Award Finalist)', 'Pachinko'],
  ['The Hobbit (Illustrated)', 'The Hobbit (Illustrated)'],
  ['Cloud Cuckoo Land', 'Cloud Cuckoo Land'],
])('tidies the title %s', (given, expected) => {
  expect(load('/dp/B000000001', title(given)).parseDetailPage().title).toBe(expected);
});

it('ignores other products, and pages that are not products', () => {
  const movie = title('Dune (4K Ultra HD)') + byline(['Denis Villeneuve', 'Director'], ['Zendaya', 'Actor']);
  expect(load('/dp/B000000002', movie).getPageType()).toBeNull();
  expect(load('/dp/B000000003', title('Toaster') + table({ Brand: 'Acme' })).getPageType()).toBeNull();
  expect(load('/s?k=dune', '<h1>Results</h1>').getPageType()).toBeNull();
});
