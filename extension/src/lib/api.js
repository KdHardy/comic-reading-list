/** Thin fetch-based client for the Supabase REST/RPC endpoints this extension needs. */

async function supabaseRpc(name, params) {
  const config = await getConfig();
  if (!config.supabaseUrl || !config.anonKey) {
    throw new Error('Extension is not configured yet. Right-click the extension icon → Options, and fill in your Supabase details.');
  }
  const res = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: config.anonKey,
      Authorization: `Bearer ${config.anonKey}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Supabase error (${res.status}): ${text}`);
  }
  return res.status === 204 ? null : res.json();
}

/** Retry transient network failures — MV3 service workers can cold-start mid-submit. */
async function supabaseRpcWithRetry(name, params, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await supabaseRpc(name, params);
    } catch (e) {
      lastError = e;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

async function supabaseSelect(table, query) {
  const config = await getConfig();
  if (!config.supabaseUrl || !config.anonKey) {
    throw new Error('Extension is not configured yet. Right-click the extension icon → Options, and fill in your Supabase details.');
  }
  const res = await fetch(`${config.supabaseUrl}/rest/v1/${table}?${query}`, {
    headers: { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}` },
  });
  if (!res.ok) throw new Error(`Supabase error (${res.status})`);
  return res.json();
}

async function fetchLists() {
  return supabaseSelect('reading_list', 'select=list_id,list_name,list_type&order=created_date.asc');
}

async function createList(name, listType) {
  const config = await getConfig();
  return supabaseRpc('create_list', { p_secret: config.writeSecret, p_list_name: name, p_list_type: listType });
}

/** Adds a captured item to a list. Returns whether it was there already, when the server says. */
async function addToList(listId, item) {
  if (mediaTypeOf(item) === 'comic') {
    await addBookToList(listId, item);
    return { alreadyOnList: false };
  }
  const result = await addItemToList(listId, item);
  return { alreadyOnList: result.already_on_list };
}

async function addItemToList(listId, item) {
  const config = await getConfig();
  if (!config.writeSecret) {
    throw new Error('Write secret is missing. Open extension Settings and fill in the write secret.');
  }
  return supabaseRpcWithRetry('add_item_to_list', {
    p_secret: config.writeSecret,
    p_list_id: listId,
    p_item: {
      media_type: item.mediaType,
      title: item.title,
      creator: item.creator ?? null,
      url: item.url ?? null,
      cover_url: item.coverUrl ?? null,
      release_date: item.releaseDate ?? null,
      identifiers: item.identifiers ?? [],
    },
  });
}

/** Comics only: the database calls a comic issue a book. */
async function addBookToList(listId, book) {
  const config = await getConfig();
  if (!config.writeSecret) {
    throw new Error('Write secret is missing. Open extension Settings and fill in the write secret.');
  }
  return supabaseRpcWithRetry('add_book_to_list', {
    p_secret: config.writeSecret,
    p_list_id: listId,
    p_series: book.series,
    p_publisher: book.publisher ?? null,
    p_volume: book.volume ?? null,
    p_number: book.number ?? null,
    p_event: book.event ?? null,
    p_publish_date: book.publishDate ?? null,
    p_thumbnail: book.thumbnail ?? null,
  });
}
