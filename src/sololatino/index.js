"use strict";
/**
 * SoloLatino (Nuvio) — resolución directa.
 * Flujo: TMDB -> slug / buscar -> ficha -> servidores
 *        data-resolved-url  -> player /f/<imdb> -> _t -> /s.php a:2 -> mp4 | m3u8 | iframe
 *        data-player-token  -> POST /api/player-url (csrf + X-SL-Render) -> mismo camino
 */
const crypto = require("crypto");

const BASE = "https://sololatino.net";
const ALT_BASE = "https://sololatino.co";
const PLAYER = "https://player.pelisserieshoy.com";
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
  Pragma: "no-cache",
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

/* ── utilidades de texto ─────────────────────────────────────────────── */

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

/* ── jar de cookies + reloj del servidor ─────────────────────────────── */

const jar = Object.create(null);
let clockSkew = 0;

function cookieHeader(host) {
  const box = jar[host];
  if (!box) return "";
  return Object.keys(box)
    .map((k) => k + "=" + box[k])
    .join("; ");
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

const sha256hex = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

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
  const method = o.method || "GET";
  const headers = Object.assign(
    { "User-Agent": o.ua || ua() },
    o.frame ? FRAME_HEADERS : DOC_HEADERS,
    o.headers || {}
  );
  if (o.ref) headers.Referer = o.ref;
  if (o.origin) headers.Origin = o.origin;
  const ck = cookieHeader(host);
  if (ck) headers.Cookie = ck;
  if (o.body && !headers["Content-Type"]) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeout || 12000);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: o.body,
      redirect: "follow",
      signal: ctrl.signal,
    });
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
    log("fallo red", url.slice(0, 70), e && e.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDoc(url) {
  let r = await req(url, { ref: BASE + "/" });
  if ((!r || !r.ok) && url.indexOf(BASE) === 0) {
    r = await req(url.replace(BASE, ALT_BASE), { ref: ALT_BASE + "/" });
  }
  return r && r.ok ? r.text : null;
}

/* ── TMDB ────────────────────────────────────────────────────────────── */

async function tmdbInfo(id, type) {
  const kind = type === "tv" || type === "series" ? "tv" : "movie";
  const mk = (lang, extra) =>
    req(`${TMDB}/${kind}/${id}?api_key=${TMDB_KEY}&language=${lang}${extra}`, {
      json: true,
      headers: { Accept: "application/json" },
    });

  const [mx, en, es] = await Promise.all([
    mk("es-MX", "&append_to_response=alternative_titles,external_ids"),
    mk("en-US", "&append_to_response=external_ids"),
    mk("es-ES", ""),
  ]);

  const base = (mx && mx.json) || (en && en.json) || (es && es.json);
  if (!base) return null;

  const titles = [base.title, base.name, base.original_title, base.original_name];
  if (mx && mx.json) titles.push(mx.json.title, mx.json.name);
  if (en && en.json) titles.push(en.json.title, en.json.name);
  if (es && es.json) titles.push(es.json.title, es.json.name);

  const alts = (mx && mx.json && mx.json.alternative_titles) || {};
  (alts.titles || alts.results || []).forEach((t) => t && t.title && titles.push(t.title));

  const year =
    Number(String(base.release_date || base.first_air_date || "").slice(0, 4)) || null;
  const imdb =
    ((mx && mx.json && mx.json.external_ids) || (en && en.json && en.json.external_ids) || {})
      .imdb_id || "";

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
      if (/^los |^las |^el |^la |^the /i.test(q)) out.add(slugify(q.replace(/^(los|las|el|la|the)\s+/i, "")));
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
    out.push({
      url,
      type: /\/serie\//.test(url) ? "serie" : "pelicula",
      title: label,
      year: yr ? Number(yr[1]) : null,
    });
  }
  return out.filter((c) => (type ? c.type === type : true));
}

async function probeSlug(slug, type) {
  const url = `${BASE}/${type}/${slug}`;
  const r = await req(url, { ref: BASE + "/" });
  if (!r || !r.ok) return null;
  if (!/server-btn|data-player-token/.test(r.text)) return null;
  log("slug directo OK", slug);
  return url;
}

async function searchSite(query, type) {
  const tipo = type === "serie" ? "series" : "peliculas";
  const html = await fetchDoc(`${BASE}/buscar?q=${encodeURIComponent(query)}&tipo=${tipo}`);
  if (!html) return [];
  return parseCards(html, type);
}

async function searchSuggest(query) {
  const r = await req(`${BASE}/api/search/suggest?q=${encodeURIComponent(query)}`, {
    json: true,
    headers: { Accept: "application/json", "X-Requested-With": "XMLHttpRequest" },
    ref: BASE + "/",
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

  for (const slug of slugCandidates(info)) {
    if (found.some((f) => f.type === want && scoreOf(f, info.titles[0], info.year) <= 2)) break;
    const hit = await probeSlug(slug, want);
    if (hit && !seen.has(hit)) {
      seen.add(hit);
      found.push({ url: hit, type: want, title: slug.replace(/-/g, " "), year: info.year });
    }
  }

  if (!found.length) {
    for (const title of info.titles.slice(0, 2)) {
      for (const q of queryVariants(title)) {
        for (const c of await searchSite(q, want)) {
          if (seen.has(c.url)) continue;
          seen.add(c.url);
          found.push(c);
        }
        if (found.length >= 6) break;
      }
      if (found.length >= 6) break;
    }
  }

  if (!found.length) {
    for (const c of await searchSuggest(info.titles[0] || "")) {
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      found.push(c);
    }
  }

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
    const attrs = b[1];
    if (!/server-btn/i.test(attrs)) continue;
    const resolved = /data-resolved-url="([^"]+)"/i.exec(attrs);
    const token = /data-player-token="([^"]+)"/i.exec(attrs);
    if (!resolved && !token) continue;
    const label = clean(b[2].replace(/<[^>]+>/g, " ")).replace(/^[^\wÁÉÍÓÚÑáéíóúñ+]+/, "");
    out.push({
      lang: langAt(b.index),
      label: label || "Servidor",
      url: resolved ? clean(resolved[1]) : "",
      token: token ? clean(token[1]) : "",
    });
  }
  return out;
}

const csrfFrom = (html) => {
  const m = /<meta\s+name="csrf-token"\s+content="([^"]+)"/i.exec(html);
  return m ? m[1] : "";
};

/* ── resolución ──────────────────────────────────────────────────────── */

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

    const r = await req(`${BASE}/api/player-url`, {
      method: "POST",
      ref,
      json: true,
      headers,
      body: JSON.stringify({ t: token }),
    });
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

async function parsePlayer(html, playerUrl) {
  if (!html) return null;
  if (!/_t\s*=\s*['"]|data-tok="/.test(html) && /Ver en SoloLatino\.net/.test(html)) {
    log("player no servido", playerUrl.slice(0, 60));
    return null;
  }
  const t = /(?:const\s+)?_t\s*=\s*['"]([^'"]{8,})['"]/.exec(html) || /data-tok="([^"]+)"/.exec(html);
  if (!t) {
    log("player sin _t");
    return null;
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
    const body = Object.keys(Object.assign({}, fields, rt ? { rt } : {}, tk ? { tk } : {}))
      .filter((k) => fields[k] != null || k === "rt" || k === "tk")
      .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(Object.assign({}, fields, { rt, tk })[k]))
      .join("&");
    return req(`${PLAYER}/s.php`, {
      method: "POST",
      ref: playerUrl,
      frame: true,
      json: true,
      origin: PLAYER,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Accept: "application/json, text/plain, */*",
      },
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
  if (!d) return null;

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
        url: `${PLAYER}/p.php?url=${encodeURIComponent(x.u)}&sig=${encodeURIComponent(sig)}${
          x.ctx ? "&ctx=" + encodeURIComponent(x.ctx) : ""
        }`,
        kind: "m3u8",
      });
    }
  }
  log("resueltos", out.length, "de", list.length);
  return out;
}

/* ── calidad ─────────────────────────────────────────────────────────── */

const QSCORE = { "2160p": 4, "1440p": 3, "1080p": 3, "720p": 2, "480p": 1, "360p": 0, Auto: 1 };

function qualityOf(text) {
  const m = /\b(2160|1440|1080|720|480|360)p\b/i.exec(text || "");
  return m ? m[1] + "p" : "Auto";
}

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
    if (info.kind === "tv") {
      fichaUrl = `${hit.url.replace(/\/$/, "")}/temporada-${season || 1}/episodio-${episode || 1}`;
    }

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

    for (const s of servers) add(s.url, s.lang, s.label);

    // Solo los servidores sin URL resuelta necesitan el endpoint de token.
    for (const s of servers) {
      if (over()) break;
      if (!s.token || s.url) continue;
      const u = await resolveToken(s.token, fichaUrl, csrf);
      if (u) add(u, s.lang, s.label);
    }

    if (!pool.length && info.kind === "movie" && info.imdb) add(`${PLAYER}/f/${info.imdb}`, "mx", "Principal");

    const langLabel = (l) => (l === "es" ? "Castellano" : "Latino");
    const out = [];
    const seen = new Set();

    for (const p of pool) {
      if (over()) {
        log("tiempo agotado");
        break;
      }
      const onPlayer = p.url.indexOf(PLAYER) === 0;
      if (onPlayer) {
        const html2 = await req(p.url, { ref: fichaUrl, frame: true });
        const deep = html2 && html2.ok ? await parsePlayer(html2.text, p.url) : null;
        if (deep) {
          for (const s of deep) {
            if (seen.has(s.url)) continue;
            seen.add(s.url);
            out.push({
              name: "SoloLatino",
              title: `${langLabel(p.lang)} · ${s.label}${s.kind === "iframe" ? " (iframe)" : ""}`,
              quality: qualityOf(s.url + " " + s.label),
              url: s.url,
              headers: {
                Referer: s.kind === "iframe" ? fichaUrl : PLAYER + "/",
                Origin: PLAYER,
                "User-Agent": ua(),
              },
            });
          }
          continue;
        }
      }
      if (seen.has(p.url)) continue;
      seen.add(p.url);
      out.push({
        name: "SoloLatino",
        title: `${langLabel(p.lang)} · ${p.label}${onPlayer ? " (abrir player)" : ""}`,
        quality: "Auto",
        url: p.url,
        headers: { Referer: fichaUrl, "User-Agent": ua() },
      });
    }

    if (!out.length) {
      out.push({
        name: "SoloLatino",
        title: "Latino · Abrir en el sitio",
        quality: "Auto",
        url: fichaUrl,
        headers: { Referer: BASE + "/", "User-Agent": ua() },
      });
    }

    log("total", out.length);
    return out.sort((a, b) => (QSCORE[b.quality] ?? 1) - (QSCORE[a.quality] ?? 1)).slice(0, 25);
  } catch (e) {
    log("fallo", e && e.message);
    return [];
  }
}

module.exports = { getStreams, _sha256hex: sha256hex };
