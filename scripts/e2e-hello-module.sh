#!/usr/bin/env bash
# Builds the hello fixture into modules-dist/ for the browser e2e (scripts/e2e.sh):
# 0.1.0 as is (named by DISTRIBUTION.json) and 0.2.0, a copy whose layout and card headings end in "v2".
set -euo pipefail
cd "$(dirname "$0")/.."

fixture=contracts/fixtures/official-modules/hello
rm -rf modules-dist/hello
node scripts/module-build/build.mjs "$fixture"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp -R "$fixture" "$tmp/hello"
sed -i.bak 's/"version": "0.1.0"/"version": "0.2.0"/' "$tmp/hello/release.json"
sed -i.bak "s/version: '0.1.0'/version: '0.2.0'/" "$tmp/hello/official.ts"
sed -i.bak 's/{data.moduleName} module</{data.moduleName} module v2</' "$tmp/hello/routes/m/hello/+layout.svelte"
sed -i.bak 's/>Hello card</>Hello card v2</' "$tmp/hello/embeds/card/+embed.svelte"
find "$tmp/hello" -name '*.bak' -delete
grep -q '"version": "0.2.0"' "$tmp/hello/release.json" || { echo "hello 0.2.0: release.json not bumped" >&2; exit 1; }
grep -q 'module v2<' "$tmp/hello/routes/m/hello/+layout.svelte" || { echo "hello 0.2.0: heading not changed" >&2; exit 1; }
grep -q 'Hello card v2<' "$tmp/hello/embeds/card/+embed.svelte" || { echo "hello 0.2.0: card heading not changed" >&2; exit 1; }
# Its own dist root, so DISTRIBUTION.json keeps naming 0.1.0.
# Outside the core checkout, as in its own repo: it builds against a vendored SDK (scripts/sdk-vendor.mjs).
node scripts/sdk-vendor.mjs "$tmp/hello"
node scripts/module-build/build.mjs "$tmp/hello" --out "$tmp/dist"
mv "$tmp/dist/hello/0.2.0" modules-dist/hello/0.2.0
node -e '
const d = JSON.parse(require("fs").readFileSync("modules-dist/DISTRIBUTION.json", "utf8"))
if (d.modules.hello !== "0.1.0") { console.error("DISTRIBUTION.json names hello " + d.modules.hello + ", not 0.1.0"); process.exit(1) }'
