#!/usr/bin/env bash
# Publish FastTrack Radar to the txdenton repo:
#   - source        -> main branch, folder fasttrack/
#   - static site   -> gh-pages branch, folder fasttrack/ (served by GitHub Pages)
#
# Usage:  ./scripts/deploy.sh
# Needs:  git, gh (signed in to kibaek0113-hash), bash
#
# The GitHub connection used by the workspace can push to txdenton but cannot
# create new repositories, so the prototype lives in txdenton/fasttrack/.
# It never touches guide/, ai/, news/, nav/, transit/ on gh-pages.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO="${1:-kibaek0113-hash/txdenton}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# 1) main: source
git clone -q --depth 1 -b main "https://github.com/$REPO.git" "$WORK/main"
mkdir -p "$WORK/main/fasttrack"
rm -rf "$WORK/main/fasttrack"/*
(cd "$ROOT" && tar --exclude=.git -cf - .) | (cd "$WORK/main/fasttrack" && tar -xf -)
(
  cd "$WORK/main"
  git add fasttrack
  if ! git diff --cached --quiet; then
    git -c user.name="kibaek0113-hash" -c user.email="kibaek0113-hash@users.noreply.github.com" \
      commit -q -m "fasttrack: deploy $(date -u +%FT%TZ)"
    git push -q origin main
    echo "main: pushed fasttrack/"
  else
    echo "main: no changes"
  fi
)

# 2) gh-pages: static site only
git clone -q --depth 1 -b gh-pages "https://github.com/$REPO.git" "$WORK/pages"
rm -rf "$WORK/pages/fasttrack"
mkdir -p "$WORK/pages/fasttrack"
cp "$ROOT/index.html" "$ROOT/about.html" "$ROOT/privacy.html" "$ROOT/terms.html" "$ROOT/favicon.svg" "$ROOT/robots.txt" "$ROOT/sitemap.xml" "$WORK/pages/fasttrack/"
cp -r "$ROOT/assets" "$ROOT/api" "$WORK/pages/fasttrack/"
touch "$WORK/pages/.nojekyll"
(
  cd "$WORK/pages"
  git add fasttrack .nojekyll
  if ! git diff --cached --quiet; then
    git -c user.name="kibaek0113-hash" -c user.email="kibaek0113-hash@users.noreply.github.com" \
      commit -q -m "fasttrack: publish $(date -u +%FT%TZ)"
    git push -q origin gh-pages
    echo "gh-pages: published fasttrack/"
  else
    echo "gh-pages: no changes"
  fi
)

BASE="https://kibaek0113-hash.github.io/txdenton/fasttrack/"
echo "Waiting for $BASE ..."
for _ in $(seq 1 40); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "${BASE}?cb=$(date +%s)")"
  [ "$code" = "200" ] && { echo "OK $BASE"; exit 0; }
  sleep 10
done
echo "Not live yet: $BASE (check GitHub Pages build)" >&2
exit 1
