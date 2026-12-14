#!/usr/bin/env node
// Verify every channel's live stream (master m3u8 -> variant -> segment), then generate the
// static Stremio-protocol addon into docs/ (served by GitHub Pages).
//
//   node scripts/build.js              verify + build (channels that fail are left out)
//   node scripts/build.js --no-verify  rebuild from the last verification report
//   node scripts/build.js --keep-last  if a channel fails now but worked in the last report, keep it
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { checkStream } = require("./hls");

const ROOT = path.resolve(__dirname, "..");
const DOCS = path.join(ROOT, "docs");
const REPORT = path.join(ROOT, "status.json");
const BASE_URL = process.env.ADDON_BASE_URL || "https://mhmalek.github.io/nuvio-persian-live";
const TYPE = "channel";
const ID_PREFIX = "fa-live:";
const VERSION = "1.0.1";

const args = new Set(process.argv.slice(2));

function readJSON(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; }
}
function writeJSON(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj));
}

async function verifyAll(channels) {
  const results = {};
  const queue = channels.slice();
  async function worker() {
    while (queue.length) {
      const ch = queue.shift();
      let r = await checkStream(ch.url);
      if (!r.ok) {
        await new Promise((res) => setTimeout(res, 1500));
        const r2 = await checkStream(ch.url);
        if (r2.ok) r = r2;
      }
      results[ch.slug] = { ...r, checkedAt: new Date().toISOString() };
      console.log((r.ok ? "OK   " : "FAIL ") + ch.slug.padEnd(20) + " " + r.reason + (r.resolution ? " " + r.resolution : ""));
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  return results;
}

// ---------- search keys ----------
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
function norm(s) {
  return String(s)
    .normalize("NFC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/ة/g, "ه").replace(/أ|إ|آ/g, "ا")
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/\u200c/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function variants(s) {
  const out = new Set();
  const base = String(s).normalize("NFC").toLowerCase().trim();
  const zwnjForms = new Set([base, base.replace(/\u200c/g, ""), base.replace(/\u200c/g, " ")]);
  for (const z of zwnjForms) {
    out.add(z);
    out.add(norm(z));
    out.add(z.replace(/ی/g, "ي").replace(/ک/g, "ك"));
    out.add(norm(z).replace(/ی/g, "ي").replace(/ک/g, "ك"));
  }
  return [...out].map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function substrings(s, minLen = 2) {
  const out = new Set();
  for (let i = 0; i < s.length; i++) {
    for (let j = i + minLen; j <= s.length; j++) {
      const sub = s.slice(i, j).trim();
      if (sub.length >= minLen) out.add(sub);
    }
  }
  return out;
}

function latinCaseVariants(s) {
  if (!/[a-z]/.test(s)) return [s];
  const cap = s.charAt(0).toUpperCase() + s.slice(1);
  const title = s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  return [...new Set([s, s.toUpperCase(), cap, title])];
}

const UNSAFE = /[\/\\\u0000-\u001f?#%]/;

function buildSearchIndex(channels, categories) {
  const index = new Map();
  const add = (key, slug) => {
    key = key.trim();
    if (key.length < 2 || UNSAFE.test(key) || Buffer.byteLength(key) > 200) return;
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(slug);
  };
  const addAllForms = (text, slug) => {
    for (const v of variants(text)) {
      for (const p of substrings(v)) for (const c of latinCaseVariants(p)) add(c, slug);
      const nospace = v.replace(/ /g, "");
      if (nospace !== v) for (const p of substrings(nospace)) for (const c of latinCaseVariants(p)) add(c, slug);
    }
  };
  for (const ch of channels) {
    for (const n of [ch.name, ch.latin, ...(ch.aliases || [])]) addAllForms(n, ch.slug);
  }
  for (const cat of categories) {
    const members = channels.filter((c) => c.category === cat.id);
    for (const kw of [cat.name, ...(cat.keywords || [])]) {
      for (const v of variants(kw)) for (const c of latinCaseVariants(v)) for (const m of members) add(c, m.slug);
    }
  }
  for (const kw of ["پخش زنده", "زنده", "تلویزیون", "شبکه", "شبکه ها", "شبکه‌ها", "فارسی", "live", "tv", "persian", "farsi", "channel", "channels"]) {
    for (const v of variants(kw)) for (const c of latinCaseVariants(v)) for (const ch of channels) add(c, ch.slug);
  }
  return index;
}

// ---------- addon generation ----------
function metaPreview(ch, cats) {
  const img = BASE_URL + "/img/" + ch.slug + ".jpg";
  return {
    id: ID_PREFIX + ch.slug,
    type: TYPE,
    name: ch.name,
    poster: img,
    posterShape: "poster",
    logo: img,
    description: ch.description,
    genres: [cats[ch.category]],
    releaseInfo: "پخش زنده",
  };
}

function build(channels, categories, status) {
  fs.rmSync(DOCS, { recursive: true, force: true });
  fs.mkdirSync(DOCS, { recursive: true });
  fs.writeFileSync(path.join(DOCS, ".nojekyll"), "");
  execFileSync("python3", [path.join(ROOT, "scripts", "make_posters.py")], { stdio: "inherit" });

  const cats = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  const usedCats = categories.filter((c) => channels.some((ch) => ch.category === c.id));

  const manifest = {
    id: "com.mhmalek.persianlive",
    version: VERSION,
    name: "تلویزیون زنده فارسی",
    description: "شبکه‌های زنده فارسی‌زبان با پخش رسمی و رایگان، دسته‌بندی‌شده: " + usedCats.map((c) => c.name).join("، ") + ". جست‌وجو با نام فارسی یا انگلیسی شبکه.",
    logo: BASE_URL + "/img/logo.png",
    resources: [
      { name: "catalog", types: [TYPE] },
      { name: "meta", types: [TYPE], idPrefixes: [ID_PREFIX] },
      { name: "stream", types: [TYPE], idPrefixes: [ID_PREFIX] },
    ],
    types: [TYPE],
    idPrefixes: [ID_PREFIX],
    catalogs: [
      {
        type: TYPE,
        id: "fa-live-all",
        name: "همه شبکه‌های فارسی",
        showInHome: true,
        extra: [
          { name: "genre", options: usedCats.map((c) => c.name), isRequired: false },
          { name: "search", isRequired: false },
        ],
      },
      ...usedCats.map((c) => ({
        type: TYPE,
        id: "fa-live-" + c.id,
        name: c.name,
        showInHome: true,
        // No "search" extra: only the "all" catalog is searched, so apps never request
        // /catalog/channel/fa-live-<category>/search=... (which would 404 for non-matching queries).
      })),
    ],
    behaviorHints: { configurable: false, configurationRequired: false },
  };
  writeJSON(path.join(DOCS, "manifest.json"), manifest);

  const catDir = path.join(DOCS, "catalog", TYPE);
  writeJSON(path.join(catDir, "fa-live-all.json"), { metas: channels.map((ch) => metaPreview(ch, cats)) });
  for (const c of usedCats) {
    const members = channels.filter((ch) => ch.category === c.id);
    writeJSON(path.join(catDir, "fa-live-" + c.id + ".json"), { metas: members.map((ch) => metaPreview(ch, cats)) });
    for (const g of variants(c.name)) {
      writeJSON(path.join(catDir, "fa-live-all", "genre=" + g + ".json"), { metas: members.map((ch) => metaPreview(ch, cats)) });
    }
  }

  for (const ch of channels) {
    const id = ID_PREFIX + ch.slug;
    const st = status[ch.slug] || {};
    const preview = metaPreview(ch, cats);
    writeJSON(path.join(DOCS, "meta", TYPE, id + ".json"), {
      meta: {
        ...preview,
        runtime: "پخش زنده",
        description: ch.description + (st.resolution ? " (حداکثر کیفیت: " + st.resolution + ")" : ""),
      },
    });
    const streams = [{
      name: "پخش زنده",
      title: ch.name + "\n" + ch.latin + (st.resolution ? " · تا " + st.resolution : ""),
      url: ch.url,
      // Telewebion serves its media playlists/segments with Access-Control-Allow-Origin limited to
      // telewebion.ir and rejects HEAD, so browser players (Stremio Web) cannot play them.
      // Native players (Nuvio on Android TV: ExoPlayer/libmpv) ignore CORS and play them fine.
      behaviorHints: ch.url.includes("telewebion.ir") ? { notWebReady: true } : { notWebReady: false },
    }];
    for (const alt of ch.alternates || []) {
      if (alt.ok) streams.push({ name: "پخش زنده (پشتیبان)", title: ch.name + "\n" + (alt.label || alt.url), url: alt.url });
    }
    writeJSON(path.join(DOCS, "stream", TYPE, id + ".json"), { streams });
  }

  const index = buildSearchIndex(channels, categories);
  const order = new Map(channels.map((c, i) => [c.slug, i]));
  const bySlug = Object.fromEntries(channels.map((c) => [c.slug, c]));
  let files = 0;
  // Search files for the searchable "all" catalog, plus defensive copies (including empty
  // {"metas":[]}) under every category catalog for clients with an older cached manifest.
  const catalogIds = ["fa-live-all", ...usedCats.map((c) => "fa-live-" + c.id)];
  for (const catalogId of catalogIds) {
    const cat = usedCats.find((c) => "fa-live-" + c.id === catalogId);
    for (const [key, slugs] of index) {
      let list = [...slugs].map((s) => bySlug[s]).filter(Boolean);
      if (cat) list = list.filter((ch) => ch.category === cat.id);
      // keep empty results: a non-matching query must return {"metas":[]}, not 404
      list.sort((a, b) => order.get(a.slug) - order.get(b.slug));
      writeJSON(path.join(catDir, catalogId, "search=" + key + ".json"), { metas: list.map((ch) => metaPreview(ch, cats)) });
      files++;
    }
    const full = cat ? channels.filter((ch) => ch.category === cat.id) : channels;
    writeJSON(path.join(catDir, catalogId, "search=.json"), { metas: full.map((ch) => metaPreview(ch, cats)) });
  }

  const rows = usedCats.map((c) => "<h3>" + c.name + "</h3><ul>" + channels.filter((ch) => ch.category === c.id).map((ch) => "<li>" + ch.name + " <small>(" + ch.latin + ")</small></li>").join("") + "</ul>").join("\n");
  fs.writeFileSync(path.join(DOCS, "index.html"), '<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تلویزیون زنده فارسی برای Nuvio</title>\n<style>body{font-family:sans-serif;max-width:720px;margin:2em auto;padding:0 1em;line-height:1.8}code{direction:ltr;display:inline-block;background:#eee;padding:2px 6px;border-radius:4px}</style>\n<h1>تلویزیون زنده فارسی برای Nuvio</h1>\n<p>برای نصب در Nuvio به <b>Settings → Addons</b> بروید، <b>Add Addon</b> را بزنید و این آدرس را وارد کنید:</p>\n<p><code>' + BASE_URL + '/manifest.json</code></p>\n' + rows + "\n</html>\n");
  return { files, keys: index.size };
}

(async () => {
  const data = readJSON(path.join(ROOT, "channels.json"));
  const prev = readJSON(REPORT, { results: {} });
  let status;
  if (args.has("--no-verify")) {
    status = prev.results || {};
  } else {
    status = await verifyAll(data.channels);
    for (const ch of data.channels) {
      for (const alt of ch.alternates || []) {
        const r = await checkStream(alt.url);
        alt.ok = r.ok;
      }
    }
  }
  const included = [];
  const excluded = [];
  for (const ch of data.channels) {
    const st = status[ch.slug] || { ok: false, reason: "not checked" };
    if (st.ok) included.push(ch);
    else if (args.has("--keep-last") && prev.results && prev.results[ch.slug] && prev.results[ch.slug].ok) included.push(ch);
    else excluded.push({ slug: ch.slug, reason: st.reason });
  }
  if (!included.length) {
    console.error("No working channels; refusing to build an empty addon.");
    process.exit(2);
  }
  const info = build(included, data.categories, status);
  fs.writeFileSync(REPORT, JSON.stringify({ builtAt: new Date().toISOString(), baseUrl: BASE_URL, included: included.map((c) => c.slug), excluded, results: status }, null, 2) + "\n");
  console.log("Built " + included.length + " channels (" + excluded.length + " excluded) -> docs/ ; search files: " + info.files);
  if (excluded.length) console.log("Excluded:", JSON.stringify(excluded));
})();
