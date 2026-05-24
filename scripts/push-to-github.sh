#!/usr/bin/env bash
# Interactive push — prompts in this terminal for GitHub credentials.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -t 0 ]]; then
  echo "Run this script in an interactive terminal (Cursor Terminal or Terminal.app):" >&2
  echo "  cd \"$ROOT\" && ./scripts/push-to-github.sh" >&2
  exit 1
fi

echo "=== Push InbuiltMemory to GitHub ==="
echo "Repo: https://github.com/SatyakiDe2019/CursorAIEditorMemory"
echo ""
echo "Create a token at: https://github.com/settings/tokens/new"
echo "  Scopes: repo (full control of private repositories)"
echo ""

read -r -p "GitHub username [SatyakiDe2019]: " GH_USER
GH_USER="${GH_USER:-SatyakiDe2019}"

read -r -s -p "GitHub personal access token: " GH_TOKEN
echo ""

if [[ -z "$GH_TOKEN" ]]; then
  echo "Error: token cannot be empty." >&2
  exit 1
fi

export GH_TOKEN
if command -v gh &>/dev/null; then
  echo "$GH_TOKEN" | gh auth login --with-token 2>/dev/null || true
  gh auth setup-git 2>/dev/null || true
fi

# One-shot HTTPS push (token not stored in remote URL permanently)
git push "https://${GH_USER}:${GH_TOKEN}@github.com/SatyakiDe2019/CursorAIEditorMemory.git" main

# Ensure origin stays clean (no token in saved remote)
git remote set-url origin https://github.com/SatyakiDe2019/CursorAIEditorMemory.git
git branch -M main 2>/dev/null || true

unset GH_TOKEN

echo ""
echo "Done. View: https://github.com/SatyakiDe2019/CursorAIEditorMemory"
