// HLS checker: fetch master playlist, follow to a media playlist, fetch one segment.
const UA = "Mozilla/5.0 (Linux; Android 12; SHIELD Android TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

async function get(url, timeoutMs = 20000) {
  try {
    const r = await fetch(url, { redirect: "follow", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    const body = Buffer.from(await r.arrayBuffer());
    return { status: r.status, url: r.url, body };
  } catch (e) {
    return { status: 0, url, body: Buffer.alloc(0), err: String((e && e.cause) || e) };
  }
}

const strip = (b) => b.toString("utf8").replace(/^\uFEFF/, "");
const lines = (b) => strip(b).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

function looksLikeMedia(buf) {
  if (buf.length < 8) return false;
  if (buf[0] === 0x47) return true; // MPEG-TS
  const tag = buf.slice(4, 8).toString("latin1");
  return ["styp", "moof", "ftyp", "moov", "sidx", "emsg"].includes(tag);
}

async function checkStream(url) {
  const t0 = Date.now();
  const done = (o) => ({ ...o, ms: Date.now() - t0 });
  let r = await get(url);
  if (r.status !== 200) return done({ ok: false, reason: "master HTTP " + r.status + (r.err ? " " + r.err : "") });
  if (!strip(r.body).trimStart().startsWith("#EXTM3U")) return done({ ok: false, reason: "master is not an m3u8 playlist" });
  let base = r.url;
  let drm = false;
  let resolution = null;
  for (let depth = 0; depth < 4; depth++) {
    const L = lines(r.body);
    if (L.some((l) => l.startsWith("#EXT-X-KEY") && /SAMPLE-AES|KEYFORMAT="(?!identity)/.test(l))) drm = true;
    const uris = L.filter((l) => !l.startsWith("#"));
    if (L.some((l) => l.startsWith("#EXT-X-STREAM-INF"))) {
      const variants = [];
      for (let i = 0; i < L.length; i++) {
        if (!L[i].startsWith("#EXT-X-STREAM-INF")) continue;
        const bw = Number((L[i].match(/BANDWIDTH=(\d+)/) || [])[1] || 0);
        const res = (L[i].match(/RESOLUTION=(\d+x\d+)/) || [])[1] || null;
        let j = i + 1;
        while (j < L.length && L[j].startsWith("#")) j++;
        if (L[j]) variants.push({ bw, res, uri: L[j] });
      }
      if (!variants.length) return done({ ok: false, reason: "master lists no variants" });
      const heights = variants.map((v) => v.res).filter(Boolean).sort((a, b) => Number(b.split("x")[1]) - Number(a.split("x")[1]));
      if (heights.length) resolution = heights[0];
      // lowest-bandwidth variant keeps checks light
      const pick = variants.slice().sort((a, b) => a.bw - b.bw)[0];
      r = await get(new URL(pick.uri, base).href);
      base = r.url;
      if (r.status !== 200) return done({ ok: false, reason: "variant HTTP " + r.status });
      continue;
    }
    let seg = uris.length ? uris[uris.length - 1] : null;
    const map = L.find((l) => l.startsWith("#EXT-X-MAP"));
    if (!seg && map) seg = (map.match(/URI="([^"]+)"/) || [])[1];
    if (!seg) return done({ ok: false, reason: "media playlist has no segments (channel offline?)" });
    const s = await get(new URL(seg, base).href);
    const media = s.status === 200 && s.body.length > 1000 && looksLikeMedia(s.body);
    return done({
      ok: media && !drm,
      reason: s.status !== 200 ? "segment HTTP " + s.status : !media ? "segment not media (" + s.body.length + " bytes)" : drm ? "DRM-protected" : "ok",
      segmentBytes: s.body.length,
      resolution,
    });
  }
  return done({ ok: false, reason: "playlist nesting too deep" });
}

module.exports = { checkStream };
