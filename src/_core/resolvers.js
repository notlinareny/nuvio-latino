import { get } from './http.js';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';

export function b64decode(str) {
  const clean = String(str).replace(/[^A-Za-z0-9+/=]/g, '');
  let out = '', buf = 0, bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = B64.indexOf(clean[i]);
    if (v < 0 || v === 64) continue;
    buf = (buf << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out += String.fromCharCode((buf >> bits) & 0xff); }
  }
  return out;
}

function rot13(s) {
  return String(s).replace(/[a-zA-Z]/g, c => {
    const b = c <= 'Z' ? 65 : 97;
    return String.fromCharCode((c.charCodeAt(0) - b + 13) % 26 + b);
  });
}

// Desempaqueta eval(function(p,a,c,k,e,d) ... ) — el P.A.C.K.E.R. de siempre.
function unpack(src) {
  const m = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/.exec(src);
  if (!m) return null;
  let p = m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  const base = parseInt(m[2], 10);
  let count = parseInt(m[3], 10);
  const dict = m[4].split('|');
  while (count--) {
    if (dict[count]) p = p.replace(new RegExp('\\b' + count.toString(base) + '\\b', 'g'), dict[count]);
  }
  return p;
}

function mediaUrls(text) {
  const out = [];
  const seen = new Set();
  const re = /(https?:\\?\/\\?\/[^"'\\\s]+?\.(?:m3u8|mp4|mpd)(?:\?[^"'\\\s]*)?)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const u = m[1].replace(/\\\//g, '/').replace(/\\u002F/gi, '/');
    if (!seen.has(u)) { seen.add(u); out.push(u); }
  }
  return out;
}

async function fromUnpack(url, referer) {
  const html = await get(url, { referer: referer });
  const packed = unpack(html);
  const body = packed || html;
  const direct = mediaUrls(body);
  if (direct.length) return direct;
  const fileMatch = /["']file["']\s*:\s*["']([^"']+)["']/.exec(body);
  return fileMatch ? [fileMatch[1].replace(/\\\//g, '/')] : [];
}

async function voe(url, referer) {
  const html = await get(url, { referer: referer });
  const candidates = html.match(/["']([A-Za-z0-9+/=]{80,})["']/g) || [];
  for (const raw of candidates) {
    const decoded = b64decode(rot13(raw.replace(/["']/g, '')));
    if (/^https?:\/\/.+\.(m3u8|mp4)/.test(decoded)) return [decoded];
  }
  return mediaUrls(html);
}

async function streamtape(url, referer) {
  const html = await get(url, { referer: referer });
  const m = /robotlink'\)\.innerHTML\s*=\s*'([^']+)'\s*\+\s*\('([^']+)'\)/.exec(html);
  if (!m) return mediaUrls(html);
  return ['https:' + m[1] + m[2]];
}

async function mixdrop(url, referer) {
  const html = await get(url, { referer: referer });
  const m = /MDCore\.wurl\s*=\s*["']([^"']+)["']/.exec(html);
  if (!m) return mediaUrls(html);
  const u = m[1].startsWith('//') ? 'https:' + m[1] : m[1];
  return [u];
}

async function dood(url, referer) {
  const html = await get(url, { referer: referer });
  const pass = /\/pass_md5\/([^"']+)/.exec(html);
  const token = /token=([^"'&]+)/.exec(html);
  if (!pass) return mediaUrls(html);
  const base = (await get('https://dood.to/pass_md5/' + pass[1], { referer: url })).trim();
  const tail = Array.from({ length: 10 }, () => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[Math.floor(Math.random() * 62)]).join('');
  return [base + tail + (token ? '?token=' + token[1] : '')];
}

async function generic(url, referer) {
  const html = await get(url, { referer });
  const packed = unpack(html);
  const found = mediaUrls(packed || html);
  if (found.length) return found;
  const iframe = /<iframe[^>]+src=["']([^"']+)["']/i.exec(html);
  if (iframe) {
    const host = (url.match(/^https?:\/\/([^/]+)/) || [])[1];
    if (iframe[1] && !iframe[1].includes(host)) {
      const next = iframe[1].startsWith('//') ? 'https:' + iframe[1] : iframe[1];
      return generic(next, url);
    }
  }
  return [];
}

const HOSTS = [
  { re: /(streamwish|filelions|vidhide|streamhide|lulustream|filemoon|moon|swhoi|vibuxer|abstream|hgcloud|anifast)/i, fn: fromUnpack },
  { re: /(voe|voe\.sx|voe\.network)/i, fn: voe },
  { re: /streamtape/i, fn: streamtape },
  { re: /mixdrop/i, fn: mixdrop },
  { re: /dood|ds2play|doodstream/i, fn: dood }
];

export async function resolveEmbed(url, referer) {
  const hit = HOSTS.find(h => h.re.test(url));
  const fn = hit ? hit.fn : generic;
  try {
    const urls = await fn(url, referer);
    return urls.filter(u => /^https?:\/\//.test(u) && !/\.(jpg|png|webp|css|js)$/i.test(u));
  } catch (e) {
    return [];
  }
}