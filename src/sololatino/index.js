'use strict';
/* SoloLatino — scraper para Nuvio (Latino)
   GET con detección de bloqueo de Cloudflare y espejo de respaldo.
   Flujo: API suggest o /buscar -> ficha -> data-resolved-url (mx) -> s.php -> p.php
*/

const BASE = 'https://sololatino.net';
const PLAYER = 'https://player.pelisserieshoy.com';
const TMDB = 'https://api.themoviedb.org/3';
const TMDB_KEY = '68e094699525b18a70bab2f86b1fa706';
const MAX_SERVERS = 3;
const MAX_STREAMS = 25;
const MAX_TITLES = 2;
const DEADLINE = 22000;

const log = (...a) => { try { console.log('[sololatino]', ...a); } catch (e) {} };

const UAS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
];
let uaIdx = 0;
const ua = () => UAS[uaIdx = (uaIdx + 1) % UAS.length];

const BROWSER_HEADERS = {
  'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
  'sec-ch-ua-mobile': '?1',
  'sec-ch-ua-platform': '"Android"',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1',
  'Accept-Encoding': 'gzip, deflate, br'
};

const PROXIES = [
  u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u),
  u => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u),
  u => 'https://corsproxy.io/?url=' + encodeURIComponent(u)
];

/* ---------- HTTP ---------- */
const jar = Object.create(null);

function cookieFor(host) {
  const j = jar[host];
  if (!j) return '';
  return Object.keys(j).map(k => k + '=' + j[k]).join('; ');
}

function absorb(host, res) {
  try {
    const raw = res.headers && res.headers.get ? res.headers.get('set-cookie') : null;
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
      : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'es-MX,es;q=0.9,en;q=0.6'
  }, o.browser ? BROWSER_HEADERS : {}, o.ref ? { Referer: o.ref } : {}, o.headers || {});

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
    if (!res.ok) { log('HTTP', res.status, url); return o.json ? null : ''; }
    if (o.json) { try { return JSON.parse(text); } catch (e) { return null; } }
    return text;
  } catch (e) {
    log('ERR', url, e && e.message);
    return o.json ? null : '';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const blocked = t => !t || t.length < 400 ||
  /Attention Required|Just a moment|cf-browser-verification|Enable JavaScript and cookies|__cf_chl_/i.test(t);

async function getDoc(url, ref) {
  const direct = await req(url, { ref, browser: true });
  if (!blocked(direct)) return direct;
  log('bloqueo directo, probando espejo', url.slice(0, 60));
  for (const mk of PROXIES) {
    const via = await req(mk(url), { ref: BASE + '/' });
    if (!blocked(via)) { log('espejo OK', mk(url).slice(0, 46)); return via; }
  }
  return direct || '';
}

/* ---------- utilidades ---------- */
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

/* ---------- TMDB ---------- */
async function tmdbInfo(id, type) {
  const kind = (type === 'tv' || type === 'series') ? 'tv' : 'movie';
  const [es, en] = await Promise.all([
    req(`${TMDB}/${kind}/${id}?api_key=${TMDB_KEY}&language=es-MX&append_to_response=alternative_titles`, { json: true }),
    req(`${TMDB}/${kind}/${id}?api_key=${TMDB_KEY}&language=en-US`, { json: true })
  ]);
  const d = es || en;
  if (!d) return null;

  const titles = [d.title, d.name, d.original_title, d.original_name, es && es.title, en && en.title, en && en.name];
  const alt = (es && es.alternative_titles) || {};
  (alt.titles || alt.results || []).forEach(t => t && t.title && titles.push(t.title));

  const year = Number(String(d.release_date || d.first_air_date || '').slice(0, 4)) || null;
  return { titles: uniq(titles).slice(0, 6), year, kind };
}

/* ---------- búsqueda ---------- */
function parseSearchHtml(html) {
  const out = [];
  const re = /<a\s+href="([^"]*\/\/(?:pelicula|serie)\/[^"]+)"[^>]*>([\s\S]{0,400}?)<img[^>]*alt="([^"]*)"/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = m[1].startsWith('http') ? m[1] : BASE + m[1];
    const tail = html.slice(re.lastIndex, re.lastIndex + 260);
    const y = /card__year">(\d{4})</.exec(tail);
    out.push({ url, type: /\/serie\//.test(url) ? 'serie' : 'pelicula', title: decode(m[3]), year: y ? Number(y[1]) : null });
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

async function searchTitle(title) {
  const api = await req(`${BASE}/api/search/suggest?q=${encodeURIComponent(title)}`, {
    json: true,
    ref: BASE + '/',
    browser: true,
    headers: { 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json, text/plain, */*' }
  });
  const fromApi = mapSuggest(api);
  if (fromApi.length) { log('API suggest', fromApi.length); return fromApi; }

  const html = await getDoc(`${BASE}/buscar?q=${encodeURIComponent(title)}`);
  const fromHtml = parseSearchHtml(html);
  log('HTML buscar', fromHtml.length);
  return fromHtml;
}

function scoreOf(item, title, year) {
  const a = norm(item.title);
  const b = norm(title);
  if (!a || !b) return 90;
  let s = 90;
  if (a === b) s = 0;
  else if (a.startsWith(b) || b.startsWith(a)) s = 1;
  else {
    const want = tokens(title);
    const have = new Set(norm(item.title).split(' '));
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

async function findEntry(info, kind) {
  const wantType = kind === 'tv' ? 'serie' : 'pelicula';
  const pool = [];
  const seen = new Set();

  for (const title of info.titles.slice(0, MAX_TITLES)) {
    for (const item of await searchTitle(title)) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      pool.push(item);
    }
    if (pool.some(i => i.type === wantType && scoreOf(i, title, info.year) <= 2)) break;
  }

  let best = null;
  let bestScore = Infinity;
  for (const item of pool) {
    for (const title of info.titles) {
      const s = scoreOf(item, title, info.year) + (item.type === wantType ? 0 : 30);
      if (s < bestScore) { bestScore = s; best = item; }
    }
  }
  log('candidatos', pool.length, 'mejor =', best && best.title, bestScore);
  return bestScore <= 12 ? best : null;
}

/* ---------- ficha ---------- */
function parseServers(html) {
  const groups = [];
  const gRe = /data-lang-group="([a-z]{2,5})"/gi;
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

/* ---------- player ---------- */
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
  const html = await req(playerUrl, { ref: fichaUrl, browser: true });
  if (!html) return null;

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
    const lat = scan.langs_s.mx || scan.langs_s.LAT || scan.langs_s.lat;
    if (Array.isArray(lat)) servers = lat;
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
async function getStreams(tmdbId, type, season, episode) {
  const started = Date.now();
  const late = () => Date.now() - started > DEADLINE;

  try {
    const info = await tmdbInfo(tmdbId, type);
    if (!info || !info.titles.length) { log('sin TMDB'); return []; }

    const entry = await findEntry(info, info.kind);
    if (!entry) { log('sin coincidencia'); return []; }

    let ficha = entry.url;
    if (info.kind === 'tv') {
      ficha = `${entry.url.replace(/\/$/, '')}/temporada-${season || 1}/episodio-${episode || 1}`;
    }

    const html = await getDoc(ficha, BASE + '/');
    if (!html) { log('ficha vacía', ficha); return []; }

    const servers = parseServers(html);
    log('ficha', ficha, 'servidores', servers.length);

    const order = { mx: 0, lat: 0, es: 1, '': 2 };
    servers.sort((a, b) => (order[a.lang] ?? 3) - (order[b.lang] ?? 3));

    const out = [];
    const seen = new Set();
    const langName = l => (l === 'es' ? 'Castellano' : 'Latino');

    for (const srv of servers) {
      if (late()) { log('tiempo agotado'); break; }
      const target = srv.url;
      if (!target) continue;

      if (target.indexOf(PLAYER) === 0) {
        const got = await resolvePlayer(target, ficha);
        if (got) {
          for (const g of got) {
            if (seen.has(g.url)) continue;
            seen.add(g.url);
            out.push({
              name: 'SoloLatino',
              title: `${langName(srv.lang)} · ${srv.label}${g.kind === 'iframe' ? ' (iframe)' : ''}`,
              quality: qualityOf(g.url + ' ' + srv.label),
              url: g.url,
              headers: {
                Referer: g.kind === 'iframe' ? ficha : `${PLAYER}/`,
                Origin: PLAYER,
                'User-Agent': ua()
              }
            });
          }
        }
        if (!seen.has(target)) {
          seen.add(target);
          out.push({
            name: 'SoloLatino',
            title: `${langName(srv.lang)} · ${srv.label} (abrir player)`,
            quality: 'Auto',
            url: target,
            headers: { Referer: ficha, 'User-Agent': ua() }
          });
        }
        continue;
      }

      if (!seen.has(target)) {
        seen.add(target);
        out.push({
          name: 'SoloLatino',
          title: `${langName(srv.lang)} · ${srv.label}`,
          quality: 'Auto',
          url: target,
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

    return out.sort((a, b) => QRANK[b.quality] - QRANK[a.quality]).slice(0, MAX_STREAMS);
  } catch (e) {
    log('fallo', e && e.message);
    return [];
  }
}

module.exports = { getStreams };