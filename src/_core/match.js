const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'to', 'in', 'on', 'la', 'el', 'los', 'las', 'de', 'del', 'y', 'un', 'una', 'que']);

export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' y ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function slugify(s) { return norm(s).replace(/\s+/g, '-'); }

export function tokens(s) { return norm(s).split(' ').filter(t => t.length > 1 && !STOP.has(t)); }

export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&nbsp;/gi, ' ');
}

export function score(candidateSlug, title) {
  const c = norm(candidateSlug).replace(/\s+/g, '');
  const t = norm(title).replace(/\s+/g, '');
  if (!c || !t) return 90;
  if (c === t) return 0;
  if (c.startsWith(t)) return 1;
  const want = tokens(title);
  if (want.length) {
    const have = new Set(norm(candidateSlug).split(' '));
    if (want.every(w => have.has(w))) return 2;
    const hit = want.filter(w => have.has(w)).length;
    if (hit / want.length >= 0.6) return 4;
  }
  if (c.indexOf(t) >= 0) return 6;
  return 90;
}

export function yearPenalty(candidateSlug, year) {
  if (!year) return 0;
  const m = String(candidateSlug).match(/(19|20)\d{2}/);
  if (!m) return 0;
  return Math.abs(Number(m[0]) - Number(year)) <= 1 ? 0 : 15;
}

export function pickBest(candidates, title, year) {
  let best = null;
  let bestScore = 1e9;
  candidates.forEach(c => {
    const s = score(c.slug, title) + yearPenalty(c.slug, year);
    if (s < bestScore) { bestScore = s; best = c; }
  });
  return bestScore <= 25 ? best : null;
}

export function links(html, base, filter) {
  const out = [];
  const seen = new Set();
  const re = /<a[^>]+href=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let href = decodeEntities(m[1]);
    if (href.startsWith('//')) href = 'https:' + href;
    if (href.startsWith('/')) href = base + href;
    if (!href.startsWith(base)) continue;
    const path = href.slice(base.length).split('?')[0].split('#')[0].replace(/\/+$/, '');
    if (!path || (filter && !filter.test(path))) continue;
    const slug = path.split('/').pop();
    if (!slug || !/[a-z]/i.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ href: base + path, slug: slug });
  }
  return out;
}