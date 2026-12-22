import { get, getJson } from '../_core/http.js';
import { run } from '../_core/engine.js';
import { decodeEntities } from '../_core/match.js';

const BASE = 'https://sololatino.net';

const site = {
  id: 'sololatino',
  name: 'SoloLatino',
  base: BASE,
  lang: 'Latino',

  async search(self, query) {
    const data = await getJson(`${BASE}/api/search/suggest?q=${encodeURIComponent(query)}`);
    return (data && data.data || []).map(r => ({
      href: BASE + '/' + (r.type === 'serie' ? 'serie' : 'pelicula') + '/' + r.slug,
      slug: r.slug,
      type: r.type
    }));
  },

  async episode(self, best, season, episode) {
    if (best.type !== 'serie') return null;
    return `${BASE}/serie/${best.slug}/temporada-${season}/episodio-${episode}`;
  }
};

export async function getStreams(tmdbId, mediaType, season, episode) {
  const streams = await run(site, tmdbId, mediaType, season, episode);
  if (!streams.length) return [];

  // SoloLatino firma el player con un token por página: hay que resolverlo aparte.
  const out = [];
  for (const s of streams) {
    if (!/sololatino/.test(s.url)) { out.push(s); continue; }
    try {
      const html = await get(s.url, { referer: BASE + '/' });
      const token = /token["']\s*:\s*["']([^"']+)/.exec(html);
      const servers = [];
      const re = /\[\s*["']([^"']{1,40})["']\s*,\s*["'](https?:\/\/[^"']+)["']/g;
      const clean = html.replace(/\\\//g, '/');
      let m;
      while ((m = re.exec(clean)) !== null) servers.push({ label: decodeEntities(m[1]), url: m[2] });

      for (const svr of servers) {
        const headers = { 'Content-Type': 'application/json', 'Referer': s.url };
        if (token) headers['Authorization'] = 'Bearer ' + token[1];
        const res = await fetch(BASE + '/api/player-url', {
          method: 'POST',
          headers,
          body: JSON.stringify({ url: svr.url })
        });
        if (!res.ok) continue;
        const j = await res.json();
        const u = j && (j.url || (j.data && j.data.url));
        if (u) out.push({ name: 'SoloLatino', title: 'Latino · ' + svr.label, url: u, quality: 'Auto', headers: { 'Referer': s.url } });
      }
    } catch (e) { /* ignora */ }
  }
  return out;
}