"use strict";
/**
 * SoloLatino — provider Nuvio.
 * Cadena: TMDB -> slug/buscar -> ficha -> servidores -> extractor por host.
 * Extractores: pelisserieshoy (/s.php) y embed69 (iframes + payload F7).
 * Sin dependencias de Node: sha256 y AES-128-CBC en JS puro (esbuild = navegador).
 */

const BASE = "https://sololatino.net";
const ALT_BASE = "https://sololatino.co";
const PLAYER = "https://player.pelisserieshoy.com";
const EMBED = "https://embed69.org";
const TMDB = "https://api.themoviedb.org/3";
const TMDB_KEY = "68e094699525b18a70bab2f86b1fa706";
const SHIELD_SALT = "sololatino_render_shield_2026";
const BUDGET_MS = 25000;

const UAS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
];
let uaIdx = 0;
const ua = () => UAS[uaIdx++ % UAS.length];

const DOC_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
  "Cache-Control": "no-cache",
};
const FRAME_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
  "Sec-Fetch-Dest": "iframe",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "cross-site",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
};

const log = (...a) => {
  try {
    console.log("[sololatino]", ...a);
  } catch (_) {}
};

/* ── texto ───────────────────────────────────────────────────────────── */

const clean = (s) =>
  String(s == null ? "" : s)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const norm = (s) =>
  clean(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const uniq = (a) => [...new Set(a.filter(Boolean))];

const slugify = (s) =>
  clean(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/* ── sha256 puro ─────────────────────────────────────────────────────── */

const SHA_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256hex(input) {
  const bytes = Array.from(new TextEncoder().encode(String(input)));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  bytes.push(0, 0, 0, 0);
  bytes.push((bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      W[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA_K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H).map((x) => x.toString(16).padStart(8, "0")).join("");
}

/* ── AES-128-CBC (descifrado del payload F7) ─────────────────────────── */

const rotl8 = (v, s) => ((v << s) | (v >>> (8 - s))) & 0xff;

const AES_TABLES = (() => {
  const sbox = new Uint8Array(256);
  const inv = new Uint8Array(256);
  let p = 1, q = 1;
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0)) & 0xff;
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff;
    if (q & 0x80) q ^= 0x09;
    sbox[p] = (q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4)) ^ 0x63;
  } while (p !== 1);
  sbox[0] = 0x63;
  for (let i = 0; i < 256; i++) inv[sbox[i]] = i;
  return { sbox, inv };
})();

const gmul = (a, b) => {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
};

function aesExpandKey(key) {
  const w = new Uint8Array(176);
  w.set(key);
  let rcon = 1;
  for (let i = 16; i < 176; i += 4) {
    let t = [w[i - 4], w[i - 3], w[i - 2], w[i - 1]];
    if (i % 16 === 0) {
      t = [AES_TABLES.sbox[t[1]] ^ rcon, AES_TABLES.sbox[t[2]], AES_TABLES.sbox[t[3]], AES_TABLES.sbox[t[0]]];
      rcon = gmul(rcon, 2);
    }
    for (let j = 0; j < 4; j++) w[i + j] = w[i - 16 + j] ^ t[j];
  }
  return w;
}

function aesDecryptBlock(input, w) {
  const s = Uint8Array.from(input);
  const ark = (round) => {
    for (let i = 0; i < 16; i++) s[i] ^= w[round * 16 + i];
  };
  ark(10);
  for (let r = 9; r >= 1; r--) {
    for (let row = 1; row < 4; row++) {
      const line = [s[row], s[row + 4], s[row + 8], s[row + 12]];
      for (let c = 0; c < 4; c++) s[row + 4 * ((c + row) % 4)] = line[c];
    }
    for (let i = 0; i < 16; i++) s[i] = AES_TABLES.inv[s[i]];
    ark(r);
    for (let c = 0; c < 4; c++) {
      const i = c * 4;
      const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
      s[i] = gmul(a0, 14) ^ gmul(a1, 11) ^ gmul(a2, 13) ^ gmul(a3, 9);
      s[i + 1] = gmul(a0, 9) ^ gmul(a1, 14) ^ gmul(a2, 11) ^ gmul(a3, 13);
      s[i + 2] = gmul(a0, 13) ^ gmul(a1, 9) ^ gmul(a2, 14) ^ gmul(a3, 11);
      s[i + 3] = gmul(a0, 11) ^ gmul(a1, 13) ^ gmul(a2, 9) ^ gmul(a3, 14);
    }
  }
  for (let row = 1; row < 4; row++) {
    const line = [s[row], s[row + 4], s[row + 8], s[row + 12]];
    for (let c = 0; c < 4; c++) s[row + 4 * ((c + row) % 4)] = line[c];
  }
  for (let i = 0; i < 16; i++) s[i] = AES_TABLES.inv[s[i]];
  ark(0);
  return s;
}

const b64bytes = (s) => {
  const norm64 = String(s).replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm64 + "=".repeat((4 - (norm64.length % 4)) % 4);
  try {
    return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
  } catch (_) {
    return null;
  }
};

function aesCbcDecrypt(ct, key, iv) {
  const w = aesExpandKey(key);
  const out = new Uint8Array(ct.length);
  let prev = iv;
  for (let i = 0; i < ct.length; i += 16) {
    const block = ct.subarray(i, i + 16);
    const dec = aesDecryptBlock(block, w);
    for (let j = 0; j < 16; j++) out[i + j] = dec[j] ^ prev[j];
    prev = block;
  }
  const pad = out[out.length - 1];
  return pad > 0 && pad <= 16 ? out.subarray(0, out.length - pad) : out;
}

/* ── jar + reloj del servidor ────────────────────────────────────────── */

const jar = Object.create(null);
let clockSkew = 0;

function cookieHeader(host) {
  const box = jar[host];
  if (!box) return "";
  return Object.keys(box).map((k) => k + "=" + box[k]).join("; ");
}

function storeCookies(host, res) {
  try {
    const d = res.headers.get("date");
    if (d) {
      const t = Date.parse(d);
      if (t) clockSkew = t - Date.now();
    }
  } catch (_) {}
  let raw = null;
  try {
    raw = res.headers.getSetCookie ? res.headers.getSetCookie() : null;
  } catch (_) {}
  if (!raw) {
    try {
      const one = res.headers.get("set-cookie");
      raw = one ? one.split(/,(?=[^;,]+=)/) : [];
    } catch (_) {
      raw = [];
    }
  }
  for (const line of raw || []) {
    const pair = String(line).split(";")[0];
    const i = pair.indexOf("=");
    if (i <= 0) continue;
    jar[host] = jar[host] || Object.create(null);
    jar[host][pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
}

function shield(token, skew) {
  const minute = Math.floor((Date.now() + clockSkew + (skew || 0)) / 60000);
  return sha256hex(token + ":" + minute + ":" + SHIELD_SALT).slice(0, 16);
}

const fnv1a = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0).toString(16);
};

/* ── HTTP ────────────────────────────────────────────────────────────── */

async function req(url, o) {
  o = o || {};
  const host = (String(url).match(/^https?:\/\/([^/]+)/) || [])[1] || "";
  const headers = Object.assign({ "User-Agent": o.ua || ua() }, o.frame ? FRAME_HEADERS : DOC_HEADERS, o.headers || {});
  if (o.ref) headers.Referer = o.ref;
  if (o.origin) headers.Origin = o.origin;
  const ck = cookieHeader(host);
  if (ck) headers.Cookie = ck;
  if (o.body && !headers["Content-Type"]) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeout || 12000);
  try {
    const res = await fetch(url, { method: o.method || "GET", headers, body: o.body, redirect: "follow", signal: ctrl.signal });
    storeCookies(host, res);
    const text = await res.text();
    if (!res.ok) log("HTTP", res.status, url);
    const out = { status: res.status, ok: res.ok, url: res.url || url, text };
    if (o.json) {
      try {
        out.json = JSON.parse(text);
      } catch (_) {
        out.json = null;
      }
    }
    return out;
  } catch (e) {
    log("red", url.slice(0, 70), e && e.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDoc(url) {
  let r = await req(url, { ref: BASE + "/" });
  if ((!r || !r.ok) && url.indexOf(BASE) === 0) r = await req(url.replace(BASE, ALT_BASE), { ref: ALT_BASE + "/" });
  return r && r.ok ? r.text : null;
}

/* ── TMDB ────────────────────────────────────────────────────────────── */

async function tmdbInfo(id, type) {
  const kind = type === "tv" || type === "series" ? "tv" : "movie";
  const mk = (lang, extra) =>
    req(`${TMDB}/${kind}/${id}?api_key=${TMDB_KEY}&language=${lang}${extra}`, { json: true, headers: { Accept: "application/json" } });

  const [mx, en, es] = await Promise.all([
    mk("es-MX", "&append_to_response=alternative_titles,external_ids"),
    mk("en-US", "&append_to_response=external_ids"),
    mk("es-ES", ""),
  ]);

  const base = (mx && mx.json) || (en && en.json) || (es && es.json);
  if (!base) return null;

  const titles = [base.title, base.name, base.original_title, base.original_name];
  [mx, en, es].forEach((r) => r && r.json && titles.push(r.json.title, r.json.name));
  const alts = (mx && mx.json && mx.json.alternative_titles) || {};
  (alts.titles || alts.results || []).forEach((t) => t && t.title && titles.push(t.title));

  const year = Number(String(base.release_date || base.first_air_date || "").slice(0, 4)) || null;
  const imdb =
    ((mx && mx.json && mx.json.external_ids) || (en && en.json && en.json.external_ids) || {}).imdb_id || "";

  return { titles: uniq(titles).slice(0, 8), year, kind, imdb };
}

/* ── búsqueda ────────────────────────────────────────────────────────── */

function queryVariants(title) {
  const out = new Set();
  const push = (s) => {
    const q = clean(s);
    if (q.length >= 2) out.add(q);
  };
  push(title);
  push(title.split(":")[0]);
  push(title.split(" - ")[0]);
  push(title.replace(/\((?:19|20)\d{2}\)/g, ""));
  push(title.replace(/\b(?:parte|part|vol\.?|temporada)\s*\d+\b/gi, ""));
  return [...out];
}

function slugCandidates(t) {
  const out = new Set();
  for (const title of t.titles) {
    for (const q of queryVariants(title)) {
      const s = slugify(q);
      if (!s) continue;
      out.add(s);
      if (t.year) out.add(s + "-" + t.year);
      if (/^(los|las|el|la|the)\s/i.test(q)) out.add(slugify(q.replace(/^(los|las|el|la|the)\s+/i, "")));
      if (/^avengers\b/i.test(s)) out.add(s.replace(/^avengers/, "vengadores"));
    }
  }
  return [...out].slice(0, 14);
}

function scoreOf(cand, title, year) {
  const a = norm(cand.title);
  const b = norm(title);
  if (!a || !b) return 90;
  let s = 90;
  if (a === b) s = 0;
  else if (a.startsWith(b) || b.startsWith(a)) s = 1;
  else {
    const bt = new Set(a.split(" "));
    const need = b.split(" ").filter((x) => x.length > 2);
    if (need.length) {
      const hit = need.filter((x) => bt.has(x)).length;
      if (hit === need.length) s = 2;
      else if (hit / need.length >= 0.6) s = 4;
      else if (a.includes(b)) s = 6;
    }
  }
  if (year && cand.year) s += Math.abs(cand.year - year) <= 1 ? 0 : 15;
  else if (year) s += 4;
  return s;
}

function parseCards(html, type) {
  const out = [];
  const seen = new Set();
  const re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let url = clean(m[1]).split("#")[0].replace(/[?#].*$/, "");
    if (!/\/(pelicula|serie)\//.test(url) || /\/persona\//.test(url)) continue;
    if (url.startsWith("//")) url = "https:" + url;
    else if (url.startsWith("/")) url = BASE + url;
    if (!/^https?:\/\//.test(url) || seen.has(url)) continue;
    seen.add(url);
    const block = m[2];
    const alt = /alt="([^"]*)"/.exec(block);
    const ttl = /card__title[^>]*>([^<]+)</.exec(block);
    const label = clean(alt && alt[1] ? alt[1] : ttl ? ttl[1] : block.replace(/<[^>]+>/g, " ").slice(0, 90));
    const yr = /card__year">((?:19|20)\d{2})</.exec(block) || /\b((?:19|20)\d{2})\b/.exec(block);
    out.push({ url, type: /\/serie\//.test(url) ? "serie" : "pelicula", title: label, year: yr ? Number(yr[1]) : null });
  }
  return out.filter((c) => (type ? c.type === type : true));
}

async function probeSlug(slug, type) {
  const url = `${BASE}/${type}/${slug}`;
  const r = await req(url, { ref: BASE + "/" });
  if (!r || !r.ok || !/server-btn|data-player-token/.test(r.text)) return null;
  log("slug OK", slug);
  return url;
}

async function searchSite(query, type) {
  const tipo = type === "serie" ? "series" : "peliculas";
  const html = await fetchDoc(`${BASE}/buscar?q=${encodeURIComponent(query)}&tipo=${tipo}`);
  return html ? parseCards(html, type) : [];
}

async function searchSuggest(query) {
  const r = await req(`${BASE}/api/search/suggest?q=${encodeURIComponent(query)}`, {
    json: true,
    ref: BASE + "/",
    headers: { Accept: "application/json", "X-Requested-With": "XMLHttpRequest" },
  });
  const arr = r && r.json;
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((x) => x && x.url && /\/(pelicula|serie)\//.test(x.url))
    .map((x) => ({
      url: x.url.startsWith("http") ? x.url : BASE + x.url,
      type: /\/serie\//.test(x.url) ? "serie" : "pelicula",
      title: clean(x.title),
      year: Number(x.year) || null,
    }));
}

async function findEntry(info, kind) {
  const want = kind === "tv" ? "serie" : "pelicula";
  const found = [];
  const seen = new Set();
  const keep = (c) => {
    if (!c || seen.has(c.url)) return;
    seen.add(c.url);
    found.push(c);
  };

  for (const slug of slugCandidates(info)) {
    if (found.some((f) => f.type === want && scoreOf(f, info.titles[0], info.year) <= 2)) break;
    const hit = await probeSlug(slug, want);
    if (hit) keep({ url: hit, type: want, title: slug.replace(/-/g, " "), year: info.year });
  }

  if (!found.length) {
    for (const title of info.titles.slice(0, 2)) {
      for (const q of queryVariants(title)) {
        (await searchSite(q, want)).forEach(keep);
        if (found.length >= 6) break;
      }
      if (found.length >= 6) break;
    }
  }

  if (!found.length) (await searchSuggest(info.titles[0] || "")).forEach(keep);

  let best = null;
  let bestScore = Infinity;
  for (const c of found) {
    for (const t of info.titles) {
      const s = scoreOf(c, t, info.year) + (c.type === want ? 0 : 30);
      if (s < bestScore) {
        bestScore = s;
        best = c;
      }
    }
  }
  log("candidatos", found.length, "mejor =", best && best.title, bestScore);
  return bestScore <= 12 ? best : null;
}

/* ── ficha ───────────────────────────────────────────────────────────── */

function parseFicha(html) {
  const groups = [];
  const gre = /data-lang-group="([a-zA-Z]{2,5})"/gi;
  let g;
  while ((g = gre.exec(html)) !== null) groups.push({ at: g.index, lang: g[1].toLowerCase() });
  const langAt = (pos) => {
    let l = "";
    for (const x of groups) if (x.at < pos) l = x.lang;
    return l;
  };

  const out = [];
  const bre = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
  let b;
  while ((b = bre.exec(html)) !== null) {
    if (!/server-btn/i.test(b[1])) continue;
    const resolved = /data-resolved-url="([^"]+)"/i.exec(b[1]);
    const token = /data-player-token="([^"]+)"/i.exec(b[1]);
    if (!resolved && !token) continue;
    const label = clean(b[2].replace(/<[^>]+>/g, " ")).replace(/^[^\wÁÉÍÓÚÑáéíóúñ+]+/, "");
    out.push({ lang: langAt(b.index), label: label || "Servidor", url: resolved ? clean(resolved[1]) : "", token: token ? clean(token[1]) : "" });
  }
  return out;
}

const csrfFrom = (html) => {
  const m = /<meta\s+name="csrf-token"\s+content="([^"]+)"/i.exec(html);
  return m ? m[1] : "";
};

/* ── resolución de token ─────────────────────────────────────────────── */

async function resolveToken(token, ref, csrf) {
  await req(`${BASE}/sanctum/csrf-cookie`, { ref });
  let xsrf = jar["sololatino.net"] && jar["sololatino.net"]["XSRF-TOKEN"];

  for (const skew of [0, -60000]) {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
      "X-SL-Render": shield(token, skew),
      Origin: BASE,
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "same-origin",
    };
    if (xsrf) headers["X-XSRF-TOKEN"] = decodeURIComponent(xsrf);
    else if (csrf) headers["X-CSRF-TOKEN"] = csrf;

    const r = await req(`${BASE}/api/player-url`, { method: "POST", ref, json: true, headers, body: JSON.stringify({ t: token }) });
    const d = r && r.json;
    if (d && d.url) {
      log("token resuelto", d.type || "");
      return d.url;
    }
    if (r && r.status === 419) {
      await req(`${BASE}/sanctum/csrf-cookie`, { ref });
      xsrf = jar["sololatino.net"] && jar["sololatino.net"]["XSRF-TOKEN"];
    }
  }
  return null;
}

/* ── extractores ─────────────────────────────────────────────────────── */

const AD_HOSTS = /(popads|profiton|displayvertising|adsco|doubleclick|googlesyndication|google\.com|about:blank|jamesamas|duppabergall|geodesyenisle|ormondhathor|townistchechia|souldearth|richesepirot|dottlergweducs|sekarequipt)/i;
const isVideo = (u) => /\.(m3u8|mp4|mkv)(\?|$)/i.test(u);

function iframesOf(html, ref) {
  const out = [];
  const re = /<iframe\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let u = clean(m[1]);
    if (!u || u.startsWith("about:")) continue;
    if (u.startsWith("//")) u = "https:" + u;
    else if (u.startsWith("/")) {
      try {
        u = new URL(u, ref).href;
      } catch (_) {
        continue;
      }
    }
    if (!/^https?:/.test(u) || AD_HOSTS.test(u)) continue;
    const tag = m[0];
    if (/\bwidth=["']?[01]["']?/i.test(tag) && /\bheight=["']?[01]["']?/i.test(tag)) continue;
    out.push(u);
  }
  return uniq(out);
}

function f7Payload(html) {
  const pick = (k) => {
    const m = new RegExp('"' + k + '"\\s*:\\s*"([^"]+)"').exec(html) || new RegExp("\\b" + k + "\\s*[:=]\\s*'([^']+)'").exec(html);
    return m ? m[1] : "";
  };
  const ct = pick("ct");
  const iv = pick("iv");
  const salt = pick("s") || pick("salt");
  if (!ct || !iv) return null;
  return { ct, iv, salt };
}

function decodeF7(html) {
  const p = f7Payload(html);
  if (!p) return [];
  try {
    const keyHex = sha256hex(p.ct + p.salt).slice(0, 32);
    const key = Uint8Array.from(keyHex.match(/../g), (h) => parseInt(h, 16));
    const iv = b64bytes(p.iv);
    const ct = b64bytes(p.ct);
    if (!iv || !ct || iv.length !== 16) return [];
    const plain = new TextDecoder().decode(aesCbcDecrypt(ct, key, iv));
    const out = [];
    const push = (u) => {
      if (u && /^https?:/.test(u) && !out.includes(u)) out.push(u);
    };
    const j = JSON.parse(plain);
    [j.source, j.file, j.direct_access_url, j.url].forEach(push);
    if (Array.isArray(j.sources)) j.sources.forEach((s) => push(typeof s === "string" ? s : s && s.file));
    (plain.match(/https?:\\?\/\\?\/[^"'\\\s]+/g) || []).forEach((u) => push(u.replace(/\\\//g, "/")));
    return out;
  } catch (_) {
    return [];
  }
}

async function pelisPlayer(url, ref) {
  const embedRef = ref || BASE + "/";
  const r = await req(url, { ref: embedRef, frame: true });
  if (!r || !r.ok) return [];
  const html = r.text;
  const t = /(?:const\s+)?_t\s*=\s*['"]([^'"]{8,})['"]/.exec(html) || /data-tok="([^"]+)"/.exec(html);
  if (!t) {
    log("player sin _t");
    return [];
  }
  const tok = t[1];
  const qc = (/_qc\s*=\s*"([^"]+)"/.exec(html) || [])[1] || "";
  let rt = "";
  const qk = /_qk\s*=\s*\[([^\]]+)\]/.exec(html);
  if (qk) {
    const parts = qk[1].split(",").map((x) => x.trim().replace(/^["']|["']$/g, ""));
    if (parts.length >= 4) rt = parts[1] + parts[3] + parts[0] + parts[2];
  }
  const tk = rt && qc ? fnv1a(rt + "|clk|" + qc) : "";

  const post = (fields) => {
    const all = Object.assign({}, fields, rt ? { rt } : {}, tk ? { tk } : {}, { ao: BASE });
    const body = Object.keys(all).map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(all[k])).join("&");
    return req(`${PLAYER}/s.php`, {
      method: "POST",
      ref: embedRef,
      frame: true,
      json: true,
      origin: PLAYER,
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "XMLHttpRequest", Accept: "application/json, text/plain, */*" },
      body,
    });
  };

  await post({ a: "click", tok, ts: "1" });
  let scan = await post({ a: "1", tok });
  let d = scan && scan.json;
  if (d && (d.error === "no_click" || d.error === "rate_limited")) {
    await post({ a: "click", tok, ts: "1" });
    scan = await post({ a: "1", tok });
    d = scan && scan.json;
  }
  if (!d) return [];
  if (d.error) log("s.php", d.error);

  const list = Array.isArray(d.s) ? d.s : [];
  const out = [];
  for (const item of list) {
    const label = Array.isArray(item) ? item[0] : item && item.label;
    const v = Array.isArray(item) ? item[1] : item && (item.url || item.u);
    if (!v) continue;
    const g = await post({ a: "2", v, tok });
    const x = g && g.json;
    if (!x) continue;
    if (x.type === "mp4" && x.u) out.push({ label: label || "Servidor", url: x.u, kind: "mp4" });
    else if (x.type === "iframe" && x.url) out.push({ label: label || "Servidor", url: x.url, kind: "iframe" });
    else if (x.u) {
      const sig = x.sig || x.signature || "";
      out.push({
        label: label || "Servidor",
        url: `${PLAYER}/p.php?url=${encodeURIComponent(x.u)}&sig=${encodeURIComponent(sig)}${x.ctx ? "&ctx=" + encodeURIComponent(x.ctx) : ""}`,
        kind: "m3u8",
      });
    }
  }
  log("pelis resueltos", out.length, "de", list.length);
  return out;
}

async function embed69(url, ref) {
  const r = await req(url, { ref: ref || EMBED + "/", frame: true });
  if (!r || !r.ok) return [];
  const html = r.text;

  const direct = decodeF7(html);
  if (direct.length) {
    log("F7 ok", direct.length);
    return direct.map((u) => ({ label: "Embed69", url: u, kind: isVideo(u) ? "m3u8" : "iframe" }));
  }

  const frames = iframesOf(html, r.url);
  const out = [];
  for (const f of frames) {
    if (f.indexOf(PLAYER) === 0) {
      const deep = await pelisPlayer(f, url);
      deep.forEach((x) => out.push(x));
      continue;
    }
    out.push({ label: "Embed69", url: f, kind: isVideo(f) ? "m3u8" : "iframe" });
  }
  return out;
}

async function extract(url, ref) {
  try {
    if (url.indexOf(EMBED) === 0) return await embed69(url, ref);
    if (url.indexOf(PLAYER) === 0) {
      const deep = await pelisPlayer(url, ref);
      if (deep.length) return deep;
    }
    if (isVideo(url)) return [{ label: "Directo", url, kind: "m3u8" }];
    const r = await req(url, { ref, frame: true });
    if (!r || !r.ok) return [];
    const f7 = decodeF7(r.text);
    if (f7.length) return f7.map((u) => ({ label: "Servidor", url: u, kind: isVideo(u) ? "m3u8" : "iframe" }));
    return iframesOf(r.text, r.url).map((f) => ({ label: "Servidor", url: f, kind: isVideo(f) ? "m3u8" : "iframe" }));
  } catch (e) {
    log("extractor", e && e.message);
    return [];
  }
}

/* ── calidad ─────────────────────────────────────────────────────────── */

const QSCORE = { "2160p": 4, "1440p": 3, "1080p": 3, "720p": 2, "480p": 1, "360p": 0, Auto: 1 };
const qualityOf = (text) => {
  const m = /\b(2160|1440|1080|720|480|360)p\b/i.exec(text || "");
  return m ? m[1] + "p" : "Auto";
};

/* ── principal ───────────────────────────────────────────────────────── */

async function getStreams(tmdbId, type, season, episode) {
  const started = Date.now();
  const over = () => Date.now() - started > BUDGET_MS;

  try {
    const info = await tmdbInfo(tmdbId, type);
    if (!info || !info.titles.length) {
      log("sin TMDB");
      return [];
    }

    const hit = await findEntry(info, info.kind);
    if (!hit) {
      log("sin coincidencia");
      return [];
    }

    let fichaUrl = hit.url;
    if (info.kind === "tv") fichaUrl = `${hit.url.replace(/\/$/, "")}/temporada-${season || 1}/episodio-${episode || 1}`;

    const html = await fetchDoc(fichaUrl);
    if (!html) {
      log("ficha vacía", fichaUrl);
      return [];
    }

    const csrf = csrfFrom(html);
    const servers = parseFicha(html);
    log("ficha servidores", servers.length, "langs", uniq(servers.map((s) => s.lang)).join("/"));

    const order = { mx: 0, lat: 0, es: 1, "": 2 };
    servers.sort((a, b) => (order[a.lang] ?? 3) - (order[b.lang] ?? 3));

    const pool = [];
    const add = (url, lang, label) => {
      if (!url || pool.some((p) => p.url === url)) return;
      pool.push({ url, lang, label });
    };
    servers.forEach((s) => add(s.url, s.lang, s.label));

    for (const s of servers) {
      if (over()) break;
      if (!s.token || s.url) continue;
      const u = await resolveToken(s.token, fichaUrl, csrf);
      if (u) add(u, s.lang, s.label);
    }

    // Ruta corta: el reproductor de embed69 por IMDb, sin pasar por el API.
    if (info.kind === "movie" && info.imdb) add(`${EMBED}/f/${info.imdb}`, "mx", "Embed69");

    const langLabel = (l) => (l === "es" ? "Castellano" : "Latino");
    const out = [];
    const seen = new Set();

    for (const p of pool) {
      if (over()) {
        log("tiempo agotado");
        break;
      }
      const found = await extract(p.url, fichaUrl);
      if (found.length) {
        for (const s of found) {
          if (seen.has(s.url)) continue;
          seen.add(s.url);
          out.push({
            name: "SoloLatino",
            title: `${langLabel(p.lang)} · ${s.label}${s.kind === "iframe" ? " (iframe)" : ""}`,
            quality: qualityOf(s.url + " " + s.label),
            url: s.url,
            headers: { Referer: p.url, Origin: p.url.startsWith(PLAYER) ? PLAYER : EMBED, "User-Agent": ua() },
          });
        }
        continue;
      }
      if (seen.has(p.url)) continue;
      seen.add(p.url);
      out.push({
        name: "SoloLatino",
        title: `${langLabel(p.lang)} · ${p.label} (iframe)`,
        quality: "Auto",
        url: p.url,
        headers: { Referer: fichaUrl, "User-Agent": ua() },
      });
    }

    if (!out.length) {
      out.push({ name: "SoloLatino", title: "Latino · Abrir en el sitio", quality: "Auto", url: fichaUrl, headers: { Referer: BASE + "/", "User-Agent": ua() } });
    }

    log("total", out.length);
    return out.sort((a, b) => (QSCORE[b.quality] ?? 1) - (QSCORE[a.quality] ?? 1)).slice(0, 25);
  } catch (e) {
    log("fallo", e && e.message);
    return [];
  }
}

module.exports = { getStreams, _sha256hex: sha256hex };
