import { get, pool } from '../_core/http.js';
import { tmdbMeta, pickBest, harvest, finalize, qualityOf } from '../_core/engine.js';
import { decodeEntities, slugify, tokens, pickBest as _pb } from '../_core/match.js';
import { resolveEmbed, b64decode } from '../_core/resolvers.js';

const BASE = 'https://www3.animeflv.net';

const site = { id: 'animeflv', name: 'AnimeFLV', base: BASE, lang: 'Sub' };

async function search(query) {
  const html = await get(`${BASE}/browse?q=${encodeURIComponent(query)}`, { referer: BASE + '/' });
  const out = [];
  const seen = new Set();
  const re = /<a[^>]+href=["'](\/anime\/[^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const path = decodeEntities(m[1]).replace(/\/+$/, '');
    const slug = path.split('/').pop();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ href: BASE + path, slug });
  }
  return out;
}

async function findEpisode(detailUrl, slug, episode) {
  const html = await get(detailUrl, { referer: BASE + '/' });
  const show = tokens(slug);
  const re = /href=["']([^"']*\/ver\/[^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let href = decodeEntities(m[1]);
    if (href.startsWith('/')) href = BASE + href;
    const tail = slugify(href.split('?')[0].replace(/\/+$/, '').split('/').pop());
    if (!show.every(t => tail.includes(t))) continue;
    if (new RegExp('-' + episode + '$').test(tail)) return href;
  }
  return null;
}

function videoCodes(html) {
  const out = [];
  const re = /\{\s*["']server["']\s*:\s*["']([^"']+)["']\s*,\s*["']code["']\s*:\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = b64decode(m[2]);
    if (/^https?:\/\//.test(url)) out.push({ server: m[1], url });
  }
  return out;
}

export async function getStreams(tmdbId, mediaType, season, episode) {
  const log = (...a) => console.log('[animeflv]', ...a);
  try {
    const meta = await tmdbMeta(tmdbId, mediaType);
    if (!meta || !meta.title) return [];

    let candidates = await search(meta.title);
    if (!candidates.length && meta.titles.length) candidates = await search(meta.titles[0]);
    if (!candidates.length) return [];

    const best = pickBest(candidates, meta.title, meta.year);
    if (!best) return [];

    const isTv = mediaType === 'tv' || mediaType === 'series';
    let pageUrl = best.href;
    if (isTv && episode) {
      const ep = await findEpisode(best.href, best.slug, episode);
      if (ep) pageUrl = ep;
    }

    const html = await get(pageUrl, { referer: BASE + '/' });
    const streams = await harvest(html, pageUrl, site);

    const codes = videoCodes(html).slice(0, 12);
    const extra = await pool(codes, 5, async (c) => {
      const urls = await resolveEmbed(c.url, pageUrl);
      return urls.map(u => ({
        name: 'AnimeFLV',
        title: `Sub · ${c.server} · ${qualityOf(u)}`,
        url: u,
        quality: qualityOf(u),
        headers: { Referer: c.url }
      }));
    });

    log('streams:', streams.length + extra.length);
    return finalize(streams.concat(...extra), site);
  } catch (e) {
    log('error:', e && e.message);
    return [];
  }
}