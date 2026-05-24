#!/usr/bin/env bash
# Install web deps on local disk and symlink (WD_BLACK external drive breaks npm postinstall)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WEB="$ROOT/packages/web"
TMP_WEB="/tmp/inbuilt-memory-web-install"

echo "Installing web dependencies in $TMP_WEB ..."
rm -rf "$TMP_WEB"
mkdir -p "$TMP_WEB"
cp "$WEB/package.json" "$TMP_WEB/"
cd "$TMP_WEB"
npm install

echo "Linking node_modules -> $WEB/node_modules"
rm -rf "$WEB/node_modules"
ln -sf "$TMP_WEB/node_modules" "$WEB/node_modules"

echo "Done. Run: cd packages/web && npm run dev"
