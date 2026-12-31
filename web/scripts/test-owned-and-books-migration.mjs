import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDatabase, readMigration, readSchema } from './production-db.mjs';

const migration = readMigration('0017_owned_and_books.sql');
const SECRET = 'test-secret';
const db = await createDatabase({ last: 16 });
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const value = async (sql, params) => Object.values((await rows(sql, params))[0] ?? {})[0];
const call = (name, ...args) =>
  value(`select ${name}(${[SECRET, ...args].map((_, i) => `$${i + 1}`).join(', ')})`, [SECRET, ...args]);

await db.exec(`
  insert into app_secret (secret) values ('${SECRET}');
  insert into reading_list (list_id, list_name) values (1, 'Mixed');
  insert into book (book_id, series, location1_id, location2_id) values
    (1, 'Local first', 1, null), (2, 'Local second', 5, 1), (3, 'Elsewhere', 2, null), (4, 'Nowhere', null, null);
  insert into list_entry (entry_id, list_id, entry_type, book_id, read_order) values (1, 1, 'book', 1, 10);
  select setval('reading_list_list_id_seq', 1);
  select setval('list_entry_entry_id_seq', 1);
`);
const owned = async () => (await rows('select book_id from book where owned order by 1')).map((r) => r.book_id);
const comicsWithoutOwned = () => rows(`select to_jsonb(b) - 'owned' as x from book b order by book_id`);
const before = await comicsWithoutOwned();

// Local means owned, and nothing else about a comic changes.
await db.exec(migration);
assert.deepEqual(await owned(), [1, 2]);
assert.deepEqual(await comicsWithoutOwned(), before);

// Running it again keeps changes made since.
await call('set_book_owned', 1, false);
await call('set_book_owned', 3, true);
const schema = await readSchema(db);
const { capturedAt, postgres, lastMigration, ...production } = JSON.parse(
  readFileSync(new URL('./fixtures/production-schema.json', import.meta.url), 'utf8')
);
assert.equal(lastMigration, 17);
assert.deepEqual(schema, production, 'the repo builds the schema production has');
await db.exec(migration);
assert.deepEqual(await readSchema(db), schema);
assert.deepEqual(await owned(), [2, 3]);

// Choosing Local marks a comic as owned; leaving it doesn't undo that.
await call('set_book_location', 4, 1, 1);
await call('set_book_location', 4, 1, 2);
await call('set_book_location', 1, 2, 3);
assert.deepEqual(await owned(), [2, 3, 4]);

assert.deepEqual(
  (await rows(`select location_name from location where media_type = 'book' order by location_id`)).map((r) => r.location_name),
  ['Hardback', 'Paperback', 'Kindle', 'Kobo', 'Audible', 'Libby']
);

// Both sample lists can be added; the book they share is one item.
const added = {};
for (const file of ['nyt-best-books-21st-century.json', 'nyt-best-book-past-125-years.json']) {
  const { name, books } = JSON.parse(readFileSync(new URL(`../../docs/sample-lists/${file}`, import.meta.url), 'utf8'));
  const listId = await call('create_list', name, 'book');
  for (const { title, author } of books) {
    const result = await call(
      'add_item_to_list', listId, JSON.stringify({ media_type: 'book', title, creator: author })
    );
    assert.equal(result.already_on_list, false, title);
    (added[title] ??= []).push(result.item_id);
  }
  assert.equal(await value('select count(*)::int from list_entry where list_id = $1', [listId]), books.length);
}
assert.equal(await value('select count(*)::int from media_item'), 124);
assert.equal(new Set(added['The Overstory']).size, 1);

// Owned on items, and revert.
const { item_id: id, entry_id: entryId } = await call(
  'add_item_to_list', 1, JSON.stringify({ media_type: 'book', title: 'The Overstory', creator: 'Richard Powers' })
);
const itemOwned = () => value('select owned from media_item where item_id = $1', [id]);
assert.equal(await itemOwned(), false);
await call('set_item_owned', id, true);
const comic = { entry_id: 1, book_id: 1, read_order: 10, completed: false };
const item = { entry_id: entryId, item_id: id, read_order: 20, status: 'not_started' };
const revert = (books, items) =>
  call('revert_list_entries_v2', 1, JSON.stringify({ books, items, dividers: [] }));
await revert([comic], [item]); // an open tab from before this change
assert.deepEqual([await itemOwned(), (await owned()).includes(1)], [true, false]);
await revert([{ ...comic, owned: true }], [{ ...item, owned: false }]);
assert.deepEqual([await itemOwned(), (await owned()).includes(1)], [false, true]);
await assert.rejects(call('set_item_owned', 9999, true), /not found/);
await assert.rejects(call('set_book_owned', 9999, true), /not found/);

// The search allowance is per provider and per minute.
const take = (provider) => value('select take_media_search($1, 2)', [provider]);
assert.deepEqual([await take('a'), await take('a'), await take('a'), await take('b')], [true, true, false, true]);
await db.exec(`update media_search_usage set minute = minute - interval '1 minute'`);
assert.equal(await take('a'), true);

for (const role of ['anon', 'authenticated']) {
  await db.exec(`set role ${role}`);
  await assert.rejects(db.query(`select set_item_owned('wrong', 1, true)`), /unauthorized/);
  await assert.rejects(db.query(`select set_book_owned('wrong', 1, true)`), /unauthorized/);
  await assert.rejects(db.query(`select take_media_search('a', 100)`), /permission denied/);
  await assert.rejects(db.query('select * from media_search_usage'), /permission denied/);
  await db.exec('reset role');
}
await db.close();
console.log('owned and books migration tests passed');
