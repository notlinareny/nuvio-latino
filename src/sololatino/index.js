"use strict";
/**
- SoloLatino — provider Nuvio.
 *
- TMDB -> IMDb (con respaldo en Wikidata) -> embed69 /f/<imdb> -> dataLink descifrado -> Vidhide/Streamwish/VOE.
- La clave AES se deriva de LINK_CHALLENGE + LINK_SALT que vienen en la página.
- Sin dependencias: sha256, AES-256-CBC y rot13 en JS puro.
 */

const BASE = "https://sololatino.net";
const EMBED = "https://embed69.org";
const TMDB = "https://api.themoviedb.org/3";
const TMDB_KEY = "68e094699525b18a70bab2f86b1fa706";
const BUDGET_MS = 25000;
const MAX_STREAMS = 25;

const UAS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
];
let uaIdx = 0;
const ua = () => UAS[uaIdx++ % UAS.length];

const DOC_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Upgrade-Insecure-Requests": "1",
};
const FRAME_HEADERS = Object.assign({}, DOC_HEADERS, {
  "Sec-Fetch-Dest": "iframe",
  "Sec-Fetch-Site": "cross-site",
});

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

/* ── sha256 ──────────────────────────────────────────────────────────── */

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

function sha256bytes(input) {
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
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (H[i] >>> 24) & 255;
    out[i * 4 + 1] = (H[i] >>> 16) & 255;
    out[i * 4 + 2] = (H[i] >>> 8) & 255;
    out[i * 4 + 3] = H[i] & 255;
  }
  return out;
}

/* ── AES-128/256-CBC (descifrado) ────────────────────────────────────── */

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
  const nk = key.length / 4;
  const nr = nk + 6;
  const w = new Uint8Array(16 * (nr + 1));
  w.set(key);
  let rcon = 1;
  for (let i = key.length; i < w.length; i += 4) {
    let t = [w[i - 4], w[i - 3], w[i - 2], w[i - 1]];
    if (i % key.length === 0) {
      t = [AES_TABLES.sbox[t[1]] ^ rcon, AES_TABLES.sbox[t[2]], AES_TABLES.sbox[t[3]], AES_TABLES.sbox[t[0]]];
      rcon = gmul(rcon, 2);
    } else if (nk > 6 && i % key.length === 16) {
      t = t.map((x) => AES_TABLES.sbox[x]);
    }
    for (let j = 0; j < 4; j++) w[i + j] = w[i - key.length + j] ^ t[j];
  }
  return { w, nr };
}

function aesDecryptBlock(input, k) {
  const { w, nr } = k;
  const s = Uint8Array.from(input);
  const ark = (round) => {
    for (let i = 0; i < 16; i++) s[i] ^= w[round * 16 + i];
  };
  const invShift = () => {
    for (let row = 1; row < 4; row++) {
      const line = [s[row], s[row + 4], s[row + 8], s[row + 12]];
      for (let c = 0; c < 4; c++) s[row + 4 * ((c + row) % 4)] = line[c];
    }
  };
  ark(nr);
  for (let r = nr - 1; r >= 1; r--) {
    invShift();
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
  invShift();
  for (let i = 0; i < 16; i++) s[i] = AES_TABLES.inv[s[i]];
  ark(0);
  return s;
}

const b64bytes = (s) => {
  const n = String(s).replace(/-/g, "+").replace(/_/g, "/");
  const pad = n + "=".repeat((4 - (n.length % 4)) % 4);
  try {
    return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
  } catch (_) {
    return null;
  }
};

function aesCbcDecrypt(ct, key, iv) {
  const k = aesExpandKey(key);
  const out = new Uint8Array(ct.length);
  let prev = iv;
  for (let i = 0; i < ct.length; i += 16) {
    const block = ct.subarray(i, i + 16);
    const dec = aesDecryptBlock(block, k);
    for (let j = 0; j < 16; j++) out[i + j] = dec[j] ^ prev[j];
    prev = block;
  }
  const pad = out[out.length - 1];
  return pad > 0 && pad <= 16 ? out.subarray(0, out.length - pad) : out;
}

const rot13 = (s) =>
  String(s).replace(/[a-zA-Z]/g, (c) => {
    const b = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - b + 13) % 26) + b);
  });

/* ── HTTP ────────────────────────────────────────────────────────────── */

async function req(url, o) {
  o = o || {};
  const headers = Object.assign({ "User-Agent": o.ua || ua() }, o.frame ? FRAME_HEADERS : DOC_HEADERS, o.headers || {});
  if (o.ref) headers.Referer = o.ref;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeout || 12000);
  try {
    const res = await fetch(url, { headers, redirect: "follow", signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) log("HTTP", res.status, url.slice(0, 70));
    return { status: res.status, ok: res.ok, url: res.url || url, text };
  } catch (e) {
    log("red", url.slice(0, 70), e && e.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ── TMDB / IMDb ─────────────────────────────────────────────────────── */

async function tmdbInfo(id, type) {
  const kind = type === "tv" || type === "series" ? "tv" : "movie";
  const mk = (lang, extra) =>
    req(`${TMDB}/${kind}/${id}?api_key=${TMDB_KEY}&language=${lang}${extra}`, { headers: { Accept: "application/json" } });

  const [mx, en, es] = await Promise.all([
    mk("es-MX", "&append_to_response=alternative_titles,external_ids"),
    mk("en-US", "&append_to_response=external_ids"),
    mk("es-ES", ""),
  ]);
  const parse = (r) => {
    try {
      return r && r.ok ? JSON.parse(r.text) : null;
    } catch (_) {
      return null;
    }
  };
  const a = parse(mx), b = parse(en), c = parse(es);
  const base = a || b || c;
  if (!base) return null;

  const titles = uniq([
    a && a.title, a && a.name,
    ...(((a && a.alternative_titles) || {}).titles || []).map((t) => t && t.title),
    b && b.title, b && b.name, base.original_title, base.original_name,
    c && c.title, c && c.name,
  ]).slice(0, 12);

  const year = Number(String(base.release_date || base.first_air_date || "").slice(0, 4)) || null;
  let imdb = ((a && a.external_ids) || (b && b.external_ids) || {}).imdb_id || "";
  if (!imdb) imdb = await imdbFromWikidata(id, kind);

  return { titles, year, kind, imdb };
}

const WIKI_UA = "nuvio-latino/1.4 (https://github.com/notlinareny/nuvio-latino)";

async function imdbFromWikidata(tmdbId, kind) {
  const prop = kind === "movie" ? "P4947" : "P4983";
  const q =
    "SELECT ?imdb WHERE { ?item wdt:" + prop + ' "' + String(tmdbId).replace(/\D/g, "") + '"; wdt:P345 ?imdb } LIMIT 1';
  const r = await req("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q), {
    headers: { Accept: "application/json", "User-Agent": WIKI_UA },
  });
  try {
    const row = JSON.parse(r.text).results.bindings[0];
    return row ? row.imdb.value : "";
  } catch (_) {
    return "";
  }
}

/* ── dataLink ────────────────────────────────────────────────────────── */

const between = (s, a, b) => {
  const i = s.indexOf(a);
  if (i < 0) return "";
  const j = s.indexOf(b, i + a.length);
  return j < 0 ? "" : s.slice(i + a.length, j);
};

function linkEmbeds(html) {
  const challenge = between(html, "LINK_CHALLENGE = '", "'") || between(html, 'LINK_CHALLENGE = "', '"');
  const salt = between(html, "LINK_SALT = '", "'") || between(html, "LINK_SALT = \"", '"');
  const raw = between(html, "dataLink = ", "];");
  if (!challenge || !salt || !raw) return [];

  let blocks;
  try {
    blocks = JSON.parse(raw + "]");
  } catch (_) {
    return [];
  }
  const key = sha256bytes(challenge + salt);
  const out = [];
  for (const block of blocks || []) {
    for (const e of block.sortedEmbeds || []) {
      if (e.type && e.type !== "video") continue;
      const blob = b64bytes(e.link || "");
      if (!blob || blob.length < 32) continue;
      try {
        const url = new TextDecoder().decode(aesCbcDecrypt(blob.subarray(16), key, blob.subarray(0, 16)));
        const clean_ = url.replace(/`/g, "").trim();
        if (/^https?:\/\//.test(clean_)) out.push({ lang: block.video_language || "LAT", server: e.servername || "Servidor", url: clean_ });
      } catch (_) {}
    }
  }
  return out;
}

/* ── unpack / media ──────────────────────────────────────────────────── */

function unpack(src) {
  const m = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/.exec(src);
  if (!m) return null;
  let p = m[1].replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  const base = parseInt(m[2], 10);
  let count = parseInt(m[3], 10);
  const dict = m[4].split("|");
  while (count--) {
    if (dict[count]) p = p.replace(new RegExp("\\b" + count.toString(base) + "\\b", "g"), dict[count]);
  }
  return p;
}

const mediaUrls = (text) => {
  const out = [];
  const re = /(https?:\\?\/\\?\/[^"'\\\s]+?\.(?:m3u8|mp4)(?:\?[^"'\\\s]*)?)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const u = m[1].replace(/\\\//g, "/");
    if (!out.includes(u)) out.push(u);
  }
  return out;
};

const isVideo = (u) => /\.(m3u8|mp4|mkv)(\?|$)/i.test(u);
const vibuxerUrl = (url) => {
  const code = (url.match(/\/(?:e|v|embed)\/([A-Za-z0-9]+)/) || [])[1];
  return code ? "https://vibuxer.com/e/" + code : "";
};

async function fromPacked(url, ref) {
  const r = await req(url, { ref, frame: true });
  if (!r || !r.ok) return [];
  const body = unpack(r.text) || r.text;
  const direct = mediaUrls(body);
  if (direct.length) return direct;
  const file = /["']file["']\s*:\s*["']([^"']+)["']/.exec(body);
  return file ? [file[1].replace(/\\\//g, "/")] : [];
}

async function voe(url, ref) {
  const r = await req(url, { ref, frame: true });
  if (!r || !r.ok) return [];
  const direct = mediaUrls(r.text);
  if (direct.length) return direct;
  for (const raw of r.text.match(/["']([A-Za-z0-9+/=]{80,})["']/g) || []) {
    try {
      const dec = rot13(atob(raw.slice(1, -1)));
      const u = /(https?:\/\/[^"'\\\s]+\.(?:m3u8|mp4)[^"'\\\s]*)/.exec(dec);
      if (u) return [u[1]];
    } catch (_) {}
  }
  return [];
}

async function generic(url, ref) {
  const r = await req(url, { ref, frame: true });
  if (!r || !r.ok) return [];
  const found = mediaUrls(unpack(r.text) || r.text);
  return found;
}

async function resolveHost(url, ref) {
  const fn = /voe|loritrainingstate/i.test(url) ? voe : /streamwish|hlswish|strwish|filelions|vidhide|filemoon|vibuxer|hgcloud/i.test(url) ? fromPacked : generic;
  const tries = uniq([url, /streamwish|hlswish|strwish|filelions/i.test(url) ? vibuxerUrl(url) : ""]);
  for (const t of tries) {
    try {
      const urls = (await fn(t, ref)).filter((u) => /^https?:\/\//.test(u) && !/\.(jpg|png|webp|css|js)$/i.test(u));
      if (urls.length) return urls;
    } catch (_) {}
  }
  return [];
}

/* ── calidad ─────────────────────────────────────────────────────────── */

const QSCORE = { "2160p": 5, "1440p": 4, "1080p": 4, "720p": 3, "480p": 2, "360p": 1, Auto: 2 };
const qualityOf = (text) => {
  const m = /\b(2160|1440|1080|720|480|360)p\b/i.exec(text || "");
  return m ? m[1] + "p" : "Auto";
};
const LANG_LABEL = { LAT: "Latino", ESP: "Castellano", SUB: "Subtitulado" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const heightQuality = (h) =>
  h >= 2160 ? "2160p" : h >= 1440 ? "1440p" : h >= 1080 ? "1080p" : h >= 720 ? "720p" : h >= 480 ? "480p" : h >= 360 ? "360p" : "Auto";

/* Lee el master y devuelve las variantes reales; descarta hls4 (segmentos con cabecera PNG). */
async function variantsOf(url, ref) {
  if (/\/hls4\//.test(url)) return [];
  const r = await req(url, { ref, frame: true });
  if (!r || !r.ok) return [];
  const out = [];
  const re = /#EXT-X-STREAM-INF:([^\n]*)\n([^\n#]+)/g;
  let m;
  while ((m = re.exec(r.text)) !== null) {
    const h = (/RESOLUTION=\d+x(\d+)/.exec(m[1]) || [])[1];
    try {
      out.push({ url: new URL(m[2].trim(), url).href, height: Number(h) || 0 });
    } catch (_) {}
  }
  return out.length ? out : [{ url, height: 0 }];
}

/* ── embed69 ─────────────────────────────────────────────────────────── */

async function resolveGroup(group, ref) {
  const out = [];
  for (const e of group) {
    let urls = await resolveHost(e.url, ref);
    if (!urls.length) {
      await sleep(600);
      urls = await resolveHost(e.url, ref);
    }
    if (!urls.length) {
      log("sin resolver", e.lang, e.server);
      continue;
    }
    for (const u of urls) out.push({ lang: e.lang, server: e.server, url: u });
    if (out.length >= 4) break;
  }
  return out;
}

async function viaEmbed(info, season, episode) {
  if (!info.imdb) return [];
  const id = info.kind === "tv" ? `${info.imdb}-${season || 1}x${String(episode || 1).padStart(2, "0")}` : info.imdb;

  for (const path of [`${EMBED}/f/${id}`, `${EMBED}/video/${id}`]) {
    const r = await req(path, { ref: BASE + "/", frame: true, timeout: 20000 });
    if (!r || !r.ok) continue;
    const embeds = linkEmbeds(r.text);
    if (!embeds.length) {
      log("embed69 sin dataLink", path);
      continue;
    }
    log("embeds", embeds.length);
    await sleep(300);

    for (const lang of ["LAT", "ESP", "SUB"]) {
      const group = embeds.filter((e) => e.lang === lang);
      if (!group.length) continue;

      const flat = await resolveGroup(group, r.url);
      if (!flat.length) continue;

      const out = [];
      for (const s of flat) {
        for (const v of await variantsOf(s.url, r.url)) {
          out.push({
            name: "SoloLatino",
            title: `${LANG_LABEL[s.lang] || "Latino"} · ${s.server}`,
            quality: heightQuality(v.height),
            url: v.url,
            headers: { Referer: r.url, "User-Agent": ua() },
          });
          if (out.length >= 10) break;
        }
        if (out.length >= 10) break;
      }
      if (out.length) return out;
    }
  }
  return [];
}

/* ── ficha (respaldo "abrir en el sitio") ────────────────────────────── */

const EN_ES = [["avengers", "vengadores"], ["war", "guerra"], ["guardians", "guardianes"], ["iron", "hierro"]];

function slugCandidates(info) {
  const out = new Set();
  for (const title of info.titles) {
    const s = slugify(title);
    if (!s) continue;
    out.add(s);
    if (info.year) out.add(s + "-" + info.year);
    for (const [en, es] of EN_ES) {
      if (new RegExp("^" + en + "\\b").test(s)) out.add(s.replace(new RegExp("^" + en), es));
      if (new RegExp("^" + es + "\\b").test(s)) out.add(s.replace(new RegExp("^" + es), en));
    }
  }
  return [...out].slice(0, 16);
}

async function findFicha(info) {
  const tipo = info.kind === "tv" ? "serie" : "pelicula";
  for (const slug of slugCandidates(info)) {
    const url = `${BASE}/${tipo}/${slug}`;
    const r = await req(url, { ref: BASE + "/" });
    if (r && r.ok && /server-btn|data-player-token/.test(r.text)) {
      log("ficha OK", slug);
      return info.kind === "tv" ? `${url}/temporada-1/episodio-1` : url;
    }
  }
  return null;
}

/* ── principal ───────────────────────────────────────────────────────── */

async function getStreams(tmdbId, type, season, episode) {
  const started = Date.now();
  try {
    const info = await tmdbInfo(tmdbId, type);
    if (!info || !info.titles.length) {
      log("sin TMDB");
      return [];
    }

    const out = await viaEmbed(info, season, episode);

    if (!out.length && Date.now() - started < BUDGET_MS) {
      const ficha = await findFicha(info);
      if (ficha) {
        out.push({
          name: "SoloLatino",
          title: "Abrir en el sitio",
          quality: "Auto",
          url: ficha,
          headers: { Referer: BASE + "/", "User-Agent": ua() },
        });
      }
    }

    log("total", out.length);
    return out.sort((a, b) => (QSCORE[b.quality] ?? 2) - (QSCORE[a.quality] ?? 2)).slice(0, MAX_STREAMS);
  } catch (e) {
    log("fallo", e && e.message);
    return [];
  }
}

module.exports = { getStreams, _sha256hex: (s) => Array.from(sha256bytes(s)).map((x) => x.toString(16).padStart(2, "0")).join("") };
