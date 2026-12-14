#!/usr/bin/env bash
# Re-verify all live streams, rebuild the static addon, test it, and push to GitHub Pages.
# Channels whose stream fails verification are left out of the published addon.
#   bash scripts/refresh.sh            verify + build + deploy + test live URL
#   bash scripts/refresh.sh --no-push  verify + build only
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/build.js
if [[ "${1:-}" == "--no-push" ]]; then exit 0; fi
git add -A
if ! git diff --cached --quiet; then
  git commit -q -m "Refresh Persian live TV addon ($(date '+%Y-%m-%d %H:%M %Z'))"
  git push -q origin main
  echo "Pushed. Waiting for GitHub Pages to publish..."
  for i in $(seq 1 30); do
    s=$(gh api repos/MHMALEK/nuvio-persian-live/pages/builds/latest --jq .status 2>/dev/null || echo "?")
    [[ "$s" == "built" ]] && break
    sleep 10
  done
  sleep 20
fi
node scripts/test.js https://mhmalek.github.io/nuvio-persian-live
