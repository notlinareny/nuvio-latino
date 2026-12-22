import { get } from '../_core/http.js';
import { run, searchByHtml, searchByWpRest } from '../_core/engine.js';
import { decodeEntities, slugify, tokens } from '../_core/match.js';

const BASE = 'https://pelispedia.mov';
const FILTER = /^\/(pelicula|serie)\//i;

const site = {
  id: 'pelispedia',
  name: 'PelisPedia',
  base: BASE,
  lang: 'Latino',
  searchPath: '/?s=',

  async search(self, query) {
    try {
      const a = await searchByWpRest(self, query, FILTER);
      if (a.length) return a;
    } catch (e) { /* sigue */ }
    return searchByHtml(self, query, FILTER);
  },

  async episode(self, best, season, episode) {
    const html = await get(best.href, { referer: BASE + '/' });
    const show = tokens(best.slug);
    const re = /href=["']([^"']+)["']/g;
    let m;
    while ((m = re.exec(html)) !== null) {
      let href = decodeEntities(m[1]);
      if (href.startsWith('/')) href = BASE + href;
      if (!href.startsWith(BASE)) continue;
      const tail = slugify(href.split('?')[0].replace(/\/+$/, '').split('/').pop());
      if (!show.every(t => tail.includes(t))) continue;
      if (/temporada|episodio|capitulo/i.test(href) && new RegExp('(^|[^0-9])0*' + episode + '([^0-9]|$)').test(tail)) return href;
    }
    return null;
  }
};

export async function getStreams(tmdbId, mediaType, season, episode) {
  return run(site, tmdbId, mediaType, season, episode);
}