import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { createDatabase, readMigration, readSchema } from './production-db.mjs';

const migration = readMigration('0016_media_items.sql');
const production = JSON.parse(
  readFileSync(new URL('./fixtures/production-schema.json', import.meta.url), 'utf8')
);
const SECRET = 'test-secret';

// Comics, dividers, notes and locations as they exist before the migration.
const existingData = `
  insert into app_secret (secret) values ('${SECRET}');
  insert into reading_list (list_id, list_name) values (1, 'Bat-Family'), (2, 'X-Men');
  select setval('reading_list_list_id_seq', 2);
  insert into book (book_id, series, number, publisher, completed, completed_date, location1_id) values
    (1, 'Batgirl', '1', 'DC Comics', true, '2026-01-02', 3),
    (2, 'Batgirl', '2', 'DC Comics', false, null, null),
    (3, 'X-Men', '1', 'Marvel', false, null, null);
  select setval('book_book_id_seq', 3);
  insert into list_entry (entry_id, list_id, entry_type, book_id, divider_name, read_order) values
    (1, 1, 'book', 1, null, 10),
    (2, 1, 'divider', null, 'Part two', 20),
    (3, 1, 'book', 2, null, 30),
    (4, 2, 'book', 3, null, 10);
  select setval('list_entry_entry_id_seq', 4);
  insert into reading_order (list_id, book_id, read_order) values (1, 1, 10), (1, 2, 30), (2, 3, 10);
  insert into note (book_id, note_text) values (1, 'Read the annual first');
`;

// Built once, then copied for each test.
const template = await createDatabase({ last: 15 });
await template.exec(existingData);
await template.exec(migration);
const migratedSchema = await readSchema(template);
const templateData = await template.dumpDataDir('none');
await template.close();

async function setUp() {
  const db = await PGlite.create({ loadDataDir: templateData });

  const rows = async (sql, params) => (await db.query(sql, params)).rows;
  const value = async (sql, params) => Object.values((await rows(sql, params))[0] ?? {})[0];
  const call = (name, ...args) =>
    value(`select ${name}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args);
  return {
    db,
    rows,
    value,
    call: (name, ...args) => call(name, SECRET, ...args),
    add: (listId, item) => call('add_item_to_list', SECRET, listId, JSON.stringify(item)),
    item: async (id) => (await rows('select * from media_item where item_id = $1', [id]))[0],
  };
}

const existingTables = ['book', 'note', 'reading_order', 'list_entry', 'reading_list', 'location'];

async function snapshotTables(db, columns) {
  const result = {};
  for (const table of existingTables) {
    const list = columns[table].map((column) => column.split(' ')[0]).sort().join(', ');
    result[table] = (await db.query(`select ${list} from ${table} order by ${list}`)).rows;
  }
  return result;
}

const tests = {
  async 'the repo builds the schema production has'() {
    const { capturedAt, postgres, lastMigration, ...expected } = production;
    assert.equal(lastMigration, 16);
    assert.deepEqual(migratedSchema, expected);
  },

  async 'the migration keeps existing data and can run twice, on both schema variants'() {
    for (const productionShape of [true, false]) {
      const db = await createDatabase({ last: 15, productionShape });
      await db.exec(existingData);
      const { columns } = await readSchema(db);
      const before = await snapshotTables(db, columns);
      await db.exec(migration);
      const schema = await readSchema(db);
      await db.exec(migration);
      assert.deepEqual(await readSchema(db), schema);
      assert.deepEqual(await snapshotTables(db, columns), before);

      const entryChecks = schema.constraints.filter((c) => /^list_entry .*CHECK/.test(c));
      assert.equal(entryChecks.length, 1, 'one entry check, whatever the old ones were called');
      const lists = await db.query('select distinct list_type, is_ranked from reading_list');
      assert.deepEqual(lists.rows, [{ list_type: 'mixed', is_ranked: false }]);
      const locations = await db.query('select distinct media_type from location');
      assert.deepEqual(locations.rows, [{ media_type: 'comic' }]);
      await db.close();
    }
  },

  async 'new lists are mixed unless a type is chosen'() {
    const { db, rows, call } = await setUp();
    await call('create_reading_list', 'From the extension');
    await call('create_list', 'No type given');
    await call('create_list', 'Blank type', '');
    await call('create_list', 'Mixed', 'mixed');
    await call('create_list', '  Top games ', 'game', true);
    assert.deepEqual(
      await rows('select list_name, list_type, is_ranked from reading_list where list_id > 2 order by list_id'),
      [
        { list_name: 'From the extension', list_type: 'mixed', is_ranked: false },
        { list_name: 'No type given', list_type: 'mixed', is_ranked: false },
        { list_name: 'Blank type', list_type: 'mixed', is_ranked: false },
        { list_name: 'Mixed', list_type: 'mixed', is_ranked: false },
        { list_name: 'Top games', list_type: 'game', is_ranked: true },
      ]
    );
    await assert.rejects(call('create_list', 'Bad', 'vinyl'), /list_type_check/);
    await assert.rejects(call('create_list', ' '), /cannot be blank/);
    await db.close();
  },

  async 'mixed lists take anything, limited lists only their type'() {
    const { db, value, call, add } = await setUp();
    await add(1, { media_type: 'book', title: 'Piranesi', creator: 'Susanna Clarke' });
    await add(1, { media_type: 'game', title: 'Hades', creator: 'Supergiant' });
    await call('add_book_to_list', 1, 'Batgirl', 'DC Comics', null, '3');
    assert.equal(await value(`select count(*)::int from list_entry where list_id = 1`), 6);

    const games = await call('create_list', 'Games', 'game');
    await add(games, { media_type: 'game', title: 'Hades', creator: 'Supergiant' });
    await assert.rejects(
      add(games, { media_type: 'book', title: 'Piranesi', creator: 'Susanna Clarke' }),
      /limited to type "game", so it can't take type "book"/
    );
    await assert.rejects(call('add_book_to_list', games, 'Silk'), /can't take type "comic"/);
    assert.equal(await value(`select count(*)::int from book where series = 'Silk'`), 0);

    const comics = await call('create_list', 'Comics', 'comic');
    await call('add_book_to_list', comics, 'Silk');
    await assert.rejects(add(comics, { media_type: 'game', title: 'Hades' }), /can't take type "game"/);
    await db.close();
  },

  async 'a list can be limited later only if everything on it fits'() {
    const { db, value, call, add } = await setUp();
    const typeOf = (id) => value('select list_type from reading_list where list_id = $1', [id]);
    await call('set_list_type', 1, 'comic'); // dividers don't count against it
    assert.equal(await typeOf(1), 'comic');
    await call('set_list_type', 1, 'mixed');
    await add(1, { media_type: 'movie', title: 'Alien', creator: 'Ridley Scott' });
    await assert.rejects(call('set_list_type', 1, 'comic'), /1 of its items are another type/);
    await assert.rejects(call('set_list_type', 1, 'movie'), /2 of its items are another type/);
    assert.equal(await typeOf(1), 'mixed');
    await assert.rejects(call('set_list_type', 99, 'comic'), /not found/);
    await db.close();
  },

  async 'the same item from two sources is one item'() {
    const { db, value, add, item } = await setUp();
    const amazon = await add(1, {
      media_type: 'book', title: "The Hitchhiker’s Guide to the Galaxy", creator: 'Douglas Adams',
      release_year: 2007, identifiers: [{ source: 'ASIN', source_id: 'B000XUBC2C' }],
    });
    assert.deepEqual([amazon.created, amazon.already_on_list], [true, false]);
    const search = await add(2, {
      media_type: 'book', title: "the hitchhiker's guide to the galaxy", creator: 'Douglas  Adams',
      release_year: 1979, cover_url: 'https://covers.example/1.jpg',
      identifiers: [{ source: 'openlibrary', source_id: 'OL2163649W' }],
    });
    assert.equal(search.item_id, amazon.item_id);
    assert.deepEqual([search.created, search.already_on_list], [false, false]);

    // Gaps are filled; what was there stays.
    const saved = await item(amazon.item_id);
    assert.equal(saved.title, 'The Hitchhiker’s Guide to the Galaxy');
    assert.equal(saved.release_year, 2007);
    assert.equal(saved.cover_url, 'https://covers.example/1.jpg');

    // The item now answers to either identifier, whatever the title says.
    const again = await add(2, {
      media_type: 'book', title: 'H2G2', identifiers: [{ source: 'openlibrary', source_id: 'OL2163649W' }],
    });
    assert.deepEqual(again, { ...search, already_on_list: true });
    assert.equal(await value('select count(*)::int from media_item'), 1);
    await db.close();
  },

  async 'anything less certain is a new item'() {
    const { db, add } = await setUp();
    const id = async (item) => (await add(1, item)).item_id;
    const different = async (a, b, why) => assert.notEqual(await id(a), await id(b), why);

    const dune = { media_type: 'movie', title: 'Dune' };
    await different({ ...dune, creator: 'David Lynch' }, { ...dune, creator: 'Denis Villeneuve' }, 'creator');
    await different(dune, dune, 'no creator');
    const remake = { media_type: 'game', title: 'Resident Evil', creator: 'Capcom' };
    const original = await id({ ...remake, release_year: 1996 });
    const newer = await id({ ...remake, release_year: 2002 });
    assert.notEqual(original, newer, 'year');
    assert.equal(await id({ ...remake, release_year: 2002 }), newer);
    const undated = await id(remake);
    assert.ok(undated !== original && undated !== newer, 'no year, and two could fit');
    assert.equal(await id({ ...remake, release_year: 1996 }), original, 'the same year wins');

    const thriller = { media_type: 'music', title: 'Thriller', creator: 'Michael Jackson', release_year: 1982 };
    await different({ ...thriller, kind: 'album' }, { ...thriller, kind: 'song' }, 'album and song');
    const doom = { media_type: 'game', title: 'Doom', creator: 'id Software' };
    await different(
      { ...doom, identifiers: [{ source: 'igdb', source_id: '1' }] },
      { ...doom, identifiers: [{ source: 'igdb', source_id: '2' }] },
      'one source lists them separately'
    );
    await different(
      { media_type: 'movie', title: 'It', creator: 'Stephen King' },
      { media_type: 'book', title: 'It', creator: 'Stephen King' },
      'type'
    );
    await different(
      { media_type: 'game', title: '!!!', creator: 'A' }, { media_type: 'game', title: '???', creator: 'A' },
      'titles that are only punctuation'
    );
    await db.close();
  },

  async 'links are cleaned, and pages and videos match by link'() {
    const { db, value, add, item } = await setUp();
    const clean = (url) => value('select _clean_url($1)', [url]);
    for (const [given, expected] of [
      ['https://Example.com', 'https://example.com/'],
      ['HTTPS://example.com:443/A/b?utm_source=x&q=1&fbclid=2#part', 'https://example.com/A/b?q=1'],
      ['https://example.com/a?utm_source=x', 'https://example.com/a'],
      ['https://example.com/a?b=1&c=2&b=3', 'https://example.com/a?b=1&c=2&b=3'],
      ['http://example.com:8080/app#/list/3', 'http://example.com:8080/app#/list/3'],
      ['javascript:alert(1)', null],
      ['https://user:pw@example.com/', null],
      ['https://exa mple.com/', null],
      ['example.com', null],
      ['', null],
    ]) {
      assert.equal(await clean(given), expected, given);
    }

    const page = await add(1, { media_type: 'web_page', title: 'A', url: 'http://example.com/post/?utm_medium=y' });
    const samePage = await add(1, { media_type: 'web_page', title: 'B', url: 'https://example.com/post#top' });
    assert.equal(samePage.item_id, page.item_id);
    const otherPage = await add(1, { media_type: 'web_page', title: 'A', url: 'https://example.com/post?page=2' });
    assert.notEqual(otherPage.item_id, page.item_id);

    const video = await add(1, {
      media_type: 'youtube', title: 'V', creator: 'C', url: 'https://www.youtube.com/watch?list=PL1&v=dQw4w9WgXcQ&t=5s',
    });
    assert.equal((await item(video.item_id)).url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    for (const url of [
      'https://youtu.be/dQw4w9WgXcQ?si=abc', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ',
    ]) {
      assert.equal((await add(1, { media_type: 'youtube', title: 'V', url })).item_id, video.item_id, url);
    }
    const otherVideo = await add(1, { media_type: 'youtube', title: 'V', creator: 'C', url: 'https://youtu.be/aaaaaaaaaaa' });
    assert.notEqual(otherVideo.item_id, video.item_id);
    await db.close();
  },

  async 'unusable items are refused'() {
    const { db, value, add } = await setUp();
    for (const [item, message] of [
      [{ media_type: 'comic', title: 'Batgirl' }, /unknown item type "comic"/],
      [{ title: 'X' }, /unknown item type/],
      [{ media_type: 'book', title: ' ' }, /title cannot be blank/],
      [{ media_type: 'game', title: 'X', url: 'javascript:alert(1)' }, /not a usable web link/],
      [{ media_type: 'web_page', title: 'X' }, /needs a link/],
      [{ media_type: 'youtube', title: 'X', url: 'https://www.youtube.com/@channel' }, /not a YouTube video link/],
      [{ media_type: 'music', title: 'X' }, /media_item_kind_check/],
      [{ media_type: 'game', title: 'X', kind: 'album' }, /media_item_kind_check/],
    ]) {
      await assert.rejects(add(1, item), message, JSON.stringify(item));
    }
    await assert.rejects(add(99, { media_type: 'game', title: 'X' }), /list 99 not found/);
    assert.equal(await value('select count(*)::int from media_item'), 0);

    const { item_id: id } = await add(1, { media_type: 'game', title: 'X', cover_url: 'data:image/png;base64,AA' });
    assert.equal(await value('select cover_url from media_item where item_id = $1', [id]), null);
    await db.close();
  },

  async 'item details, status, progress, locations and notes'() {
    const { db, value, rows, call, add, item } = await setUp();
    const { item_id: id } = await add(1, {
      media_type: 'game', title: 'Hades', creator: 'Supergiant', release_date: '2020-09-17',
    });
    assert.equal((await item(id)).release_year, 2020);
    const update = (itemId, changes) => call('update_item', itemId, JSON.stringify(changes));
    await update(id, { title: 'Hades II', release_year: 2025 });
    let saved = await item(id);
    assert.deepEqual(
      [saved.title, saved.creator, saved.release_date, saved.release_year],
      ['Hades II', 'Supergiant', null, 2025]
    );
    await update(id, { creator: null });
    assert.equal((await item(id)).creator, null);
    await assert.rejects(update(id, { media_type: 'book' }), /type can't be changed/);
    await assert.rejects(update(99, {}), /not found/);

    await call('set_item_status', id, 'completed');
    const completedDate = (await item(id)).completed_date;
    assert.ok(completedDate);
    await call('set_item_status', id, 'completed');
    assert.deepEqual((await item(id)).completed_date, completedDate);
    await update(id, { title: 'Hades' });
    assert.deepEqual((await item(id)).completed_date, completedDate);
    await call('set_item_status', id, 'in_progress');
    assert.equal((await item(id)).completed_date, null);
    await assert.rejects(call('set_item_status', id, 'finished'), /status_check/);
    await assert.rejects(call('set_item_status', 99, 'completed'), /not found/);

    await call('set_item_progress', id, 40, ' Act 2 ');
    saved = await item(id);
    assert.deepEqual([saved.progress_percent, saved.progress_note], [40, 'Act 2']);
    await assert.rejects(call('set_item_progress', id, 101, null), /progress_percent/);

    // One name can belong to several types, and items only take their own type's locations.
    const steam = await value(`insert into location (media_type, location_name) values ('game', 'Hoopla') returning location_id`);
    await call('set_item_location', id, 2, steam);
    assert.equal((await item(id)).location2_id, steam);
    await assert.rejects(call('set_item_location', id, 1, 1), /not one for type "game"/);
    await assert.rejects(call('set_item_location', id, 3, steam), /slot must be/);
    await call('set_item_location', id, 2, null);
    assert.equal((await item(id)).location2_id, null);

    const note = await call('add_item_note', id, ' Try heat 5 ');
    await call('update_note', note, 'Try heat 8');
    assert.deepEqual(await rows('select book_id, note_text from note where item_id = $1', [id]), [
      { book_id: null, note_text: 'Try heat 8' },
    ]);
    await call('delete_note', note);
    await call('add_note', 2, 'Comics still take notes');
    await assert.rejects(db.query(`insert into note (note_text) values ('nobody')`), /note_owner_check/);

    const page = await add(1, { media_type: 'web_page', title: 'A', url: 'https://example.com/a' });
    const other = await add(1, { media_type: 'web_page', title: 'B', url: 'https://example.com/b' });
    await assert.rejects(update(other.item_id, { url: 'http://example.com/a/' }), /already has this link/);
    await update(page.item_id, { url: 'https://example.com/c' });
    await update(other.item_id, { url: 'https://example.com/a' });
    const found = await add(1, { media_type: 'web_page', title: 'A', url: 'https://example.com/a' });
    assert.equal(found.item_id, other.item_id);
    await db.close();
  },

  async 'reordering, dividers and deleting work with items on the list'() {
    const { db, rows, call, add } = await setUp();
    const { item_id: itemId, entry_id: entryId } = await add(1, { media_type: 'game', title: 'Hades' });
    const order = async () =>
      (await rows('select entry_id from list_entry where list_id = 1 order by read_order')).map((r) => r.entry_id);
    assert.deepEqual(await order(), [1, 2, 3, entryId]);

    await call('reorder_list_entries_v2', 1, [entryId, 3, 2, 1]);
    assert.deepEqual(await order(), [entryId, 3, 2, 1]);
    const divider = await call('create_section_divider_v2', 1, 'First', entryId);
    assert.deepEqual(await order(), [divider, entryId, 3, 2, 1]);
    await call('reorder_list', 1, [1, 2]); // comics only, as older clients send it
    assert.deepEqual(await order(), [divider, entryId, 1, 2, 3]);
    assert.deepEqual(
      await rows(`select book_id, m.read_order = e.read_order as same
        from reading_order m join list_entry e using (list_id, book_id) where list_id = 1 order by book_id`),
      [{ book_id: 1, same: true }, { book_id: 2, same: true }]
    );

    await call('delete_list_entry_v2', 1, entryId);
    assert.deepEqual(await order(), [divider, 1, 2, 3]);
    assert.equal((await rows('select 1 from media_item where item_id = $1', [itemId])).length, 1);
    assert.equal((await rows('select 1 from reading_order where list_id = 1')).length, 2);
    await db.close();
  },

  async 'revert restores items, and older clients leave them alone'() {
    const { db, rows, value, call, add, item } = await setUp();
    const hades = await add(1, { media_type: 'game', title: 'Hades' });
    await call('set_item_status', hades.item_id, 'completed');
    await call('set_item_progress', hades.item_id, 100, 'Done');
    const before = await item(hades.item_id);
    const entries = () =>
      rows('select entry_id, entry_type, book_id, item_id, read_order from list_entry where list_id = 1 order by read_order');
    const original = await entries();

    const comics = {
      list_name: 'Bat-Family',
      books: [
        { entry_id: 1, book_id: 1, read_order: 10, completed: true, completed_date: '2026-01-02', location1_id: 3 },
        { entry_id: 3, book_id: 2, read_order: 30, completed: false },
      ],
      dividers: [{ entry_id: 2, divider_name: 'Part two', read_order: 20 }],
    };
    const { status, completed_date, progress_percent, progress_note, location1_id, location2_id } = before;
    const snapshot = {
      ...comics,
      items: [{
        entry_id: hades.entry_id, item_id: hades.item_id, read_order: 40,
        status, completed_date, progress_percent, progress_note, location1_id, location2_id,
      }],
    };
    const revert = (data) => call('revert_list_entries_v2', 1, JSON.stringify(data));

    const change = async () => {
      await call('delete_list_entry_v2', 1, hades.entry_id);
      await call('set_item_status', hades.item_id, 'abandoned');
      await call('set_item_progress', hades.item_id, 5, null);
      await add(1, { media_type: 'movie', title: 'Alien' });
      await call('delete_list_entry_v2', 1, 1);
    };
    await change();
    await revert(snapshot);
    assert.deepEqual(await entries(), original);
    assert.deepEqual(await item(hades.item_id), before);

    // An open tab from before this change sends no items.
    await revert(comics);
    assert.deepEqual(await entries(), original);
    await call('revert_list', 1, JSON.stringify({ books: comics.books }));
    assert.deepEqual(await entries(), original);

    // Reverting can't put back what a newer type limit rules out.
    await call('delete_list_entry_v2', 1, hades.entry_id);
    await call('set_list_type', 1, 'comic');
    await assert.rejects(revert(snapshot), /limited to type "comic"/);
    assert.equal(await value('select count(*)::int from list_entry where list_id = 1'), 3);
    await db.close();
  },

  async 'comics and dividers keep their rules'() {
    const { db } = await setUp();
    for (const values of [
      `(1, 'book', null, null, null, 1)`,
      `(1, 'divider', null, null, ' ', 1)`,
      `(1, 'divider', null, null, null, 1)`,
      `(1, 'item', null, null, null, 1)`,
      `(1, 'item', 1, null, null, 1)`,
      `(1, 'poster', 1, null, null, 1)`,
    ]) {
      await assert.rejects(
        db.query(`insert into list_entry (list_id, entry_type, book_id, item_id, divider_name, read_order) values ${values}`),
        /list_entry_shape_check/,
        values
      );
    }
    await assert.rejects(
      db.query(`insert into location (location_name) values ('Hoopla')`), /location_media_type_location_name_key/
    );
    await db.close();
  },

  async 'visitors can read items but only the secret can write'() {
    const { db, rows, add } = await setUp();
    await add(1, { media_type: 'game', title: 'Hades' });
    const writes = [
      `create_list('wrong', 'X')`,
      `set_list_type('wrong', 1, 'mixed')`,
      `add_item_to_list('wrong', 1, '{"media_type": "game", "title": "X"}')`,
      `update_item('wrong', 1, '{}')`,
      `set_item_status('wrong', 1, 'completed')`,
      `set_item_progress('wrong', 1, 1, null)`,
      `set_item_location('wrong', 1, 1, null)`,
      `add_item_note('wrong', 1, 'X')`,
    ];
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      assert.equal((await rows('select title from media_item')).length, 1);
      for (const write of writes) await assert.rejects(db.query(`select ${write}`), /unauthorized/, write);
      for (const sql of [
        `insert into media_item (media_type, title) values ('game', 'X')`,
        `update media_item set title = 'X'`,
        `delete from media_item`,
        `select * from item_identifier`,
        `select _clean_url('https://example.com')`,
        `select _tidy_media_item('{}')`,
        `select _check_list_contents(1)`,
      ]) {
        await assert.rejects(db.query(sql), /permission denied/, sql);
      }
      await db.exec('reset role');
    }
    await db.close();
  },
};

const failures = [];
await Promise.all(
  Object.entries(tests).map(async ([name, test]) => {
    try {
      await test();
    } catch (error) {
      failures.push(name);
      console.error(`FAILED: ${name}\n`, error);
    }
  })
);
if (failures.length > 0) process.exit(1);
console.log(`media items migration tests passed (${Object.keys(tests).length})`);
