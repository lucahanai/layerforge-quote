#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT
git clone --depth 1 --branch gh-pages https://github.com/lucahanai/layerforge-quote.git "$TMP_DIR/repo"
rsync -a --delete --exclude='.git' dist/ "$TMP_DIR/repo/"
touch "$TMP_DIR/repo/.nojekyll"
cd "$TMP_DIR/repo"
git config user.name "lucahanai"
git config user.email "lucahanai@users.noreply.github.com"
git add -A
if ! git diff --cached --quiet; then
  git commit -m "deploy: update static Pages build"
  git push origin gh-pages
  echo "Deployed to https://lucahanai.github.io/layerforge-quote/"
else
  echo "No Pages changes to deploy."
fi
