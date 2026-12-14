# تلویزیون زنده فارسی برای Nuvio

A static [Stremio-protocol addon](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md) that lists **official, free, publicly offered Persian-language live TV streams** as categorized rows on the Nuvio home screen, with search. No server: every response is a pre-generated JSON file on GitHub Pages.

- Install URL (manifest): https://mhmalek.github.io/nuvio-persian-live/manifest.json
- Landing page: https://mhmalek.github.io/nuvio-persian-live/

This is an **addon**, not a plugin. In Nuvio: **Settings → Content & Discovery → Addons → Add addon by URL**.

## Why an addon, and why type `channel`

Nuvio plugins are JS stream providers keyed by TMDB id, so they cannot add home rows or search. Addons use the Stremio protocol (manifest catalogs → home rows, search extra → Nuvio search, meta, stream).

Nuvio treats `tv` as a synonym for series. Live TV is the Stremio type `channel` (see `LivePlaybackUiPolicy`: "Do not treat `tv` as live… Live TV is a separate type (`channel`)"). All catalogs, meta and streams here use `channel`, and ids start with `fa-live:`.

## Home rows

| Row | Catalog id |
|---|---|
| همه شبکه‌های فارسی | `fa-live-all` (also has an optional genre filter: اخبار، ورزش، فیلم و سریال، کودک، عمومی) |
| اخبار | `fa-live-news` |
| ورزش | `fa-live-sports` |
| فیلم و سریال | `fa-live-movies` |
| کودک | `fa-live-kids` |
| عمومی | `fa-live-general` |

Every catalog declares `"showInHome": true` and a non-required `search` extra, so it shows on Home and is queried by Nuvio search.

## How search works on a static host

Nuvio requests `/catalog/channel/<catalogId>/search=<query>.json` (query trimmed, URL-encoded, min. 2 characters). A static host cannot run a search, so the build pre-generates one JSON file per possible query:

- every substring (2+ characters) of each channel's Persian name, English name and aliases,
- spellings with the ZWNJ kept, removed or turned into a space, and without spaces (`بی‌بی‌سی`, `بی بی سی`, `بیبیسی`),
- Arabic keyboard letters (`ي`/`ك`) instead of Persian `ی`/`ک`,
- Latin upper/lower/capitalized forms (`bbc`, `BBC`, `Bbc`),
- category words (`خبر`, `اخبار`, `news`, `ورزش`, `کودک`, `فیلم`, `سریال`…) and generic words (`شبکه`, `زنده`, `live`, `فارسی`…).

The same files exist for each category catalog, filtered to that category. About 19,000 small files.

Limitation: a query that is not one of these pre-generated strings (for example a typo) gets HTTP 404 from GitHub Pages. Nuvio ignores per-catalog search errors when other results exist, so usually this just shows no result from this addon.

## Channels

Only official streams are used: BBC Persian (BBC CDN), Iran International (the stream embedded by ott.iranintl.com), VOA Persian (the stream on ir.voanews.com/live), IRIB channels via Telewebion (IRIB's own platform), MBC Persia and Tapesh. Left out on purpose: Manoto (stopped broadcasting on 24 May 2026), Euronews Persian (only a Dailymotion player whose HLS URL returns 403 outside the player), GEM/Persiana and other channels only found as third-party restreams, and IRIB Nava (music) whose playlists were empty.

## Files

- `channels.json`: channel list (names, aliases, category, stream URL, description).
- `assets/logos/`: channel logos used for the poster cards.
- `scripts/hls.js`: checks a stream: master m3u8 → variant → one segment.
- `scripts/build.js`: verifies all streams and writes the addon to `docs/`. Failing channels are left out. `--no-verify` rebuilds from `status.json`; `--keep-last` keeps a channel that failed now but worked last time.
- `scripts/make_posters.py`: poster cards (logo + Persian name + category).
- `scripts/test.js`: end-to-end test against a base URL, using the same URL shapes and encoding as Nuvio TV, plus playback checks.
- `scripts/refresh.sh`: verify → build → commit → push → wait for Pages → test the live URL.

## Refresh later

```bash
cd /workspace/nuvio-persian-live
bash scripts/refresh.sh            # or: npm run refresh
bash scripts/refresh.sh --no-push  # rebuild only
```

To add a channel, add it to `channels.json`, put its logo at `assets/logos/<slug>.png`, then refresh.
