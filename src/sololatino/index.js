'use strict';
/* SoloLatino — scraper para Nuvio (Latino)
   Cadena: TMDB (es-MX -> en-US -> es-ES) -> slug directo -> /buscar -> ficha
           -> data-resolved-url / data-player-token -> /api/player-url
           -> player.pelisserieshoy.com -> /s.php -> m3u8 / mp4
   Sin dependencias. Un solo archivo, autónomo.
*/

const BASE = 'https://sololatino.net';
const PLAYER = 'https://player.pelisserieshoy.com';
const TMDB = 'https://api.themoviedb.org/3';
const TMDB_KEY = '68e094699525b18a70bab2f86b1fa706';
const SHIELD_SALT = 'sololatino_render_shield_2026';

const MAX_SERVERS = 4;
const MAX_STREAMS = 30;
const MAX_SEARCHES = 8;
const MAX_PROBES = 12;
const MAX_FICHAS = 3;
const DEADLINE = 26000;

const log = (...a) => { try { console.log('[sololatino]', ...a); } catch (e) {} };

const UAS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
];
let uaIdx = 0;
const ua = () => UAS[uaIdx = (uaIdx + 1) % UAS.length];

const DOC_NAV = {
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1'
};

const FRAME_NAV = {
  'Sec-Fetch-Dest': 'iframe',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'cross-site',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1'
};

const XHR = {
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin'
};

const PROXIES = [
  u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u),
  u => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u)
];

/* ---------- HTTP con cookie jar ---------- */
const jar = Object.create(null);
let clockSkew = 0;

function cookieFor(host) {
  const j = jar[host];
  if (!j) return '';
  return Object.keys(j).map(k => k + '=' + j[k]).join('; ');
}

function absorb(host, res) {
  try {
    const d = res.headers.get('date');
    if (d) { const srv = Date.parse(d); if (srv) clockSkew = srv - Date.now(); }
  } catch (e) {}
  try {
    const raw = res.headers.get('set-cookie');
    if (!raw) return;
    raw.split(/,(?=[^;,]+=)/).forEach(part => {
      const pair = String(part).split(';')[0];
      const i = pair.indexOf('=');
      if (i > 0) {
        jar[host] = jar[host] || {};
        jar[host][pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
      }
    });
  } catch (e) {}
}

async function req(url, o) {
  o = o || {};
  const host = (String(url).match(/^https?:\/\/([^/]+)/) || [])[1] || '';
  const headers = Object.assign({
    'User-Agent': ua(),
    'Accept': o.json
      ? 'application/json, text/plain, */*'
      : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'es-MX,es;q=0.9,en;q=0.6'
  }, o.doc ? DOC_NAV : {}, o.frame ? FRAME_NAV : {}, o.xhr ? XHR : {},
    o.ref ? { Referer: o.ref } : {}, o.headers || {});

  const ck = cookieFor(host);
  if (ck) headers.Cookie = ck;

  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), o.timeout || 9000) : null;

  try {
    const res = await fetch(url, {
      method: o.method || 'GET',
      headers,
      body: o.body,
      redirect: 'follow',
      signal: ctl ? ctl.signal : undefined
    });
    absorb(host, res);
    const text = await res.text();
    if (!res.ok) { log('HTTP', res.status, url.slice(0, 80)); return o.json ? null : ''; }
    if (o.json) { try { return JSON.parse(text); } catch (e) { return null; } }
    return text;
  } catch (e) {
    log('ERR', url.slice(0, 80), e && e.message);
    return o.json ? null : '';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const isGoogle = t => /googleg_standard|images\/branding\/google/i.test(t || '');
const blocked = t => !t || t.length < 400 || isGoogle(t) ||
  /Attention Required|Just a moment|cf-browser-verification|Enable JavaScript and cookies/i.test(t);

async function getDoc(url, ref) {
  const direct = await req(url, { ref, doc: true });
  if (!blocked(direct)) return direct;
  log('bloqueo directo, espejo', url.slice(0, 70));
  for (const mk of PROXIES) {
    const via = await req(mk(url), { ref: BASE + '/' });
    if (!blocked(via)) { log('espejo OK'); return via; }
  }
  return direct || '';
}

/* ---------- utilidades de texto ---------- */
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'to', 'in', 'on', 'la', 'el', 'los', 'las', 'de', 'del', 'y', 'un', 'una', 'que']);

const norm = s => String(s || '')
  .toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, ' y ').replace(/[^a-z0-9]+/g, ' ').trim();

const tokens = s => norm(s).split(' ').filter(t => t.length > 1 && !STOP.has(t));
const uniq = arr => arr.filter((v, i, a) => v && a.indexOf(v) === i);

const decode = s => String(s || '')
  .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
  .replace(/&#0?39;|&apos;/gi, "'").replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>').replace(/&nbsp;/gi, ' ');

/* consulta limpia: sin año, sin "latino/hd", sin puntuación */
function cleanTitle(s) {
  return String(s || '')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(?:latino|castellano|espanol|español|subtitulado|sub|hd|full hd|4k|1080p|720p|480p)\b/gi, ' ')
    .replace(/[.,;¡!¿?"']/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function slugify(s) {
  return String(s || '')
    .toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' y ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/* variantes de consulta, de la más exacta a la más laxa */
function queryVariants(title) {
  const out = [];
  const add = s => {
    s = String(s || '').trim();
    if (s.length > 1 && !out.includes(s)) out.push(s);
  };
  const base = cleanTitle(title);
  add(base);
  add(String(base).split(':')[0]);
  add(String(base).split(/[-–—(]/)[0]);
  const w = tokens(base);
  if (w.length > 3) add(w.slice(0, 3).join(' '));
  if (w.length > 2) add(w.slice(0, 2).join(' '));
  if (w.length > 1) add(w[0]);
  return out.slice(0, 5);
}

/* slugs candidatos, incluidos los recortes de "Parte I / Part 1" */
function slugCandidates(title) {
  const out = [];
  const add = s => { s = String(s || '').replace(/^-+|-+$/g, ''); if (s.length > 1 && !out.includes(s)) out.push(s); };
  for (const v of queryVariants(title)) {
    const sl = slugify(v);
    add(sl);
    add(sl.replace(/-?(?:parte|part|parte-1|part-1|part-i)-?\d*$/i, ''));
    add(sl.replace(/-\d+$/, ''));
  }
  return out.slice(0, 4);
}

function qualityOf(s) {
  const t = String(s || '').toLowerCase();
  if (/2160|4k|uhd/.test(t)) return '4K';
  if (/1080|fullhd|full hd/.test(t)) return '1080p';
  if (/720|\bhd\b/.test(t)) return '720p';
  if (/480|\bsd\b/.test(t)) return '480p';
  if (/\bcam\b|\bts\b/.test(t)) return 'CAM';
  return 'Auto';
}
const QRANK = { '4K': 5, '1080p': 4, '720p': 3, '480p': 2, Auto: 1, CAM: 0 };

/* ---------- SHA-256 + escudo de render ---------- */
const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function sha256hex(msg) {
  const bytes = [];
  for (let i = 0; i < msg.length; i++) {
    const c = msg.charCodeAt(i);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  const bits = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bits / Math.pow(2, i * 8)) & 0xff);

  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = (bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (k + S1 + ch + SHA_K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      k = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + k) | 0;
  }
  return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

function renderShield(token, shift) {
  const min = Math.floor((Date.now() + clockSkew + (shift || 0)) / 60000);
  return sha256hex(token + ':' + min + ':' + SHIELD_SALT).slice(0, 16);
}

/* ---------- TMDB: es-MX -> en-US -> es-ES ---------- */
async function tmdbInfo(id, type) {
  const kind = (type === 'tv' || type === 'series') ? 'tv' : 'movie';
  const url = (lang, extra) =>
    `${TMDB}/${kind}/${id}?api_key=${TMDB_KEY}&language=${lang}${extra || ''}`;

  const [mx, en, es] = await Promise.all([
    req(url('es-MX', '&append_to_response=alternative_titles,external_ids'), { json: true }),
    req(url('en-US', '&append_to_response=alternative_titles,external_ids'), { json: true }),
    req(url('es-ES', '&append_to_response=alternative_titles'), { json: true })
  ]);

  const src = mx || en || es;
  if (!src) return null;

  const pick = (d, keys) => d ? keys.map(k => d[k]).filter(Boolean) : [];
  const alts = d => {
    const a = (d && d.alternative_titles) || {};
    return (a.titles || a.results || []).map(t => t && t.title).filter(Boolean);
  };

  /* orden exigido: latino (es-MX), luego inglés, luego castellano (es-ES) */
  const titles = [].concat(
    pick(mx, ['title', 'name']),
    alts(mx),
    pick(en, ['title', 'name']),
    alts(en),
    pick(es, ['title', 'name']),
    alts(es),
    pick(src, ['original_title', 'original_name'])
  );

  const year = Number(String(src.release_date || src.first_air_date || '').slice(0, 4)) || null;
  const imdb = ((mx && mx.external_ids) || (en && en.external_ids) || {}).imdb_id || '';
  return { titles: uniq(titles.map(cleanTitle)).slice(0, 10), year, kind, imdb };
}

/* ---------- parseo de resultados (sin límite de longitud) ---------- */
function parseCards(html) {
  const out = [];
  const seen = new Set();
  const html2 = String(html || '');
  const marks = [];
  const reMark = /class="[^"]*\bcard\b[^"]*"/gi;
  let mk;
  while ((mk = reMark.exec(html2)) !== null) marks.push(mk.index);
  if (!marks.length) return out;

  for (let i = 0; i < marks.length; i++) {
    const from = marks[i];
    const to = Math.min(html2.length, marks[i + 1] || from + 2600);
    const block = html2.slice(from, to);

    const a = /<a\b[^>]*href="([^"]+)"/i.exec(block);
    if (!a) continue;
    let href = decode(a[1]).split('#')[0].replace(/[?#].*$/, '');
    if (!/\/(pelicula|serie)\//.test(href) || /\/persona\//.test(href)) continue;
    if (href.startsWith('//')) href = 'https:' + href;
    else if (href.startsWith('/')) href = BASE + href;
    if (!/^https?:\/\//.test(href) || seen.has(href)) continue;
    seen.add(href);

    const t = /alt="([^"]*)"/i.exec(block) || /card__title[^>]*>([^<]+)</i.exec(block);
    let title = decode((t && t[1]) || '').replace(/\s+/g, ' ').trim();
    if (!title) title = (href.split('/').pop() || '').replace(/-/g, ' ');

    const y = /card__year">((?:19|20)\d{2})</i.exec(block) || /\b((?:19|20)\d{2})\b/.exec(block);
    out.push({ url: href, type: /\/serie\//.test(href) ? 'serie' : 'pelicula', title, year: y ? Number(y[1]) : null });
  }
  return out;
}

function mapSuggest(data) {
  if (!Array.isArray(data)) return [];
  const out = [];
  for (const it of data) {
    if (!it || !it.url || it.type === 'person') continue;
    const url = it.url.startsWith('http') ? it.url : BASE + it.url;
    if (!/\/(pelicula|serie)\//.test(url)) continue;
    out.push({
      url,
      type: /\/serie\//.test(url) ? 'serie' : 'pelicula',
      title: decode(it.title || ''),
      year: Number(it.year) || null
    });
  }
  return out;
}

/* ---------- slug directo: la vía más fiable ---------- */
async function probeDirect(slug, wantType) {
  const paths = wantType === 'serie' ? ['/serie/', '/pelicula/'] : ['/pelicula/', '/serie/'];
  for (const p of paths) {
    const url = BASE + p + slug;
    const html = await req(url, { doc: true, ref: BASE + '/', timeout: 7000 });
    if (html && /data-player-token|data-lang-group|server-btn/i.test(html)) {
      return { url, type: p === '/serie/' ? 'serie' : 'pelicula', title: slug.replace(/-/g, ' '), year: null, direct: true };
    }
  }
  return null;
}

/* ---------- puntuación ---------- */
function scoreOf(item, title, year) {
  const a = norm(item.title);
  const b = norm(title);
  if (!a || !b) return 90;
  let s = 90;
  if (a === b) s = 0;
  else if (a.startsWith(b) || b.startsWith(a)) s = 1;
  else {
    const want = tokens(title);
    const have = new Set(a.split(' '));
    if (want.length) {
      const hit = want.filter(t => have.has(t)).length;
      if (hit === want.length) s = 2;
      else if (hit / want.length >= 0.6) s = 4;
      else if (a.indexOf(b) >= 0) s = 6;
    }
  }
  if (year && item.year) s += Math.abs(item.year - year) <= 1 ? 0 : 15;
  else if (year) s += 4;
  return s;
}

function bestOf(pool, info, wantType) {
  let best = null, bestScore = Infinity;
  for (const item of pool) {
    for (const title of info.titles) {
      const s = scoreOf(item, title, info.year) + (item.type === wantType ? 0 : 30);
      if (s < bestScore) { bestScore = s; best = item; }
    }
  }
  return { best, bestScore };
}

/* ---------- búsqueda completa ---------- */
async function findEntries(info, wantType) {
  const pool = [];
  const seen = new Set();
  const push = it => { if (!it || seen.has(it.url)) return; seen.add(it.url); pool.push(it); };

  let probes = MAX_PROBES;
  for (const title of info.titles.slice(0, 5)) {
    for (const slug of slugCandidates(title)) {
      if (probes <= 0) break;
      probes--;
      const hit = await probeDirect(slug, wantType);
      if (hit) { hit.title = hit.title || title; log('slug directo OK', slug); push(hit); }
    }
    if (pool.some(i => i.type === wantType && scoreOf(i, title, info.year) <= 4)) break;
  }

  if (!pool.some(i => i.type === wantType && scoreOf(i, info.titles[0] || '', info.year) <= 4)) {
    const budget = { left: MAX_SEARCHES };
    for (const title of info.titles.slice(0, 3)) {
      for (const q of queryVariants(title)) {
        if (budget.left <= 0) break;
        budget.left--;
        /* sin &tipo: con tipo el sitio devuelve 0 resultados */
        const html = await getDoc(`${BASE}/buscar?q=${encodeURIComponent(q)}`, BASE + '/');
        const got = parseCards(html);
        log('buscar', JSON.stringify(q), '->', got.length, 'de', html.length, 'bytes');
        if (got.length) { got.forEach(push); break; }
      }
      if (pool.length) break;
    }

    if (!pool.length && budget.left > 0) {
      budget.left--;
      const api = await req(`${BASE}/api/search/suggest?q=${encodeURIComponent(info.titles[0] || '')}`, {
        json: true, ref: BASE + '/', xhr: true,
        headers: { 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json, text/plain, */*' }
      });
      const fromApi = mapSuggest(api);
      if (fromApi.length) { log('API suggest', fromApi.length); fromApi.forEach(push); }
    }
  }

  const { best, bestScore } = bestOf(pool, info, wantType);
  log('candidatos', pool.length, 'mejor =', best && best.title, bestScore);
  if (!best || bestScore > 14) return [];

  /* OJO: el paréntesis de Math.min tiene que cerrar ANTES del castigo por tipo,
     si no `...(array + 30)` hace spread de un string y devuelve NaN. */
  const ranked = pool
    .map(it => ({
      it,
      s: Math.min(...info.titles.map(t => scoreOf(it, t, info.year))) + (it.type === wantType ? 0 : 30)
    }))
    .filter(x => x.s <= 20)
    .sort((a, b) => a.s - b.s)
    .map(x => x.it);

  return ranked.slice(0, MAX_FICHAS);
}

/* ---------- ficha ---------- */
function parseServers(html) {
  const groups = [];
  const gRe = /data-lang-group="([a-zA-Z]{2,5})"/gi;
  let g;
  while ((g = gRe.exec(html)) !== null) groups.push({ at: g.index, lang: g[1].toLowerCase() });

  const langAt = idx => {
    let lang = '';
    for (const gr of groups) if (gr.at < idx) lang = gr.lang;
    return lang;
  };

  const out = [];
  const bRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
  let b;
  while ((b = bRe.exec(html)) !== null) {
    const attrs = b[1];
    if (!/server-btn/i.test(attrs)) continue;
    const resolved = /data-resolved-url="([^"]+)"/i.exec(attrs);
    const token = /data-player-token="([^"]+)"/i.exec(attrs);
    if (!resolved && !token) continue;
    const label = decode(b[2].replace(/<[^>]+>/g, ' ')).replace(/^[^\wÁÉÍÓÚÑáéíóúñ+]+/, '').trim();
    out.push({
      lang: langAt(b.index),
      label: label || 'Servidor',
      url: resolved ? decode(resolved[1]) : '',
      token: token ? decode(token[1]) : ''
    });
  }
  return out;
}

function metaCsrf(html) {
  const m = /<meta\s+name="csrf-token"\s+content="([^"]+)"/i.exec(html);
  return m ? m[1] : '';
}

/* ---------- /api/player-url ---------- */
async function warmCsrf(ref) {
  if (jar['sololatino.net'] && jar['sololatino.net']['XSRF-TOKEN']) return;
  await req(`${BASE}/sanctum/csrf-cookie`, { ref, xhr: true, timeout: 7000 });
}

async function resolveToken(token, fichaUrl, csrf) {
  await warmCsrf(fichaUrl);
  const xsrf = jar['sololatino.net'] && jar['sololatino.net']['XSRF-TOKEN'];

  for (const shift of [0, -60000]) {
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/plain, */*',
      'X-Requested-With': 'XMLHttpRequest',
      'X-SL-Render': renderShield(token, shift)
    };
    if (xsrf) headers['X-XSRF-TOKEN'] = decodeURIComponent(xsrf);
    else if (csrf) headers['X-CSRF-TOKEN'] = csrf;

    const d = await req(`${BASE}/api/player-url`, {
      method: 'POST', ref: fichaUrl, xhr: true, json: true,
      headers, body: JSON.stringify({ t: token })
    });
    if (d && d.url) { log('token resuelto', d.type || ''); return d.url; }
  }
  return null;
}

/* ---------- player.pelisserieshoy.com ---------- */
function fnv1a(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return (h >>> 0).toString(16);
}

const qs = obj => Object.keys(obj)
  .filter(k => obj[k] !== '' && obj[k] != null)
  .map(k => encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]))
  .join('&');

async function resolvePlayer(playerUrl, fichaUrl) {
  const html = await req(playerUrl, { ref: fichaUrl, frame: true });
  if (!html || isGoogle(html)) { log('player no servido', playerUrl.slice(0, 70)); return null; }

  const tokM = /(?:const\s+)?_t\s*=\s*['"]([^'"]{8,})['"]/.exec(html) || /data-tok="([^"]+)"/.exec(html);
  if (!tokM) { log('player sin _t'); return null; }
  const tok = tokM[1];

  const qcM = /_qc\s*=\s*"([^"]+)"/.exec(html);
  const qc = qcM ? qcM[1] : '';
  let qv = '';
  const qkM = /_qk\s*=\s*\[([^\]]+)\]/.exec(html);
  if (qkM) {
    const p = qkM[1].split(',').map(s => s.trim().replace(/^["']|["']$/g, ''));
    if (p.length >= 4) qv = p[1] + p[3] + p[0] + p[2];
  }
  const qt = (qv && qc) ? fnv1a(qv + '|clk|' + qc) : '';

  const post = params => req(`${PLAYER}/s.php`, {
    method: 'POST',
    ref: playerUrl,
    frame: true,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest', Origin: PLAYER },
    body: qs(Object.assign({}, params, qv ? { rt: qv } : {}, qt ? { tk: qt } : {})),
    json: true
  });

  await post({ a: 'click', tok, ts: '1' });
  let scan = await post({ a: '1', tok });
  if (scan && (scan.error === 'no_click' || scan.error === 'rate_limited')) {
    await post({ a: 'click', tok, ts: '1' });
    scan = await post({ a: '1', tok });
  }
  if (!scan) return null;

  let servers = Array.isArray(scan.s) ? scan.s : [];
  if (!servers.length && scan.langs_s) {
    const keys = Object.keys(scan.langs_s);
    const lat = keys.find(k => /^(mx|lat|latino|LAT)$/i.test(k));
    if (lat && Array.isArray(scan.langs_s[lat])) servers = scan.langs_s[lat];
    if (!servers.length) servers = Object.values(scan.langs_s).flat();
  }
  if (!servers.length) { log('scan sin servidores', scan.error || ''); return null; }

  const streams = [];
  for (const pair of servers.slice(0, MAX_SERVERS)) {
    const label = Array.isArray(pair) ? pair[0] : (pair && pair.label);
    const v = Array.isArray(pair) ? pair[1] : (pair && (pair.url || pair.u));
    if (!v) continue;

    const d = await post({ a: '2', v, tok });
    if (!d) continue;

    if (d.type === 'mp4' && d.u) {
      streams.push({ label: label || 'Servidor', url: d.u, kind: 'mp4' });
    } else if (d.type === 'iframe' && d.url) {
      streams.push({ label: label || 'Servidor', url: d.url, kind: 'iframe' });
    } else if (d.u) {
      const sig = d.sig || d.signature || '';
      streams.push({
        label: label || 'Servidor',
        url: `${PLAYER}/p.php?url=${encodeURIComponent(d.u)}&sig=${encodeURIComponent(sig)}${d.ctx ? '&ctx=' + encodeURIComponent(d.ctx) : ''}`,
        kind: 'm3u8'
      });
    }
  }
  log('resueltos', streams.length, 'de', servers.length);
  return streams;
}

/* ---------- entrada ---------- */
async function getStreams(tmdbId, type, season, episode, extra) {
  const started = Date.now();
  const late = () => Date.now() - started > DEADLINE;

  try {
    const isTv = type === 'tv' || type === 'series';
    let info = await tmdbInfo(tmdbId, type);

    if (!info || !info.titles.length) {
      const given = extra && (extra.title || extra.name);
      if (!given) { log('sin TMDB y sin título'); return []; }
      info = { titles: [cleanTitle(given)], year: Number(extra.year) || null, kind: isTv ? 'tv' : 'movie', imdb: '' };
      log('sin TMDB, uso título recibido:', info.titles[0]);
    }

    const wantType = info.kind === 'tv' ? 'serie' : 'pelicula';
    const entries = await findEntries(info, wantType);
    if (!entries.length) { log('sin coincidencia'); return []; }

    let ficha = '';
    let html = '';
    let servers = [];

    for (const entry of entries) {
      if (late()) break;
      let url = entry.url;
      if (info.kind === 'tv') {
        url = `${entry.url.replace(/\/$/, '')}/temporada-${season || 1}/episodio-${episode || 1}`;
      }
      let h = await getDoc(url, BASE + '/');
      let s = h ? parseServers(h) : [];

      if (!s.length && info.kind === 'tv') {
        h = await getDoc(entry.url, BASE + '/');
        s = h ? parseServers(h) : [];
        if (s.length) url = entry.url;
      }
      if (s.length) { ficha = url; html = h; servers = s; break; }
      log('ficha sin servidores', url.slice(-60));
    }

    if (!ficha) { log('ninguna ficha útil'); return []; }

    const csrf = metaCsrf(html);
    const order = { mx: 0, lat: 0, es: 1, '': 2 };
    servers.sort((a, b) => (order[a.lang] ?? 3) - (order[b.lang] ?? 3));
    log('ficha servidores', servers.length, 'langs', uniq(servers.map(s => s.lang)).join('/') || '-');

    const targets = [];
    const seenTarget = new Set();
    const pushTarget = (url, lang, label) => {
      if (!url || seenTarget.has(url)) return;
      seenTarget.add(url);
      targets.push({ url, lang, label });
    };

    for (const srv of servers) if (srv.url) pushTarget(srv.url, srv.lang, srv.label);

    let resolved = 0;
    for (const srv of servers) {
      if (late() || resolved >= MAX_SERVERS) break;
      if (!srv.token) continue;
      resolved++;
      const url = await resolveToken(srv.token, ficha, csrf);
      if (url) pushTarget(url, srv.lang, srv.label);
    }

    if (info.kind === 'movie' && info.imdb && !targets.length) {
      pushTarget(`${PLAYER}/f/${info.imdb}`, 'mx', 'Principal');
    }

    const out = [];
    const seen = new Set();
    const langName = l => (l === 'es' ? 'Castellano' : 'Latino');

    for (const t of targets) {
      if (late()) { log('tiempo agotado'); break; }

      if (t.url.indexOf(PLAYER) !== 0) {
        if (seen.has(t.url)) continue;
        seen.add(t.url);
        out.push({
          name: 'SoloLatino',
          title: `${langName(t.lang)} · ${t.label}`,
          quality: 'Auto',
          url: t.url,
          headers: { Referer: ficha, 'User-Agent': ua() }
        });
        continue;
      }

      const got = await resolvePlayer(t.url, ficha);
      if (got) {
        for (const g of got) {
          if (seen.has(g.url)) continue;
          seen.add(g.url);
          out.push({
            name: 'SoloLatino',
            title: `${langName(t.lang)} · ${g.label}${g.kind === 'iframe' ? ' (iframe)' : ''}`,
            quality: qualityOf(g.url + ' ' + g.label),
            url: g.url,
            headers: {
              Referer: g.kind === 'iframe' ? ficha : `${PLAYER}/`,
              Origin: PLAYER,
              'User-Agent': ua()
            }
          });
        }
      }
      if (!seen.has(t.url)) {
        seen.add(t.url);
        out.push({
          name: 'SoloLatino',
          title: `${langName(t.lang)} · ${t.label} (abrir player)`,
          quality: 'Auto',
          url: t.url,
          headers: { Referer: ficha, 'User-Agent': ua() }
        });
      }
    }

    if (!out.length) {
      out.push({
        name: 'SoloLatino',
        title: 'Latino · Abrir en el sitio',
        quality: 'Auto',
        url: ficha,
        headers: { Referer: BASE + '/', 'User-Agent': ua() }
      });
    }

    log('total', out.length);
    return out.sort((a, b) => QRANK[b.quality] - QRANK[a.quality]).slice(0, MAX_STREAMS);
  } catch (e) {
    log('fallo', e && e.message);
    return [];
  }
}

module.exports = { getStreams, _sha256hex: sha256hex };
