const listPickerRow = document.getElementById('list-picker-row');
const listSelect = document.getElementById('list-select');
const newListBtn = document.getElementById('new-list-btn');
const newListRow = document.getElementById('new-list-row');
const newListInput = document.getElementById('new-list-input');
const newListType = document.getElementById('new-list-type');
const newListConfirm = document.getElementById('new-list-confirm');
const newListCancel = document.getElementById('new-list-cancel');
const captureBtn = document.getElementById('capture-btn');
const pendingListEl = document.getElementById('pending-list');
const emptyMessage = document.getElementById('empty-message');
const cancelBtn = document.getElementById('cancel-btn');
const submitBtn = document.getElementById('submit-btn');
const statusMessage = document.getElementById('status-message');
const listWarning = document.getElementById('list-warning');
const optionsLink = document.getElementById('options-link');

/** Every list, with the type it is limited to, if any. */
let lists = [];

async function init() {
  newListType.append(new Option('Mixed', 'mixed'));
  for (const [type, { icon, plural }] of Object.entries(MEDIA_TYPES)) {
    newListType.append(new Option(`${icon} ${plural}`, type));
  }
  await loadLists();
  await renderPending();
}

// Resolves which list the picker should land on: an explicit selectId (e.g. a list just
// created) wins, otherwise fall back to the last list the user had selected (persisted in
// storage so it survives the popup closing during capture mode), otherwise the first list.
async function loadLists(selectId) {
  try {
    lists = await fetchLists();
    listSelect.innerHTML = '';
    for (const list of lists) {
      const opt = document.createElement('option');
      opt.value = String(list.list_id);
      opt.textContent = list.list_name;
      listSelect.appendChild(opt);
    }

    const validIds = new Set(lists.map((list) => list.list_id));
    let targetId = selectId ?? (await getConfig()).lastListId;
    if (targetId == null || !validIds.has(Number(targetId))) {
      targetId = lists.length > 0 ? lists[0].list_id : null;
    }

    if (targetId != null) {
      listSelect.value = String(targetId);
      await setConfig({ lastListId: targetId });
    }
  } catch (e) {
    statusMessage.textContent = e.message;
  }
}

listSelect.addEventListener('change', async () => {
  await setConfig({ lastListId: listSelect.value ? Number(listSelect.value) : null });
  await renderPending();
});

function showNewListRow() {
  listPickerRow.hidden = true;
  newListRow.hidden = false;
  newListInput.value = '';
  newListType.value = 'mixed';
  newListInput.focus();
}

function hideNewListRow() {
  newListRow.hidden = true;
  listPickerRow.hidden = false;
}

newListBtn.addEventListener('click', showNewListRow);

newListCancel.addEventListener('click', hideNewListRow);

newListInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') newListConfirm.click();
  else if (e.key === 'Escape') hideNewListRow();
});

newListConfirm.addEventListener('click', async () => {
  const name = newListInput.value.trim();
  if (!name) {
    statusMessage.textContent = 'List name cannot be blank.';
    return;
  }
  try {
    statusMessage.textContent = '';
    const newId = await createList(name, newListType.value);
    hideNewListRow();
    await loadLists(newId);
    await renderPending();
  } catch (e) {
    statusMessage.textContent = e.message;
  }
});

captureBtn.addEventListener('click', async () => {
  statusMessage.textContent = '';
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error('No active tab found.');
    await browser.tabs.sendMessage(tab.id, { type: MSG.ENTER_CAPTURE_MODE });
    window.close();
  } catch (e) {
    statusMessage.textContent = "This site isn't supported yet. If it should be, refresh the page and try again.";
  }
});

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str ?? '';
  return div.innerHTML;
}

function describeItem(item) {
  if (mediaTypeOf(item) === 'comic') {
    return {
      heading: `${item.series} #${item.number ?? '?'}`,
      details: `${item.publisher ?? ''} ${item.publishDate ?? ''}`,
    };
  }
  return {
    heading: item.title,
    details: [item.creator, item.releaseDate?.slice(0, 4)].filter(Boolean).join(' · '),
  };
}

/** The item's type: a menu if the page could have been about another type, else just its icon. */
function typeControl(item) {
  const current = mediaTypeOf(item);
  const choices = Object.keys(MEDIA_TYPES).filter((type) => canBe(item, type));
  if (choices.length < 2) {
    const icon = document.createElement('span');
    icon.textContent = MEDIA_TYPES[current].icon;
    icon.title = MEDIA_TYPES[current].singular;
    return icon;
  }

  const menu = document.createElement('select');
  menu.className = 'pending-item-type';
  menu.setAttribute('aria-label', `Type of ${describeItem(item).heading}`);
  for (const type of choices) {
    const { icon, singular } = MEDIA_TYPES[type];
    menu.append(new Option(`${icon} ${singular}`, type, type === current, type === current));
  }
  menu.addEventListener('change', async () => {
    await sendToBackground(MSG.SET_PENDING_TYPE, { tempId: item.tempId, mediaType: menu.value });
    await renderPending();
  });
  return menu;
}

/** Lists that would refuse something in the queue can't be chosen, and the chosen one says why. */
function updateListChoices(pending) {
  for (const option of listSelect.options) {
    option.disabled = !listAccepts(listById(option.value), pending);
  }
  const chosen = listById(listSelect.value);
  const refused = Boolean(chosen) && !listAccepts(chosen, pending);
  listWarning.hidden = !refused;
  listWarning.textContent = refused
    ? `“${chosen.list_name}” doesn't take everything here. Choose another list.`
    : '';
  submitBtn.disabled = pending.length === 0 || !chosen || refused;
}

function listById(id) {
  return lists.find((list) => String(list.list_id) === id);
}

async function renderPending() {
  const { pending } = await sendToBackground(MSG.GET_PENDING);
  pendingListEl.innerHTML = '';
  emptyMessage.style.display = pending.length === 0 ? 'block' : 'none';

  for (const item of pending) {
    const li = document.createElement('li');
    li.className = 'pending-item';

    const text = document.createElement('div');
    text.className = 'pending-item-text';
    const { heading, details } = describeItem(item);
    text.innerHTML = `<strong>${escapeHtml(heading)}</strong><br /><span class="pending-item-meta">${escapeHtml(details)}</span>`;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'pending-item-remove';
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', async () => {
      await sendToBackground(MSG.REMOVE_PENDING, { tempId: item.tempId });
      await renderPending();
    });

    li.append(typeControl(item), text, removeBtn);
    pendingListEl.appendChild(li);
  }

  updateListChoices(pending);
}

cancelBtn.addEventListener('click', async () => {
  await sendToBackground(MSG.CLEAR_PENDING);
  await renderPending();
});

submitBtn.addEventListener('click', async () => {
  const listId = Number(listSelect.value);
  if (!listId) {
    statusMessage.textContent = 'Select a list first.';
    return;
  }

  statusMessage.textContent = 'Submitting…';
  submitBtn.disabled = true;
  try {
    const result = await sendToBackground(MSG.SUBMIT_PENDING, { listId });
    const added = describeCounts(result.added);
    statusMessage.textContent = [
      added && `Added ${added}!`,
      result.alreadyOnList > 0 && `${result.alreadyOnList} already on this list.`,
    ]
      .filter(Boolean)
      .join(' ');
  } catch (e) {
    statusMessage.textContent = e.message;
  } finally {
    await renderPending();
  }
});

optionsLink.addEventListener('click', () => browser.runtime.openOptionsPage());

init();
