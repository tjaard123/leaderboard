// Poster search on IMDb.
//
// IMDb has no public API. Its search box uses a JSONP endpoint, which any site
// may load as a script; the newer JSON endpoint is blocked by CORS. The script
// runs inside a sandboxed iframe with no origin, so IMDb's code never runs as
// this page and can't read the GitHub token it stores.
//
// The endpoint names its callback after the query, and with three or more
// words that name is not valid JavaScript. So at most two key words are sent,
// and the results are ranked against the whole query here.

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'to', 'in', 'on', 'at', 'for', 'with', 'part', 'vs']);
const IMAGE_HOST = /^https:\/\/m\.media-amazon\.com\/images\//;

const FRAME_HTML = `<!DOCTYPE html><script>
addEventListener('message', (e) => {
  const { id, url, name } = e.data || {};
  if (!id) return;
  const s = document.createElement('script');
  const finish = (msg) => {
    clearTimeout(timer);
    window[name] = () => {};
    s.remove();
    parent.postMessage(Object.assign({ id }, msg), '*');
  };
  const timer = setTimeout(() => finish({ error: 'IMDb did not answer.' }), 8000);
  window[name] = (data) => finish({ data: JSON.stringify(data) });
  s.onerror = () => finish({ error: 'Could not reach IMDb.' });
  s.src = url;
  document.head.appendChild(s);
});
parent.postMessage({ ready: true }, '*');
</script>`;

let frame = null;
let frameReady = null;
let nextId = 1;
const waiting = new Map();
const cache = new Map();

function getFrame() {
  frameReady ??= new Promise((resolve) => {
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.title = 'IMDb search';
    frame.hidden = true;
    frame.srcdoc = FRAME_HTML;
    addEventListener('message', (e) => {
      if (e.source !== frame.contentWindow) return;
      const msg = e.data || {};
      if (msg.ready) { resolve(); return; }
      const w = waiting.get(msg.id);
      if (!w) return;
      waiting.delete(msg.id);
      if (msg.error) w.reject(new Error(msg.error));
      else {
        try { w.resolve(JSON.parse(msg.data)); } catch { w.reject(new Error('IMDb sent something unexpected.')); }
      }
    });
    document.body.append(frame);
  });
  return frameReady;
}

async function jsonp(url, name) {
  await getFrame();
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    frame.contentWindow.postMessage({ id, url, name }, '*');
  });
}

export function words(text) {
  return String(text)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ')
    .trim().split(' ').filter(Boolean);
}

export const norm = (text) => words(text).join(' ');

// Returns [{ imdb, title, year, kind, image }], best match first.
export async function searchImdb(query) {
  const all = words(query);
  if (!all.length) return [];
  const key = all.filter((w) => !STOP_WORDS.has(w));
  const sent = (key.length ? key : all).slice(0, 2);
  const name = `imdb$${sent.join('_')}`;
  if (!cache.has(name)) {
    const url = `https://sg.media-imdb.com/suggests/${sent[0][0]}/${encodeURIComponent(sent.join(' '))}.json`;
    cache.set(name, jsonp(url, name).catch((err) => { cache.delete(name); throw err; }));
  }
  const data = await cache.get(name);
  const results = (Array.isArray(data?.d) ? data.d : [])
    .filter((x) => /^tt\d+$/.test(x?.id) && Array.isArray(x.i) && IMAGE_HOST.test(x.i[0]) && !/game|podcast/i.test(x.q ?? ''))
    .map((x) => ({ imdb: x.id, title: String(x.l ?? ''), year: Number(x.y) || null, kind: String(x.q ?? ''), image: x.i[0] }));
  const whole = all.join(' ');
  const score = (r) => {
    const t = words(r.title);
    return all.filter((w) => t.includes(w)).length + (t.join(' ') === whole ? 2 : 0);
  };
  return results
    .map((r, i) => ({ r, i, s: score(r) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.r);
}

// IMDb poster URLs can be resized by editing their suffix.
export function posterUrl(url, width) {
  if (!url || !IMAGE_HOST.test(url)) return url;
  const base = url.replace(/\._V1_[^/]*?\.(jpe?g|png)$/i, '.$1');
  return base.replace(/\.(jpe?g|png)$/i, `._V1_QL75_UX${width}_.$1`);
}
