import { get, getJson, pool } from './http.js';
import { decodeEntities, pickBest, links } from './match.js';
import { resolveEmbed } from './resolvers.js';

const TMDB_KEY = '68e094699525b18a70bab2f86b1fa706';
const TMDB = 'https://api.themoviedb.org/3';
const MAX_EMBEDS = 12;
const MAX_STREAMS = 25;

export async function tmdbMeta(tmdbId, mediaType) {
  const kind = mediaType === 'tv' || mediaType === 'series' ? 'tv' : 'movie';
  const [es, en] = await Promise.allSettled([
    getJson(`${TMDB}/${kind}/${tmdbId}?api_key=${TMDB_KEY}&language=es-MX&append_to_response=alternative_titles,external_ids`),
    getJson(`${TMDB}/${kind}/${tmdbId}?api_key=${TMDB_KEY}&language=en-US`)
  ]);
  const a = es.status === 'fulfilled' ? es.value : null;
  const b = en.status === 'fulfilled' ? en.value : null;
  const src = a || b;
  if (!src) return null;

  const titles = new Set();
  [a && a.title, a && a.name, b && b.title, b && b.name, src.original_title, src.original_name]
    .forEach(t => t && titles.add(t));
  const alt = (a && a.alternative_titles) || {};
  (alt.titles || alt.results || []).forEach(t => t && t.title && titles.add(t.title));

  const date = src.release_date || src.first_air_date || '';
  return {
    title: (a && (a.title || a.name)) || (b && (b.title || b.name)),
    titles: Array.from(titles).slice(0, 8),
    year: date ? Number(date.slice(0, 4)) : null
  };
}

export function iframes(html) {
  const out = [];
  const seen = new Set();
  const re = /<(?:iframe|embed)[^>]+src=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let src = decodeEntities(m[1]);
    if (src.startsWith('//')) src = 'https:' + src;
    if (/^https?:\/\//.test(src) && !seen.has(src)) { seen.add(src); out.push(src); }
  }
  return out;
}

export function directMedia(html) {
  const out = [];
  const seen = new Set();
  const re = /["'(](https?:\/\/[^"')\s]+?\.(?:m3u8|mp4)(?:\?[^"')\s]*)?)["')]/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const u = m[1].replace(/\\\//g, '/');
    if (!seen.has(u)) { seen.add(u); out.push(u); }
  }
  return out;
}

export function qualityOf(text) {
  const t = String(text || '').toLowerCase();
  if (/2160|4k|uhd/.test(t)) return '4K';
  if (/1080|fullhd|full hd/.test(t)) return '1080p';
  if (/720|hd/.test(t)) return '720p';
  if (/480|sd/.test(t)) return '480p';
  if (/\bcam\b|\bts\b/.test(t)) return 'CAM';
  return 'Auto';
}

const RANK = { '4K': 5, '1080p': 4, '720p': 3, '480p': 2, 'Auto': 1, 'CAM': 0 };

export function finalize(streams, site) {
  const seen = new Set();
  const out = [];
  streams.forEach(s => {
    if (!s || !s.url) return;
    const key = s.url.split('?')[0];
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  });
  out.sort((x, y) => RANK[y.quality] - RANK[x.quality]);
  return out.slice(0, MAX_STREAMS);
}

export async function harvest(html, pageUrl, site) {
  const referer = site.referer || site.base + '/';
  const found = directMedia(html).map(u => ({
    name: site.name,
    title: `${site.lang || 'Latino'} · ${qualityOf(u)}`,
    url: u,
    quality: qualityOf(u),
    headers: { 'Referer': pageUrl, 'User-Agent': 'Mozilla/5.0' }
  }));

  const embeds = iframes(html).slice(0, MAX_EMBEDS);
  const resolved = await pool(embeds, 5, async (embed) => {
    const urls = await resolveEmbed(embed, pageUrl);
    const host = (embed.match(/^https?:\/\/([^/]+)/) || [])[1] || 'servidor';
    return urls.map(u => ({
      name: site.name,
      title: `${site.lang || 'Latino'} · ${host.replace(/^www\./, '')} · ${qualityOf(u)}`,
      url: u,
      quality: qualityOf(u),
      headers: { 'Referer': embed, 'User-Agent': 'Mozilla/5.0' }
    }));
  });

  return found.concat(...resolved);
}

export async function searchByHtml(site, query, filter) {
  const html = await get(site.base + site.searchPath + encodeURIComponent(query), { referer: site.base + '/' });
  return links(html, site.base, filter);
}

export async function searchByWpRest(site, query, filter) {
  const items = await getJson(`${site.base}/wp-json/wp/v2/search?search=${encodeURIComponent(query)}&per_page=8`);
  if (!Array.isArray(items)) return [];
  return items
    .map(i => i && i.url)
    .filter(Boolean)
    .map(u => {
      const path = u.split('?')[0].replace(/\/+$/, '');
      return { href: path, slug: path.split('/').pop() };
    })
    .filter(c => !filter || filter.test(c.href.slice(site.base.length)));
}

export async function run(site, tmdbId, mediaType, season, episode) {
  const log = (...a) => console.log('[' + site.id + ']', ...a);
  try {
    const meta = await tmdbMeta(tmdbId, mediaType);
    if (!meta || !meta.title) { log('sin metadata'); return []; }
    log('titulo:', meta.title, meta.year);

    const isTv = mediaType === 'tv' || mediaType === 'series';
    const queries = [meta.title].concat(meta.titles).slice(0, 3);

    let candidates = [];
    for (const q of queries) {
      candidates = await site.search(site, q, meta);
      if (candidates && candidates.length) break;
    }
    if (!candidates || !candidates.length) { log('sin resultados'); return []; }

    const best = pickBest(candidates, meta.title, meta.year);
    if (!best) { log('sin match aceptable'); return []; }
    log('match:', best.href);

    let pageUrl = best.href;
    if (isTv && episode && site.episode) {
      const epUrl = await site.episode(site, best, season, episode);
      if (epUrl) pageUrl = epUrl;
      else log('episodio no resuelto, uso detalle');
    }

    const html = await get(pageUrl, { referer: site.base + '/' });
    const streams = await harvest(html, pageUrl, site);
    log('streams:', streams.length);
    return finalize(streams, site);
  } catch (e) {
    log('error:', e && e.message);
    return [];
  }
}