// Movie tiers: a static page that keeps a tier list in the browser and saves it
// to GitHub by committing a JSON file through the REST API.

import { norm, posterUrl, searchImdb } from './imdb.js';

const DRAFT_KEY = 'tierlist:draft';
const SETTINGS_KEY = 'tierlist:github';
const TOKEN_KEY = 'tierlist:token';
const PUBLISHED_FILE = 'tierlist.json';
const CATALOG_FILE = 'movies.json';
const DEFAULT_PATH = 'tierlist.json';
const COLORS = ['#ff3d81', '#ff8a3d', '#ffd23d', '#2fe39a', '#3db4ff', '#a66bff', '#ff5cf0', '#7dfcff'];

const $ = (id) => document.getElementById(id);
const uid = () => Math.random().toString(36).slice(2, 10);

// The list being edited, and the last version known to be on GitHub
// (`json` is that version serialized, `sha` its blob sha when known).
let list;
let remote = { sha: null, json: null };
let message = null; // transient status: { text, kind }
let catalog = [];   // well-known film series for the swipe deck

// ---------------------------------------------------------------- model

function emptyList() {
  return {
    version: 1,
    title: 'Movie tiers',
    tiers: ['S', 'A', 'B', 'C', 'D'].map((label, i) => ({ id: uid(), label, color: COLORS[i], items: [] })),
    pool: [],
    skipped: [],
  };
}

function normalize(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.tiers)) {
    throw new Error('That file is not a tier list.');
  }
  const item = (it) => {
    const out = { id: String(it?.id || uid()), text: String(it?.text ?? '') };
    if (it?.image) out.image = String(it.image);
    if (/^tt\d+$/.test(it?.imdb)) out.imdb = it.imdb;
    if (it?.ref) out.ref = String(it.ref);
    return out;
  };
  return {
    version: 1,
    title: String(data.title ?? 'Movie tiers'),
    tiers: data.tiers.map((t, i) => ({
      id: String(t?.id || uid()),
      label: String(t?.label ?? ''),
      color: /^#[0-9a-f]{6}$/i.test(t?.color) ? t.color : COLORS[i % COLORS.length],
      items: Array.isArray(t?.items) ? t.items.map(item) : [],
    })),
    pool: Array.isArray(data.pool) ? data.pool.map(item) : [],
    skipped: Array.isArray(data.skipped) ? [...new Set(data.skipped.map(String))] : [],
  };
}

const serialize = (l) => JSON.stringify(l, null, 2) + '\n';
const isDirty = () => serialize(list) !== remote.json;
const allItems = () => [...list.pool, ...list.tiers.flatMap((t) => t.items)];

function zoneItems(zone) {
  return zone === 'pool' ? list.pool : list.tiers.find((t) => t.id === zone).items;
}

function findItem(id) {
  for (const arr of [list.pool, ...list.tiers.map((t) => t.items)]) {
    const index = arr.findIndex((it) => it.id === id);
    if (index >= 0) return { arr, index, item: arr[index] };
  }
  return null;
}

function moveItem(id, zone, index) {
  const found = findItem(id);
  if (!found) return;
  found.arr.splice(found.index, 1);
  zoneItems(zone).splice(index, 0, found.item);
}

// "lord of the rings" → "Lord of the Rings"; leaves deliberate casing alone.
function smartTitle(text) {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t !== t.toLowerCase()) return t;
  const small = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs']);
  return t.split(' ').map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

// ---------------------------------------------------------------- local storage

function saveDraft() {
  localStorage.setItem(DRAFT_KEY, JSON.stringify({ list, remote }));
}

function loadDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (draft?.list) return { list: normalize(draft.list), remote: draft.remote ?? { sha: null, json: null } };
  } catch { /* ignore a corrupt draft */ }
  return null;
}

function commit() {
  message = null;
  saveDraft();
  render();
}

// ---------------------------------------------------------------- settings

function settings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) ?? {}; } catch { /* ignore */ }
  const guess = guessRepo();
  return {
    owner: saved.owner ?? guess.owner,
    repo: saved.repo ?? guess.repo,
    branch: saved.branch ?? '',
    path: saved.path || DEFAULT_PATH,
    token: localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY) ?? '',
    remember: localStorage.getItem(TOKEN_KEY) !== null,
  };
}

// On https://<owner>.github.io/<repo>/ the repository can be read off the URL.
function guessRepo() {
  const host = location.hostname;
  if (!host.endsWith('.github.io')) return { owner: '', repo: '' };
  const owner = host.slice(0, -'.github.io'.length);
  const first = location.pathname.split('/').filter(Boolean)[0];
  return { owner, repo: first && !first.includes('.') ? first : host };
}

function storeSettings(s) {
  const { owner, repo, branch, path } = s;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ owner, repo, branch, path }));
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  if (s.token) (s.remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, s.token);
}

// ---------------------------------------------------------------- GitHub

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const repoUrl = (cfg) => `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;

async function github(cfg, method, { body, accept, query } = {}) {
  const path = cfg.path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const url = new URL(`${repoUrl(cfg)}/contents/${path}`);
  if (query) for (const [k, v] of Object.entries(query)) if (v) url.searchParams.set(k, v);
  return fetch(url, {
    method,
    cache: 'no-store',
    headers: {
      Accept: accept ?? 'application/vnd.github+json',
      Authorization: `Bearer ${cfg.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function githubError(res, cfg) {
  let detail = '';
  try { detail = (await res.json()).message ?? ''; } catch { /* no body */ }
  const where = `${cfg.owner}/${cfg.repo}`;
  switch (res.status) {
    case 401: return new Error('GitHub rejected the token. Check it in GitHub settings.');
    case 403: return new Error(`The token doesn't have access to ${where}. ${detail}`);
    case 404: return new Error(`GitHub can't find ${where} (or the branch), or the token can't see it.`);
    case 409: return new Error('The file changed on GitHub while saving. Try again.');
    default: return new Error(`GitHub error ${res.status}: ${detail}`);
  }
}

// Fetches the list file from GitHub. Returns null when it does not exist yet.
async function fetchRemote(cfg) {
  const res = await github(cfg, 'GET', { query: { ref: cfg.branch } });
  if (res.status === 404) {
    // Distinguish "no file yet" from "no repo / no access".
    const repo = await fetch(repoUrl(cfg), {
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json' },
    });
    if (repo.ok) return null;
    throw await githubError(repo, cfg);
  }
  if (!res.ok) throw await githubError(res, cfg);
  const meta = await res.json();
  if (Array.isArray(meta)) throw new Error(`${cfg.path} is a folder on GitHub, not a file.`);
  let text;
  if (meta.content) {
    text = fromBase64(meta.content);
  } else {
    // Files over 1 MB come back without content; ask for the raw bytes.
    const raw = await github(cfg, 'GET', { accept: 'application/vnd.github.raw+json', query: { ref: cfg.branch } });
    if (!raw.ok) throw await githubError(raw, cfg);
    text = await raw.text();
  }
  const parsed = normalize(JSON.parse(text));
  return { sha: meta.sha, list: parsed, json: serialize(parsed) };
}

function requireSettings() {
  const cfg = settings();
  if (cfg.owner && cfg.repo && cfg.path && cfg.token) return cfg;
  openSettings();
  return null;
}

async function saveToGitHub() {
  const cfg = requireSettings();
  if (!cfg) return;
  await busy('Saving…', async () => {
    const mine = serialize(list);
    const current = await fetchRemote(cfg);
    if (current?.json === mine) {
      remote = { sha: current.sha, json: mine };
      saveDraft();
      return 'Already up to date on GitHub';
    }
    if (current && current.json !== remote.json
      && !confirm('The list on GitHub has changed since you loaded it.\n\nOverwrite it with your version?')) {
      return 'Save cancelled';
    }
    const res = await github(cfg, 'PUT', {
      body: {
        message: `Update tier list: ${list.title || 'untitled'}`,
        content: toBase64(mine),
        ...(current ? { sha: current.sha } : {}),
        ...(cfg.branch ? { branch: cfg.branch } : {}),
      },
    });
    if (!res.ok) throw await githubError(res, cfg);
    const out = await res.json();
    remote = { sha: out.content.sha, json: mine };
    saveDraft();
    return 'Saved to GitHub';
  });
}

async function loadFromGitHub() {
  if (isDirty() && !confirm('Replace your unsaved changes with the list on GitHub?')) return;
  const cfg = settings();
  await busy('Loading…', async () => {
    let loaded;
    if (cfg.owner && cfg.repo && cfg.token) {
      loaded = await fetchRemote(cfg);
      if (!loaded) return `There is no ${cfg.path} on GitHub yet. Save to create it.`;
    } else {
      // No token: fall back to the copy published alongside this page.
      loaded = await fetchPublished();
      if (!loaded) throw new Error('No published list found. Add a token in GitHub settings.');
    }
    list = loaded.list;
    remote = { sha: loaded.sha ?? null, json: loaded.json };
    saveDraft();
    return 'Loaded from GitHub';
  });
}

async function fetchPublished() {
  try {
    const res = await fetch(PUBLISHED_FILE, { cache: 'no-cache' });
    if (!res.ok) return null;
    const parsed = normalize(await res.json());
    return { sha: null, list: parsed, json: serialize(parsed) };
  } catch {
    return null;
  }
}

async function busy(text, task) {
  const buttons = [$('btn-save'), $('btn-load')];
  buttons.forEach((b) => { b.disabled = true; });
  message = { text, kind: '' };
  render();
  try {
    message = { text: await task(), kind: 'ok' };
  } catch (err) {
    message = { text: err.message || String(err), kind: 'error' };
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
    render();
  }
}

// ---------------------------------------------------------------- rendering

function hue(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

function renderItem(item) {
  const el = document.createElement('div');
  el.className = 'item';
  el.dataset.id = item.id;
  el.title = item.text;
  el.tabIndex = 0;
  el.style.setProperty('--h', hue(item.text || item.id));
  if (item.image) {
    el.classList.add('has-image');
    const img = document.createElement('img');
    img.src = posterUrl(item.image, 120);
    img.alt = item.text;
    img.draggable = false;
    img.decoding = 'async';
    img.onerror = () => { img.remove(); el.classList.add('broken'); };
    el.append(img);
  }
  const caption = document.createElement('span');
  caption.className = 'caption';
  caption.textContent = item.text;
  el.append(caption);
  return el;
}

function renderTier(tier) {
  const row = document.createElement('div');
  row.className = 'tier';
  row.dataset.tierId = tier.id;
  row.style.setProperty('--c', tier.color);

  const label = document.createElement('button');
  label.className = 'tier-label';
  if (tier.label.length > 2) label.classList.add('long');
  label.textContent = tier.label;
  label.title = 'Edit tier';
  label.addEventListener('click', () => openTier(tier.id));

  const items = document.createElement('div');
  items.className = 'items';
  items.dataset.zone = tier.id;
  items.append(...tier.items.map(renderItem));

  row.append(label, items);
  return row;
}

function render() {
  if (document.activeElement !== $('title')) $('title').value = list.title;
  document.title = list.title || 'Movie tiers';
  $('tiers').replaceChildren(...list.tiers.map(renderTier));
  $('pool').replaceChildren(...list.pool.map(renderItem));
  $('pool-count').textContent = list.pool.length ? String(list.pool.length) : '';
  const left = catalog.length ? deckCandidates().length : 0;
  $('swipe-count').textContent = left ? String(left) : '';
  renderStatus();
}

function renderStatus() {
  const el = $('status');
  if (message) {
    el.textContent = message.text;
    el.className = `status ${message.kind}`;
  } else if (remote.json === null) {
    el.textContent = 'Not on GitHub yet';
    el.className = 'status dirty';
  } else if (isDirty()) {
    el.textContent = 'Unsaved changes';
    el.className = 'status dirty';
  } else {
    el.textContent = 'In sync with GitHub';
    el.className = 'status ok';
  }
}

function showError(err) {
  message = { text: err.message || String(err), kind: 'error' };
  renderStatus();
}

// ---------------------------------------------------------------- drag and drop
// Pointer events rather than HTML5 drag-and-drop, so it also works on touch screens.
// While dragging, the original element stays in the document as a placeholder
// and moves to where the item will land; a clone follows the pointer.

let drag = null;

document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.item');
  if (!el || e.button !== 0 || el.closest('dialog')) return;
  drag = { el, id: el.dataset.id, x: e.clientX, y: e.clientY, ghost: null };
});

document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    const rect = drag.el.getBoundingClientRect();
    drag.dx = drag.x - rect.left;
    drag.dy = drag.y - rect.top;
    drag.ghost = drag.el.cloneNode(true);
    drag.ghost.classList.add('dragging');
    drag.ghost.style.width = `${rect.width}px`;
    drag.ghost.style.height = `${rect.height}px`;
    document.body.append(drag.ghost);
    drag.el.classList.add('placeholder');
  }
  e.preventDefault();
  drag.ghost.style.left = `${e.clientX - drag.dx}px`;
  drag.ghost.style.top = `${e.clientY - drag.dy}px`;

  const under = document.elementFromPoint(e.clientX, e.clientY);
  const zone = under?.closest('[data-zone]') ?? under?.closest('.tier')?.querySelector('[data-zone]');
  if (zone) {
    const before = insertionPoint(zone, e.clientX, e.clientY);
    if (drag.el.parentElement !== zone || nextItem(drag.el) !== before) zone.insertBefore(drag.el, before);
  }

  // Scroll when dragging near the top or bottom edge.
  const edge = 48;
  if (e.clientY < document.querySelector('.topbar').offsetHeight + edge) window.scrollBy(0, -12);
  else if (e.clientY > innerHeight - edge) window.scrollBy(0, 12);
});

document.addEventListener('pointerup', () => {
  if (!drag) return;
  const { el, id, ghost } = drag;
  drag = null;
  if (!ghost) {
    openItem(id);
    return;
  }
  ghost.remove();
  el.classList.remove('placeholder');
  const zone = el.parentElement.dataset.zone;
  const index = [...el.parentElement.querySelectorAll(':scope > .item')].indexOf(el);
  moveItem(id, zone, index);
  commit();
});

document.addEventListener('pointercancel', cancelDrag);

function cancelDrag() {
  if (!drag) return;
  drag.ghost?.remove();
  drag = null;
  render();
}

function nextItem(el) {
  let next = el.nextElementSibling;
  while (next && !next.classList.contains('item')) next = next.nextElementSibling;
  return next;
}

function insertionPoint(zone, x, y) {
  for (const child of zone.querySelectorAll(':scope > .item:not(.placeholder)')) {
    const r = child.getBoundingClientRect();
    if (y < r.top) return child;
    if (y <= r.bottom && x < r.left + r.width / 2) return child;
  }
  return null;
}

// ---------------------------------------------------------------- images

// Shrinks an image file to a small data URL so it can live inside the JSON file.
function imageToDataUrl(file, max = 240) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/webp', 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file is not an image the browser can read.'));
    };
    img.src = url;
  });
}

// ---------------------------------------------------------------- poster search

// Catalog series whose name matches what was typed.
function seriesMatches(query) {
  const q = titleKey(query);
  if (q.length < 3) return [];
  return catalog.filter((c) => titleKey(c.title).includes(q) || q.includes(titleKey(c.title))).slice(0, 3);
}

// Poster choices for a name: matching series from the catalog, then IMDb results.
async function posterOptions(query) {
  const series = seriesMatches(query).map((c) => ({
    name: c.title, image: c.image, imdb: c.imdb, ref: c.id, label: c.title, sub: 'Series', series: true,
  }));
  let results = [];
  let error = null;
  try {
    results = await searchImdb(query);
  } catch (err) {
    error = err;
  }
  const seen = new Set(series.map((s) => s.imdb));
  const films = results.filter((r) => !seen.has(r.imdb)).slice(0, 12).map((r) => ({
    name: smartTitle(query), image: r.image, imdb: r.imdb, label: r.title,
    sub: [r.year, r.kind === 'feature' ? '' : r.kind].filter(Boolean).join(' · '),
  }));
  return { options: [...series, ...films], error };
}

function posterButton(opt, selected) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'poster-opt';
  if (opt.series) b.classList.add('series');
  if (selected) b.classList.add('selected');
  b.title = [opt.label, opt.sub].filter(Boolean).join(' · ');
  const art = document.createElement('span');
  art.className = 'art';
  if (opt.image) {
    const img = document.createElement('img');
    img.src = posterUrl(opt.image, 160);
    img.alt = '';
    img.loading = 'lazy';
    art.append(img);
  } else {
    art.textContent = 'No poster';
  }
  const cap = document.createElement('span');
  cap.className = 'cap';
  cap.textContent = opt.label;
  const sub = document.createElement('span');
  sub.className = 'sub';
  sub.textContent = opt.sub ?? '';
  b.append(art, cap, sub);
  return b;
}

function skeletons(n = 6) {
  return Array.from({ length: n }, () => Object.assign(document.createElement('span'), { className: 'skeleton' }));
}

// ---------------------------------------------------------------- add item

const search = { seq: 0, timer: null, pending: null, options: [], query: '' };

function hideSearch() {
  clearTimeout(search.timer);
  search.seq++;
  search.pending = null;
  search.options = [];
  search.query = '';
  $('search-panel').hidden = true;
}

function runSearch() {
  clearTimeout(search.timer);
  const query = $('search').value.trim();
  if (!query) { hideSearch(); return Promise.resolve(); }
  if (query === search.query && search.pending) return search.pending;
  const seq = ++search.seq;
  search.query = query;
  $('search-panel').hidden = false;
  $('search-name').textContent = smartTitle(query);
  $('search-state').textContent = 'Searching IMDb…';
  $('search-posters').replaceChildren(...skeletons());
  search.pending = posterOptions(query).then(({ options, error }) => {
    if (seq !== search.seq) return;
    search.options = options;
    $('search-state').textContent = error
      ? `${error.message} You can still add it without a poster.`
      : options.length ? 'Pick one · Enter takes the first · Esc cancels' : 'No posters found.';
    const none = { name: smartTitle(query), label: 'Add without a poster' };
    $('search-posters').replaceChildren(...[...options, none].map((opt, i) => {
      const b = posterButton(opt, i === 0);
      b.addEventListener('click', () => addItem(opt));
      return b;
    }));
  });
  return search.pending;
}

function addItem(opt) {
  const item = { id: uid(), text: opt.name };
  if (opt.image) item.image = opt.image;
  if (opt.imdb) item.imdb = opt.imdb;
  if (opt.ref) item.ref = opt.ref;
  list.pool.push(item);
  $('search').value = '';
  hideSearch();
  commit();
  $('search').focus();
}

$('search').addEventListener('input', () => {
  clearTimeout(search.timer);
  if (!$('search').value.trim()) { hideSearch(); return; }
  search.timer = setTimeout(runSearch, 300);
});

$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('search').value = ''; hideSearch(); }
});

$('add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = $('search').value.trim();
  if (!query) return;
  await runSearch();
  if ($('search').value.trim() !== query) return;
  addItem(search.options[0] ?? { name: smartTitle(query) });
});

document.addEventListener('paste', async (e) => {
  if (e.target.closest?.('input, dialog')) return;
  const file = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'));
  if (!file) return;
  e.preventDefault();
  try {
    list.pool.push({ id: uid(), text: '', image: await imageToDataUrl(file) });
    commit();
  } catch (err) {
    showError(err);
  }
});

// ---------------------------------------------------------------- swipe deck

const swipe = { deck: [], history: [], busy: false, rated: 0 };
const THRESHOLD = 90;

// "The Lord of the Rings" and "lord of the rings" are the same series.
const titleKey = (text) => norm(text).replace(/^(the|a|an) /, '');

function inList(entry, items) {
  const name = titleKey(entry.title);
  return items.some((it) => it.ref === entry.id || it.imdb === entry.imdb || titleKey(it.text) === name);
}

function deckCandidates() {
  const skipped = new Set(list.skipped);
  const items = allItems();
  return catalog.filter((e) => !skipped.has(e.id) && !inList(e, items));
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function openSwipe() {
  if (!catalog.length) { showError(new Error('The movie deck has not loaded yet.')); return; }
  swipe.deck = shuffle(deckCandidates());
  swipe.history = [];
  swipe.rated = 0;
  swipe.busy = false;
  renderSwipeTiers();
  renderDeck();
  $('dlg-swipe').showModal();
}

function targetTier(act) {
  if (act.startsWith('tier:')) return list.tiers.find((t) => t.id === act.slice(5));
  if (act === 'super') return list.tiers[0];
  if (act === 'like') return list.tiers[1] ?? list.tiers[0];
  if (act === 'nope') return list.tiers.at(-1);
  return null;
}

function renderSwipeTiers() {
  $('swipe-tiers').replaceChildren(...list.tiers.map((t, i) => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = t.label || '?';
    b.title = `Put it in ${t.label} (${i + 1})`;
    b.style.setProperty('--c', t.color);
    b.addEventListener('click', () => fly(`tier:${t.id}`));
    return b;
  }));
}

function renderDeck() {
  const [top, next] = swipe.deck;
  const cards = [];
  if (next) cards.push(makeCard(next, false));
  if (top) cards.push(makeCard(top, true));
  $('deck').replaceChildren(...cards);
  $('deck').hidden = !top;
  $('swipe-controls').hidden = !top;
  $('swipe-done').hidden = !!top;
  if (!top) {
    const skipped = list.skipped.length;
    $('swipe-done-text').textContent = `You rated ${swipe.rated} this time.`
      + (skipped ? ` ${skipped} marked “haven’t seen” are out of the deck; put them back from the ••• menu.` : '');
  }
  $('swipe-progress').textContent = top ? `${swipe.deck.length} to go` : '';
  document.querySelector('.round.undo').disabled = !swipe.history.length;
  for (const e of swipe.deck.slice(2, 5)) new Image().src = posterUrl(e.image, 600);
}

function makeCard(entry, isTop) {
  const card = document.createElement('div');
  card.className = isTop ? 'card' : 'card next';
  if (entry.image) {
    const img = document.createElement('img');
    img.src = posterUrl(entry.image, 600);
    img.alt = '';
    img.draggable = false;
    card.append(img);
  } else {
    card.append(Object.assign(document.createElement('div'), { className: 'no-art', textContent: entry.title }));
  }
  const info = document.createElement('div');
  info.className = 'card-info';
  const h = document.createElement('h3');
  h.textContent = entry.title;
  const p = document.createElement('p');
  p.textContent = norm(entry.film) === norm(entry.title) ? String(entry.year) : `${entry.film} · ${entry.year}`;
  info.append(h, p);
  card.append(info);
  for (const [cls, text] of [['like', 'Like'], ['nope', 'Nope'], ['super', 'Super'], ['unseen', 'Haven’t seen']]) {
    card.append(Object.assign(document.createElement('span'), { className: `stamp ${cls}`, textContent: text }));
  }
  if (isTop) attachCardDrag(card);
  return card;
}

function decide(dx, dy) {
  if (Math.abs(dx) >= Math.abs(dy)) return dx > THRESHOLD ? 'like' : dx < -THRESHOLD ? 'nope' : null;
  return dy < -THRESHOLD ? 'super' : dy > THRESHOLD ? 'unseen' : null;
}

function poseCard(card, dx, dy) {
  card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 16}deg)`;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const o = (v) => String(Math.min(1, Math.max(0, v / THRESHOLD)));
  card.style.setProperty('--like-o', horizontal ? o(dx) : '0');
  card.style.setProperty('--nope-o', horizontal ? o(-dx) : '0');
  card.style.setProperty('--super-o', horizontal ? '0' : o(-dy));
  card.style.setProperty('--unseen-o', horizontal ? '0' : o(dy));
}

function attachCardDrag(card) {
  let start = null;
  card.addEventListener('pointerdown', (e) => {
    if (swipe.busy || e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY };
    card.setPointerCapture(e.pointerId);
    card.classList.remove('returning');
    card.classList.add('grabbing');
  });
  card.addEventListener('pointermove', (e) => {
    if (start) poseCard(card, e.clientX - start.x, e.clientY - start.y);
  });
  const release = (e, cancelled) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    start = null;
    card.classList.remove('grabbing');
    const act = cancelled ? null : decide(dx, dy);
    if (act) {
      fly(act, dx, dy);
    } else {
      card.classList.add('returning');
      poseCard(card, 0, 0);
    }
  };
  card.addEventListener('pointerup', (e) => release(e, false));
  card.addEventListener('pointercancel', (e) => release(e, true));
}

function fly(act, dx = 0, dy = 0) {
  const card = $('deck').querySelector('.card:not(.next)');
  if (!card || swipe.busy) return;
  swipe.busy = true;
  const far = Math.max(innerWidth, innerHeight);
  const [x, y] = {
    like: [far, dy],
    nope: [-far, dy],
    super: [dx, -far],
    unseen: [dx, far],
  }[act] ?? [dx, -far];
  if (!dx && !dy) poseCard(card, 0, 0);
  if (['like', 'nope', 'super', 'unseen'].includes(act)) card.style.setProperty(`--${act}-o`, '1');
  // Force the current pose to apply before the transition starts.
  void card.offsetWidth;
  card.classList.add('flying');
  card.style.transform = `translate(${x}px, ${y}px) rotate(${x / 16}deg)`;
  const next = $('deck').querySelector('.card.next');
  if (next) { next.style.transform = 'none'; next.style.filter = 'none'; }
  setTimeout(() => { swipe.busy = false; applySwipe(act); }, 300);
}

function applySwipe(act) {
  const entry = swipe.deck.shift();
  if (!entry) return;
  if (act === 'unseen') {
    if (!list.skipped.includes(entry.id)) list.skipped.push(entry.id);
    swipe.history.push({ entry, act });
  } else {
    const item = { id: uid(), text: entry.title, image: entry.image, imdb: entry.imdb, ref: entry.id };
    const tier = targetTier(act);
    (tier ? tier.items : list.pool).push(item);
    swipe.history.push({ entry, act, itemId: item.id });
    swipe.rated++;
  }
  commit();
  renderDeck();
}

function undoSwipe() {
  if (swipe.busy) return;
  const last = swipe.history.pop();
  if (!last) return;
  if (last.act === 'unseen') {
    list.skipped = list.skipped.filter((id) => id !== last.entry.id);
  } else {
    const found = findItem(last.itemId);
    if (found) found.arr.splice(found.index, 1);
    swipe.rated--;
  }
  swipe.deck.unshift(last.entry);
  commit();
  renderDeck();
}

document.querySelector('.swipe-buttons').addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'undo') undoSwipe();
  else if (act) fly(act);
});

$('dlg-swipe').addEventListener('keydown', (e) => {
  const keys = { ArrowRight: 'like', ArrowLeft: 'nope', ArrowUp: 'super', ArrowDown: 'unseen' };
  if (keys[e.key]) {
    e.preventDefault();
    fly(keys[e.key]);
  } else if (e.key === 'Backspace' || e.key === 'z') {
    e.preventDefault();
    undoSwipe();
  } else if (/^[1-9]$/.test(e.key) && list.tiers[Number(e.key) - 1]) {
    fly(`tier:${list.tiers[Number(e.key) - 1].id}`);
  }
});

$('swipe-close').addEventListener('click', () => $('dlg-swipe').close());
$('swipe-done-close').addEventListener('click', () => $('dlg-swipe').close());
$('btn-swipe').addEventListener('click', openSwipe);

// ---------------------------------------------------------------- dialogs

function openDialog(dialog, fill, onClose) {
  const form = dialog.querySelector('form');
  form.reset();
  fill(form.elements);
  dialog.returnValue = '';
  dialog.addEventListener('close', () => onClose(dialog.returnValue, form.elements), { once: true });
  dialog.showModal();
}

function openItem(id) {
  const found = findItem(id);
  if (!found) return;
  const dialog = $('dlg-item');
  const form = dialog.querySelector('form');
  const grid = $('item-posters');
  let choice = { image: found.item.image ?? '', imdb: found.item.imdb ?? '' };
  let results = [];
  let seq = 0;
  let timer;

  const original = found.item.image ?? '';
  const draw = () => {
    const current = original ? [{ image: original, imdb: found.item.imdb, label: 'Current' }] : [];
    const known = [...current, ...results.filter((r) => r.image !== original)];
    const custom = choice.image && !known.some((o) => o.image === choice.image)
      ? [{ image: choice.image, label: 'Your image' }] : [];
    const options = [...custom, ...known, { label: 'No poster' }];
    grid.replaceChildren(...options.map((opt) => {
      const b = posterButton(opt, (opt.image ?? '') === choice.image);
      b.addEventListener('click', () => { choice = { image: opt.image ?? '', imdb: opt.imdb ?? '' }; draw(); });
      return b;
    }));
  };
  const lookUp = async () => {
    const name = form.elements.text.value.trim();
    const mine = ++seq;
    if (!name) { results = []; $('item-state').textContent = ''; draw(); return; }
    $('item-state').textContent = 'searching IMDb…';
    const { options, error } = await posterOptions(name);
    if (mine !== seq) return;
    results = options;
    $('item-state').textContent = error ? error.message : options.length ? '' : 'nothing found';
    draw();
  };
  const onName = () => { clearTimeout(timer); timer = setTimeout(lookUp, 400); };
  const onUrl = (e) => {
    const url = e.target.value.trim();
    if (url) { choice = { image: url, imdb: '' }; draw(); }
  };
  const onFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      choice = { image: await imageToDataUrl(file), imdb: '' };
      draw();
    } catch (err) {
      alert(err.message);
    }
  };
  form.elements.text.addEventListener('input', onName);
  form.elements.image.addEventListener('input', onUrl);
  form.elements.file.addEventListener('change', onFile);

  openDialog(dialog, (f) => {
    f.text.value = found.item.text;
    draw();
    lookUp();
  }, (action, f) => {
    clearTimeout(timer);
    seq++;
    f.text.removeEventListener('input', onName);
    f.image.removeEventListener('input', onUrl);
    f.file.removeEventListener('change', onFile);
    const current = findItem(id);
    if (!current) return;
    if (action === 'delete') {
      current.arr.splice(current.index, 1);
    } else if (action === 'save') {
      const text = f.text.value.trim();
      if (!text && !choice.image) return;
      const item = current.item;
      item.text = text;
      if (choice.image) item.image = choice.image; else delete item.image;
      if (choice.imdb) item.imdb = choice.imdb; else delete item.imdb;
    } else {
      return;
    }
    commit();
  });
}

function openTier(id) {
  const tier = list.tiers.find((t) => t.id === id);
  openDialog($('dlg-tier'), (f) => {
    f.label.value = tier.label;
    f.color.value = tier.color;
  }, (action, f) => {
    const i = list.tiers.indexOf(tier);
    if (i < 0) return;
    switch (action) {
      case 'save':
        tier.label = f.label.value.trim();
        tier.color = f.color.value;
        break;
      case 'up':
        if (i > 0) list.tiers.splice(i - 1, 0, ...list.tiers.splice(i, 1));
        break;
      case 'down':
        if (i < list.tiers.length - 1) list.tiers.splice(i + 1, 0, ...list.tiers.splice(i, 1));
        break;
      case 'clear':
        list.pool.push(...tier.items.splice(0));
        break;
      case 'delete':
        if (tier.items.length && !confirm(`Delete tier "${tier.label}"? Its items go back to unranked.`)) return;
        list.pool.push(...tier.items);
        list.tiers.splice(i, 1);
        break;
      default:
        return;
    }
    commit();
  });
}

function openSettings() {
  const cfg = settings();
  openDialog($('dlg-settings'), (f) => {
    for (const key of ['owner', 'repo', 'branch', 'path', 'token']) f[key].value = cfg[key];
    f.remember.checked = cfg.remember;
  }, (action, f) => {
    if (action !== 'save') return;
    storeSettings({
      owner: f.owner.value.trim(),
      repo: f.repo.value.trim(),
      branch: f.branch.value.trim(),
      path: f.path.value.trim().replace(/^\/+/, ''),
      token: f.token.value.trim(),
      remember: f.remember.checked,
    });
    message = { text: 'Settings saved', kind: 'ok' };
    renderStatus();
  });
}

// ---------------------------------------------------------------- top bar

$('title').addEventListener('input', (e) => {
  list.title = e.target.value;
  document.title = list.title || 'Movie tiers';
  message = null;
  saveDraft();
  renderStatus();
});

$('btn-save').addEventListener('click', saveToGitHub);
$('btn-load').addEventListener('click', loadFromGitHub);

$('btn-add-tier').addEventListener('click', () => {
  list.tiers.push({ id: uid(), label: 'New', color: COLORS[list.tiers.length % COLORS.length], items: [] });
  commit();
  openTier(list.tiers.at(-1).id);
});

function closeMenu() { document.querySelector('.menu').open = false; }

$('btn-settings').addEventListener('click', () => { closeMenu(); openSettings(); });

$('btn-export').addEventListener('click', () => {
  closeMenu();
  const blob = new Blob([serialize(list)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(list.title || 'tierlist').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tierlist'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('btn-import').addEventListener('click', () => { closeMenu(); $('import-file').click(); });
$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const imported = normalize(JSON.parse(await file.text()));
    if (isDirty() && !confirm('Replace your unsaved changes with the imported list?')) return;
    list = imported;
    commit();
  } catch (err) {
    showError(err instanceof SyntaxError ? new Error('That file is not valid JSON.') : err);
  }
});

$('btn-unskip').addEventListener('click', () => {
  closeMenu();
  if (!list.skipped.length) { message = { text: 'Nothing is marked “haven’t seen”', kind: 'ok' }; renderStatus(); return; }
  list.skipped = [];
  commit();
});

$('btn-new').addEventListener('click', () => {
  closeMenu();
  if (!confirm('Start a new empty list? Saving it will replace the list on GitHub.')) return;
  list = emptyList();
  commit();
});

$('btn-discard').addEventListener('click', () => {
  closeMenu();
  if (remote.json === null) { showError(new Error('There is no GitHub version to go back to.')); return; }
  if (!isDirty() || !confirm('Throw away your changes since the last GitHub save or load?')) return;
  list = normalize(JSON.parse(remote.json));
  commit();
});

document.addEventListener('click', (e) => {
  const menu = document.querySelector('.menu');
  if (menu.open && !menu.contains(e.target)) menu.open = false;
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    saveToGitHub();
  } else if (e.key === 'Escape' && drag) {
    cancelDrag();
  } else if (e.key === 'Enter' && e.target.classList?.contains('item')) {
    openItem(e.target.dataset.id);
  }
});

// ---------------------------------------------------------------- start

async function init() {
  const draft = loadDraft();
  if (draft) {
    ({ list, remote } = draft);
  } else {
    const published = await fetchPublished();
    if (published) {
      list = published.list;
      remote = { sha: null, json: published.json };
    } else {
      list = emptyList();
    }
  }
  render();
  try {
    const res = await fetch(CATALOG_FILE);
    if (res.ok) catalog = await res.json();
  } catch { /* swipe mode reports it */ }
  render();
}

init();
