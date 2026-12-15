#!/usr/bin/env bash
# Build every Even G2 app, publish the source to main, and the built sites
# (+ .ehpk) to gh-pages under guide/, ai/, news/, nav/ and transit/.
#
#   ./scripts/deploy-pages.sh [owner/repo]
#
# Requires: node 20+, git and gh signed in to the account that owns the repo.
set -euo pipefail

REPO="${1:-kibaek0113-hash/txdenton}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# This machine keeps node outside the default PATH; find it so a plain
# ./scripts/deploy-pages.sh works from any shell.
if ! command -v npm >/dev/null 2>&1; then
  for dir in $(ls -d /workspace/.tools/node-*/bin /workspace/.build-tools/node-*/bin 2>/dev/null | sort -r); do
    if [ -x "$dir/npm" ]; then
      export PATH="$dir:$PATH"
      break
    fi
  done
fi
command -v npm >/dev/null 2>&1 || { echo "npm not found: install node 20+ or add it to PATH" >&2; exit 1; }

# app folder : bundle name
APPS=("guide:ai-lens-guide.ehpk" "ai:even-ai-voice.ehpk" "news:even-news.ehpk" "nav:even-navi.ehpk" "transit:even-transit.ehpk")

for entry in "${APPS[@]}"; do
  app="${entry%%:*}"
  bundle="${entry#*:}"
  echo "== $app =="
  [ -d "$app/node_modules" ] || {
    if [ -f "$app/package-lock.json" ]; then npm ci --prefix "$app"; else npm install --prefix "$app"; fi
  }
  ( cd "$app" && npm test && npm run build )
  # Pack from a clean copy of dist (so an old .ehpk inside dist is never packed
  # into the new one).
  rm -rf "$app/.pack" && mkdir -p "$app/.pack" && cp -r "$app/dist/." "$app/.pack/"
  npx --yes @evenrealities/evenhub-cli@0.3.1 pack "$app/app.json" "$app/.pack" -o "$ROOT/$app/$bundle"
  rm -rf "$app/.pack"
  [ -s "$ROOT/$app/$bundle" ] || { echo "packing $bundle failed" >&2; exit 1; }
done

# ---- source to main -------------------------------------------------------
git add -A
git diff --cached --quiet || git commit -m "build: $(date -u +%FT%TZ)"
git push origin main

# ---- built site to gh-pages ----------------------------------------------
TMP="$(mktemp -d)"
# 기존 gh-pages 를 먼저 받아 둔다 — 이 저장소에 없는 앱(예전 빌드)까지 지우지 않고,
# 이번 빌드가 만든 것만 덮어쓰기 위해서다.
if git clone -q --depth 1 -b gh-pages "https://github.com/$REPO.git" "$TMP" 2>/dev/null; then
  rm -rf "$TMP/.git"
  echo "gh-pages: 기존 사이트 위에 덮어씁니다"
else
  echo "gh-pages: 기존 브랜치가 없어 새로 만듭니다"
fi
cp -r site/. "$TMP/"
for entry in "${APPS[@]}"; do
  app="${entry%%:*}"
  bundle="${entry#*:}"
  mkdir -p "$TMP/$app"
  cp -r "$app/dist/." "$TMP/$app/"
  cp "$ROOT/$app/$bundle" "$TMP/$app/$bundle"
done
touch "$TMP/.nojekyll"
(
  cd "$TMP"
  git init -q -b gh-pages
  git add -A
  git -c user.name="txdenton deploy" -c user.email="deploy@local" commit -q -m "site: $(date -u +%FT%TZ)"
  git remote add origin "https://github.com/$REPO.git"
  git push -f origin gh-pages
)
rm -rf "$TMP"

# Enable Pages from the gh-pages branch (ignore "already enabled").
gh api -X POST "repos/$REPO/pages" -f 'source[branch]=gh-pages' -f 'source[path]=/' >/dev/null 2>&1 ||
  gh api -X PUT "repos/$REPO/pages" -f 'source[branch]=gh-pages' -f 'source[path]=/' >/dev/null 2>&1 || true
gh api -X POST "repos/$REPO/pages/builds" >/dev/null 2>&1 || true

BASE="https://${REPO%%/*}.github.io/${REPO##*/}/"
echo "Waiting for $BASE"
for path in "" "guide/" "guide/ai-lens-guide.ehpk" "ai/" "ai/even-ai-voice.ehpk" "news/" "news/even-news.ehpk" "nav/" "nav/even-navi.ehpk" "transit/" "transit/even-transit.ehpk"; do
  code=""
  for _ in $(seq 1 40); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE$path")"
    [ "$code" = "200" ] && { echo "OK $BASE$path"; break; }
    sleep 15
  done
  [ "$code" = "200" ] || { echo "Still not 200: $BASE$path ($code)" >&2; exit 1; }
done

# A 200 is not proof: GitHub Pages' edge cache (max-age=600) keeps serving the
# previous build for up to ten minutes, which once looked like a finished deploy.
# Wait until each page names the script file this build just made.
for entry in "${APPS[@]}"; do
  app="${entry%%:*}"
  ASSET="$(grep -o 'assets/index-[^"]*\.js' "$ROOT/$app/dist/index.html" | head -1)"
  [ -n "$ASSET" ] || { echo "no built script in $app/dist/index.html" >&2; exit 1; }
  served=""
  for _ in $(seq 1 40); do
    served="$(curl -s "$BASE$app/" | grep -o 'assets/index-[^"]*\.js' | head -1)"
    [ "$served" = "$ASSET" ] && { echo "OK live $app asset $ASSET"; break; }
    sleep 15
  done
  [ "$served" = "$ASSET" ] || { echo "$app still serving $served (want $ASSET)" >&2; exit 1; }
done
echo "Done: $BASE"
