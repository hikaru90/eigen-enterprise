#!/usr/bin/env bash
# Build one official module's release (plan/phase-module-releases.md §4, §5 step 2):
#   dist/module-release/<id>-<version>.tar.gz   the bundle dir (module.json, server.mjs, client/, migrations/),
#                                               reproducible: sorted, mtime 0, root-owned, gzip -n
#   dist/module-release/SHA256SUMS              over the tarball
#   dist/module-release/SHA256SUMS.sig          base64 Ed25519, on the owner's machine when the release key exists
# Published by .github/workflows/module-release.yml on a mod/<id>/v<version> tag (CI signs there).
# A box installs it with kernel.module_release_install {id, version} (src/lib/module-host/download.ts).
# Bundles are architecture-independent (server.mjs is JS; the core's packages resolve at runtime): one build.
#   scripts/module-release.sh <id>                        a module under modules/<id>/ (writes dist/module-release/)
#   scripts/module-release.sh <dir> --out <out dir>       a module in its own repo (ee-mod-<id>, plan/phase-module-repos.md):
#                                                         its release.yml runs this from a core checkout with
#                                                         EE_BUILD_COMMIT = the module repo's commit
set -eu
ARG="${1:-}"
[ -n "$ARG" ] || { echo "usage: scripts/module-release.sh <id|dir> [--out <out dir>]   (modules/<id>/ or a dir, each with a release.json)" >&2; exit 2; }
shift
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
OUT="$ROOT/dist/module-release"
while [ $# -gt 0 ]; do
  case "$1" in
    --out) [ -n "${2:-}" ] || { echo "✗ --out needs a directory" >&2; exit 2; }; OUT="$2"; shift 2 ;;
    *) echo "✗ unknown argument: $1" >&2; exit 2 ;;
  esac
done
if [ -f "$ARG/release.json" ]; then
  MODULE_DIR=$(CDPATH= cd -- "$ARG" && pwd)
elif [ -f "$ROOT/modules/$ARG/release.json" ]; then
  MODULE_DIR="$ROOT/modules/$ARG"
else
  echo "✗ neither $ARG/release.json nor modules/$ARG/release.json exists: $ARG is not an official module" >&2; exit 1
fi
RELEASE_JSON="$MODULE_DIR/release.json"
ID=$(node -p "require('$RELEASE_JSON').id")
VERSION=$(node -p "require('$RELEASE_JSON').version")
mkdir -p "$(dirname -- "$OUT")"
OUT=$(CDPATH= cd -- "$(dirname -- "$OUT")" && pwd)/$(basename -- "$OUT")
BUILD="$OUT-build"
NAME="$ID-$VERSION.tar.gz"

rm -rf "$OUT" "$BUILD"
mkdir -p "$OUT"
(cd "$ROOT" && npx svelte-kit sync >/dev/null)
node "$ROOT/scripts/module-build/surface.mjs" --check
node "$ROOT/scripts/module-build/build.mjs" "$MODULE_DIR" --out "$BUILD"
BUNDLE="$BUILD/$ID/$VERSION"
[ -f "$BUNDLE/module.json" ] || { echo "✗ the build wrote no $BUNDLE/module.json" >&2; exit 1; }
node "$ROOT/scripts/module-release-pack.mjs" "$BUNDLE" "$OUT/$NAME"
rm -rf "$BUILD"
(cd "$OUT" && shasum -a 256 "$NAME" > SHA256SUMS)

# Same key and the same OpenSSL handling as scripts/release.sh.
SIGNING_KEY="$HOME/.config/eigenenterprise/release-signing.pem"
if [ -f "$SIGNING_KEY" ]; then
  OPENSSL=openssl
  for candidate in /opt/homebrew/opt/openssl/bin/openssl /usr/local/opt/openssl/bin/openssl; do
    [ -x "$candidate" ] && { OPENSSL="$candidate"; break; }
  done
  "$OPENSSL" pkeyutl -sign -rawin -inkey "$SIGNING_KEY" -in "$OUT/SHA256SUMS" > "$OUT/SHA256SUMS.sig.raw" \
    || { echo "✗ signing SHA256SUMS failed with $("$OPENSSL" version) — Ed25519 needs OpenSSL 3+ (brew install openssl)" >&2; exit 1; }
  [ -s "$OUT/SHA256SUMS.sig.raw" ] || { echo "✗ signing SHA256SUMS produced an empty signature ($("$OPENSSL" version))" >&2; exit 1; }
  "$OPENSSL" pkeyutl -verify -rawin -pubin -inkey <("$OPENSSL" pkey -in "$SIGNING_KEY" -pubout) \
    -in "$OUT/SHA256SUMS" -sigfile "$OUT/SHA256SUMS.sig.raw" >/dev/null \
    || { echo "✗ the SHA256SUMS signature does not verify against $SIGNING_KEY" >&2; exit 1; }
  "$OPENSSL" base64 -A < "$OUT/SHA256SUMS.sig.raw" > "$OUT/SHA256SUMS.sig"
  rm -f "$OUT/SHA256SUMS.sig.raw"
  echo "✓ signed SHA256SUMS with $SIGNING_KEY ($("$OPENSSL" version | cut -d' ' -f1-2))"
else
  echo "! SHA256SUMS is unsigned (no $SIGNING_KEY): a box refuses this release until it is signed"
fi
echo "✓ $OUT/$NAME"
