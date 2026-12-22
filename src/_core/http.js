const G = typeof globalThis !== 'undefined' ? globalThis : this;

const UAS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Linux; Android 13; SM-S901B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36'
];

let cursor = Math.floor(Math.random() * UAS.length);
function nextUA() { cursor = (cursor + 1) % UAS.length; return UAS[cursor]; }

function baseHeaders(referer, extra) {
  return Object.assign({
    'User-Agent': nextUA(),
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'es-MX,es;q=0.9,en;q=0.6',
    'Cache-Control': 'no-cache'
  }, referer ? { 'Referer': referer } : {}, extra || {});
}

export async function get(url, opts) {
  opts = opts || {};
  const timeout = opts.timeout || 8000;
  const headers = baseHeaders(opts.referer, opts.headers);
  const ax = G.axios;

  if (ax && typeof ax.get === 'function') {
    const res = await ax.get(url, {
      headers: headers,
      timeout: timeout,
      maxRedirects: 5,
      responseType: 'text',
      transformResponse: [d => d],
      validateStatus: s => s >= 200 && s < 400
    });
    return res.data;
  }

  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeout) : null;
  try {
    const res = await fetch(url, {
      headers: headers,
      redirect: 'follow',
      signal: ctrl ? ctrl.signal : undefined
    });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url);
    return await res.text();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function getJson(url, opts) {
  const raw = await get(url, Object.assign({}, opts, { headers: Object.assign({ 'Accept': 'application/json' }, opts && opts.headers) }));
  return JSON.parse(raw);
}

export function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))
  ]);
}

export async function pool(items, limit, worker) {
  const out = [];
  let i = 0;
  const runners = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (i < items.length) {
      const idx = i++;
      try { out[idx] = await worker(items[idx], idx); }
      catch (e) { out[idx] = null; }
    }
  });
  await Promise.all(runners);
  return out.filter(Boolean);
}