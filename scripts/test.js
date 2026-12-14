#!/usr/bin/env node
// End-to-end test of the deployed addon, simulating the requests Nuvio TV makes.
//   node scripts/test.js [baseUrl]
// Nuvio builds URLs as (see NuvioTV CatalogRepositoryImpl / MetaRepositoryImpl / StreamRepositoryImpl):
//   catalog: {base}/catalog/{type}/{catalogId}.json  and  {base}/catalog/{type}/{catalogId}/{k}={v}&...json
//            with URLEncoder.encode(x, UTF-8).replace("+", "%20")
//   meta:    {base}/meta/{type}/{id}.json
//   stream:  {base}/stream/{type}/{id}.json
const fs = require("fs");
const path = require("path");
const { checkStream } = require("./hls");

const ROOT = path.resolve(__dirname, "..");
const BASE = (process.argv[2] || process.env.ADDON_BASE_URL || "https://mhmalek.github.io/nuvio-persian-live").replace(/\/$/, "");
const TYPE = "channel";
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "channels.json"), "utf8"));

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, detail = "") {
  if (cond) { pass++; console.log("PASS " + label); }
  else { fail++; failures.push(label + (detail ? " — " + detail : "")); console.log("FAIL " + label + (detail ? " — " + detail : "")); }
}

// Same encoding Nuvio uses for extra args
const enc = (v) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

async function getJSON(p) {
  const url = BASE + p;
  try {
    const r = await fetch(url, { headers: { "User-Agent": "okhttp/4.12.0", Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: r.status, ct: r.headers.get("content-type") || "", json, url, cors: r.headers.get("access-control-allow-origin") };
  } catch (e) {
    return { status: 0, ct: "", json: null, url, err: String(e) };
  }
}

const catalogPath = (catalogId, extra = {}) => {
  const entries = Object.entries(extra);
  if (!entries.length) return "/catalog/" + TYPE + "/" + catalogId + ".json";
  return "/catalog/" + TYPE + "/" + catalogId + "/" + entries.map(([k, v]) => enc(k) + "=" + enc(v)).join("&") + ".json";
};

async function main() {
  console.log("Testing " + BASE + "\n");
  // 1. manifest
  const m = await getJSON("/manifest.json");
  ok(m.status === 200 && m.json, "manifest.json reachable", "HTTP " + m.status);
  const man = m.json || {};
  ok(/json/.test(m.ct), "manifest served as JSON", m.ct);
  ok(man.id && man.name && man.version, "manifest has id/name/version");
  const cats = man.catalogs || [];
  ok(cats.length >= 2 && cats.every((c) => c.type === TYPE), "manifest catalogs use type 'channel' (Nuvio live-TV type)", JSON.stringify(cats.map((c) => c.type)));
  ok(cats.every((c) => c.showInHome === true), "every catalog has showInHome: true (home rows)");
  const searchable = cats.filter((c) => (c.extra || []).some((e) => e.name === "search") && !(c.extra || []).some((e) => e.isRequired && e.name !== "search"));
  ok(searchable.length === 1 && searchable[0].id === "fa-live-all", "only the 'all' catalog declares search (apps query exactly one catalog)", JSON.stringify(searchable.map((c) => c.id)));
  ok(cats.filter((c) => c.id !== "fa-live-all").every((c) => !(c.extra || []).some((e) => e.name === "search") && !(c.extraSupported || []).includes("search")), "category catalogs declare no search extra");
  ok(!cats.some((c) => (c.extra || []).some((e) => e.name === "search" && e.isRequired)), "no search-only catalog (those are hidden from Home)");
  const resNames = (man.resources || []).map((r) => (typeof r === "string" ? r : r.name));
  ok(["catalog", "meta", "stream"].every((r) => resNames.includes(r)), "manifest declares catalog, meta, stream");
  console.log("  home rows: " + cats.map((c) => c.name).join(" | "));

  // 2. catalogs (home rows)
  const all = {};
  for (const c of cats) {
    const r = await getJSON(catalogPath(c.id));
    const metas = (r.json && r.json.metas) || [];
    all[c.id] = metas;
    ok(r.status === 200 && metas.length > 0, "home row '" + c.name + "' (" + c.id + ") -> " + metas.length + " channels", "HTTP " + r.status);
    ok(metas.every((x) => x.id && x.type === TYPE && x.name && x.poster && x.description), "  row '" + c.name + "' items have id/type/name/poster/description");
  }
  const allItems = all["fa-live-all"] || [];
  const ids = new Set(allItems.map((x) => x.id));
  const catIds = cats.filter((c) => c.id !== "fa-live-all").flatMap((c) => (all[c.id] || []).map((x) => x.id));
  ok(catIds.length === ids.size && catIds.every((i) => ids.has(i)), "category rows together cover exactly the 'all' row", catIds.length + " vs " + ids.size);

  // posters
  let posterBad = 0;
  for (const x of allItems) {
    const r = await fetch(x.poster, { method: "GET", signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (!r || r.status !== 200 || !/image/.test(r.headers.get("content-type") || "")) { posterBad++; console.log("  poster problem: " + x.poster + " " + (r && r.status)); }
  }
  const logo = man.logo ? await fetch(man.logo).catch(() => null) : null;
  ok(posterBad === 0 && logo && logo.status === 200, "all " + allItems.length + " posters + addon logo load", posterBad + " bad");

  // genre filter on the all catalog
  for (const c of data.categories) {
    const r = await getJSON(catalogPath("fa-live-all", { genre: c.name }));
    const n = ((r.json && r.json.metas) || []).length;
    const expect = (all["fa-live-" + c.id] || []).length;
    ok(r.status === 200 && n === expect && n > 0, "genre filter '" + c.name + "' -> " + n, "HTTP " + r.status + ", expected " + expect);
  }

  // 3. search — Nuvio sends /catalog/channel/{id}/search={query}.json for each searchable catalog
  const cases = [
    ["bbc", ["bbc-persian"]],
    ["BBC", ["bbc-persian"]],
    ["Bbc", ["bbc-persian"]],
    ["بی", null],
    ["بی بی سی", ["bbc-persian"]],
    ["بی‌بی‌سی", ["bbc-persian"]],
    ["خبر", ["bbc-persian", "iran-international", "voa-persian", "irinn", "irinn2"]],
    ["اخبار", ["bbc-persian", "iran-international", "voa-persian", "irinn", "irinn2"]],
    ["iran", ["iran-international"]],
    ["ایران اینترنشنال", ["iran-international"]],
    ["ورزش", ["varzesh"]],
    ["کودک", ["pooya", "omid"]],
    ["پویا", ["pooya"]],
    ["voa", ["voa-persian"]],
    ["صداي آمريكا", ["voa-persian"]],
    ["mbc", ["mbc-persia"]],
    ["شبکه سه", ["irib3"]],
    ["ifilm", ["ifilm"]],
    ["آی فیلم", ["ifilm"]],
    ["مستند", ["mostanad"]],
    ["منوتو", []],
  ];
  for (const [q, expect] of cases) {
    // Nuvio queries every searchable catalog; merge results like the search screen does
    const got = new Set();
    let statuses = [];
    for (const c of searchable) {
      const r = await getJSON(catalogPath(c.id, { search: q }));
      statuses.push(r.status);
      for (const x of (r.json && r.json.metas) || []) got.add(x.id.replace(/^fa-live:/, ""));
    }
    let good;
    if (expect === null) good = got.size > 0;
    else if (expect.length === 0) good = got.size === 0;
    else good = expect.every((e) => got.has(e));
    ok(good, "search '" + q + "' -> [" + [...got].join(", ") + "]", "expected " + JSON.stringify(expect) + " statuses " + statuses.join(","));
  }
  // searches against EACH catalog (including category catalogs, as older cached manifests or
  // clients that ignore the missing search extra may still request them): must be 200 + metas array
  const perCatalogQueries = ["خبر", "bbc", "ورزش", "کودک", "منوتو", "zzqx"];
  for (const c of cats) {
    for (const q of perCatalogQueries) {
      const r = await getJSON(catalogPath(c.id, { search: q }));
      const isArr = r.json && Array.isArray(r.json.metas);
      let good = r.status === 200 && isArr;
      if (c.id === "fa-live-all" && ["خبر", "bbc", "ورزش", "کودک"].includes(q)) good = good && r.json.metas.length > 0;
      ok(good, "search '" + q + "' on " + c.id + " -> HTTP " + r.status + (isArr ? ", " + r.json.metas.length + " result(s)" : ", no metas array"));
    }
  }
  // percent-encoded vs raw (non-ASCII) path forms
  for (const q of ["خبر", "بی بی سی", "bbc"]) {
    const raw = "/catalog/" + TYPE + "/fa-live-all/search=" + q + ".json";
    const encoded = catalogPath("fa-live-all", { search: q });
    const a = await getJSON(raw.split("/").map((seg) => encodeURI(seg)).join("/"));
    const b = await getJSON(encoded);
    const c = await getJSON(raw); // fetch() percent-encodes non-ASCII itself; kept for the record
    ok(a.status === 200 && b.status === 200 && a.json && b.json && a.json.metas.length === b.json.metas.length, "encoded and raw path forms agree for '" + q + "' (" + (b.json ? b.json.metas.length : "?") + " results)");
  }
  {
    // raw UTF-8 bytes on the request line, as some clients/proxies may send
    const { execFileSync } = require("child_process");
    const out = execFileSync("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--path-as-is", BASE + "/catalog/channel/fa-live-all/search=خبر.json"]).toString();
    ok(out === "200", "raw UTF-8 request line search=خبر.json -> HTTP " + out);
    const out2 = execFileSync("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--path-as-is", BASE + "/catalog/channel/fa-live-sports/search=خبر.json"]).toString();
    ok(out2 === "200", "raw UTF-8 request line on category catalog fa-live-sports search=خبر.json -> HTTP " + out2);
  }
  // single-catalog search on the 'all' catalog (what Nuvio requests per catalog)
  const r1 = await getJSON(catalogPath("fa-live-all", { search: "bbc" }));
  ok(r1.status === 200 && r1.json.metas.length === 1, "direct search URL " + decodeURIComponent(new URL(r1.url).pathname));

  // 4. meta + streams for every channel
  const streamResults = [];
  for (const x of allItems) {
    const id = enc(x.id);
    const meta = await getJSON("/meta/" + TYPE + "/" + id + ".json");
    const mm = meta.json && meta.json.meta;
    ok(meta.status === 200 && mm && mm.id === x.id && mm.name === x.name && mm.description, "meta " + x.id, "HTTP " + meta.status);
    const st = await getJSON("/stream/" + TYPE + "/" + id + ".json");
    const streams = (st.json && st.json.streams) || [];
    ok(st.status === 200 && streams.length > 0 && streams.every((s) => /^https?:\/\//.test(s.url || "")), "stream " + x.id + " -> " + streams.length + " stream(s)", "HTTP " + st.status);
    for (const s of streams) {
      const chk = await checkStream(s.url);
      streamResults.push({ id: x.id, name: x.name, url: s.url, ...chk });
      ok(chk.ok, "  plays: " + x.name + " — m3u8 + segment " + (chk.segmentBytes ? chk.segmentBytes + "B" : "") + (chk.resolution ? " max " + chk.resolution : ""), chk.reason);
    }
  }

  console.log("\n" + pass + " passed, " + fail + " failed");
  if (failures.length) console.log("Failures:\n- " + failures.join("\n- "));
  fs.writeFileSync(path.join(ROOT, "test-report.json"), JSON.stringify({ base: BASE, at: new Date().toISOString(), pass, fail, failures, streamResults }, null, 2) + "\n");
  process.exit(fail ? 1 : 0);
}
main();
