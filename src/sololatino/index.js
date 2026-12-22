import { get, getJson } from '../_core/http.js';
import { tmdbMeta, qualityOf, finalize } from '../_core/engine.js';
import { pickBest, decodeEntities } from '../_core/match.js';

const BASE = 'https://sololatino.net';
const site = { id: 'sololatino', name: 'SoloLatino', base: BASE, lang: 'Latino' };

async function search(query) {
  const data = await getJson(`${BASE}/api/search/suggest?q=${encodeURIComponent(query)}`);
  return ((data && data.data) || []).map(r => ({
    href: `${BASE}/${r.type === 'serie' ? 'serie' : 'pelicula'}/${r.slug}`,
    slug: r.slug,
    type: r.type
  }));
}

export async function getStreams(tmdbId, mediaType, season, episode) {
  const log = (...a) => console.log('[sololatino]', ...a);
  try {
    const meta = await tmdbMeta(tmdbId, mediaType);
    if (!meta || !meta.title) return [];

    let candidates = await search(meta.title);
    if (!candidates.length && meta.titles.length) candidates = await search(meta.titles[0]);
    if (!candidates.length) return [];

    const best = pickBest(candidates, meta.title, meta.year);
    if (!best) return [];

    const isTv = mediaType === 'tv' || mediaType === 'series';
    const pageUrl = (isTv && episode && best.type === 'serie')
      ? `${BASE}/serie/${best.slug}/temporada-${season}/episodio-${episode}`
      : best.href;

    const html = await get(pageUrl, { referer: BASE + '/' });
    const token = /token["']\s*:\s*["']([^"']+)/.exec(html);

    const servers = [];
    const re = /\[\s*["']([^"']{1,40})["']\s*,\s*["'](https?:\/\/[^"']+)["']/g;
    const clean = html.replace(/\\\//g, '/');
    let m;
    while ((m = re.exec(clean)) !== null) servers.push({ label: decodeEntities(m[1]), url: m[2] });
    log('servidores:', servers.length);

    const out = [];
    for (const svr of servers.slice(0, 12)) {
      try {
        const headers = { 'Content-Type': 'application/json', 'Referer': pageUrl, 'User-Agent': 'Mozilla/5.0' };
        if (token) headers['Authorization'] = 'Bearer ' + token[1];
        const res = await fetch(`${BASE}/api/player-url`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ url: svr.url })
        });
        if (!res.ok) continue;
        const j = await res.json();
        const u = j && (j.url || (j.data && j.data.url));
        if (u) out.push({
          name: 'SoloLatino',
          title: 'Latino · ' + svr.label,
          url: u,
          quality: qualityOf(u),
          headers: { Referer: pageUrl }
        });
      } catch (e) { /* servidor caído */ }
    }
    log('streams:', out.length);
    return finalize(out, site);
  } catch (e) {
    log('error:', e && e.message);
    return [];
  }
}