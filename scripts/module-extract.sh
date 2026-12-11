#!/usr/bin/env bash
# Moves one official module into its own repo (plan/phase-module-repos.md §4, D1, D2), keeping its history:
#   scripts/module-extract.sh <id> [--dest <dir>]      (default dest: dist/module-extract/ee-mod-<id>)
# 1. refuses a module that still imports $lib/* (or anything outside the SDK, its own files and npm packages)
# 2. refuses uncommitted changes under modules/<id>/ (history is taken from HEAD)
# 3. history: git filter-repo when installed, else git subtree split; neither → it stops
# 4. lays templates/module-repo/ over it (the module's own files win), writes package.json, vendors the SDK
# 5. commits in the new repo. It never creates the GitHub repo and never pushes: it prints the commands.
set -eu
ID="${1:-}"
[ -n "$ID" ] || { echo "usage: scripts/module-extract.sh <id> [--dest <dir>]" >&2; exit 2; }
shift
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
DEST="$ROOT/dist/module-extract/ee-mod-$ID"
while [ $# -gt 0 ]; do
  case "$1" in
    --dest) [ -n "${2:-}" ] || { echo "✗ --dest needs a directory" >&2; exit 2; }; DEST="$2"; shift 2 ;;
    *) echo "✗ unknown argument: $1" >&2; exit 2 ;;
  esac
done
OWNER=hikaru90
SRC="modules/$ID"
TEMPLATE="$ROOT/templates/module-repo"
[ -f "$ROOT/$SRC/release.json" ] || { echo "✗ $SRC/release.json does not exist: $ID is not an official module" >&2; exit 1; }
[ ! -e "$DEST" ] || { echo "✗ $DEST already exists: remove it or pass --dest" >&2; exit 1; }

echo "→ R1: $SRC may import only the SDK, its own files and npm packages"
node "$ROOT/scripts/module-extract.mjs" check "$ROOT/$SRC"

[ -z "$(git -C "$ROOT" status --porcelain -- "$SRC")" ] || { echo "✗ $SRC has uncommitted changes: commit them first (history is taken from HEAD)" >&2; exit 1; }
git -C "$ROOT" cat-file -e "HEAD:$SRC/release.json" 2>/dev/null || { echo "✗ $SRC/release.json is not committed at HEAD" >&2; exit 1; }

mkdir -p "$(dirname -- "$DEST")"
DEST=$(CDPATH= cd -- "$(dirname -- "$DEST")" && pwd)/$(basename -- "$DEST")
if git filter-repo --version >/dev/null 2>&1; then
  echo "→ history: git filter-repo --subdirectory-filter $SRC"
  git clone --quiet --no-local --single-branch "$ROOT" "$DEST"
  git -C "$DEST" filter-repo --quiet --force --subdirectory-filter "$SRC"
  git -C "$DEST" remote remove origin 2>/dev/null || true
elif git subtree -h 2>&1 | grep -q 'git subtree'; then
  echo "→ history: git subtree split --prefix=$SRC (git filter-repo is not installed)"
  SPLIT=$(git -C "$ROOT" subtree split --prefix="$SRC" HEAD)
  [ -n "$SPLIT" ] || { echo "✗ git subtree split produced no commit" >&2; exit 1; }
  REF="refs/ee-extract/$ID"
  git -C "$ROOT" update-ref "$REF" "$SPLIT"
  trap 'git -C "$ROOT" update-ref -d "$REF"' EXIT
  git init --quiet -b main "$DEST"
  git -C "$DEST" fetch --quiet "$ROOT" "$REF"
  git -C "$DEST" reset --quiet --hard FETCH_HEAD
else
  echo "✗ neither git filter-repo nor git subtree is available: install one (brew install git-filter-repo) to keep the module's history" >&2
  exit 1
fi
git -C "$DEST" branch -M main

echo "→ template: templates/module-repo/ (the module's own files win)"
# The template's placeholders never replace module code: official.ts, release.json and the SDK placeholder.
(cd "$TEMPLATE" && find . -type f ! -path './official.ts' ! -path './release.json' ! -path './vendor/*' -print) | while IFS= read -r f; do
  if [ ! -e "$DEST/$f" ]; then
    mkdir -p "$DEST/$(dirname -- "$f")"
    cp "$TEMPLATE/$f" "$DEST/$f"
  fi
done
node "$ROOT/scripts/module-extract.mjs" package "$ROOT/$SRC" "$DEST"
echo "→ SDK: vendor/eigen-sdk/"
node "$ROOT/scripts/sdk-vendor.mjs" "$DEST"
node "$DEST/scripts/check-imports.mjs" "$DEST"

VERSION=$(node -p "require('$DEST/release.json').version")
git -C "$DEST" add -A
git -C "$DEST" commit --quiet -m "ee-mod-$ID: own repo from templates/module-repo, SDK $(cat "$DEST/vendor/eigen-sdk/.sdk-version") vendored

Extracted from $OWNER/eigen-enterprise $SRC at $(git -C "$ROOT" rev-parse HEAD) by scripts/module-extract.sh."

cat <<MSG

✓ $DEST (history kept, $(git -C "$DEST" rev-list --count HEAD) commits). Nothing was created on GitHub and nothing was pushed.

Next, by hand:
  cd "$DEST" && npm install && npm run gate          # the module's own gate, no core checkout
  gh repo create $OWNER/ee-mod-$ID --private
  git -C "$DEST" remote add origin git@github.com:$OWNER/ee-mod-$ID.git
  git -C "$DEST" push -u origin main
  gh secret set EE_RELEASE_SIGNING_KEY --repo $OWNER/ee-mod-$ID < <release key file>     # never echo it
  gh secret set EE_CORE_READ_TOKEN --repo $OWNER/ee-mod-$ID                              # read-only token for $OWNER/eigen-enterprise
  git -C "$DEST" tag v$VERSION && git -C "$DEST" push origin v$VERSION                   # release.yml publishes the signed bundle

Then in the core, in one change: remove $SRC/ and pin the release in modules.lock.json
  "$ID": { "version": "$VERSION", "repo": "$OWNER/ee-mod-$ID", "sha256": "<from the release notes>" }
MSG
