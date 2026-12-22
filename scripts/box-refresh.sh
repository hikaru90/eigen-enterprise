#!/usr/bin/env bash
# npm run box — put everything that is pushed onto the local box (https://os.ee.localhost).
#
# Owner 2026-12-21: "Why is it such a pain to get the changes we built and pushed onto
# this local host box?" One command, the same for every session, so the box never shows
# an older or partial state:
#   1. a fresh detached worktree at the NEWEST GitHub main (never the local checkout,
#      never another session's branch);
#   2. every official module whose main is ahead of its modules.lock.json pin builds from
#      that main (its source into modules/<id>/, its pin dropped — in the worktree only,
#      committed there as "LOCAL BOX BUILD ONLY", never pushed);
#   3. scripts/release.sh for the box's arch;
#   4. into the ee-box container under its own dir, any other session's running upgrade
#      stopped (this build is newer and contains it), `ee upgrade` started and followed
#      until the release is live or fails;
#   5. signed-in screenshots of the main pages (scripts/box-shots.mjs) to look at.
# Fails loud at the first broken step. The previous box worktrees made by this script are
# removed at the start; the newest one stays for inspection.
set -euo pipefail

ROOT=$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)
ARCH="${EE_BOX_ARCH:-arm64}"
REPO=hikaru90/eigen-enterprise
NAME="box-$(date +%m%d-%H%M%S)"
WT="$ROOT/.claude/worktrees/$NAME"
BOX=ee-box
GIT_HTTPS=(-c "credential.helper=!gh auth git-credential")

say() { printf '\n→ %s\n' "$*"; }
die() { printf '\n✗ %s\n' "$*" >&2; exit 1; }

command -v gh >/dev/null || die "gh is needed (module mains and GitHub main are read through it)"

# One run at a time, across every session (owner 2026-12-21: two sessions' runs deleted each
# other's build and their upgrades fought over the box). A second run waits for the first,
# then builds the newest main again (so whatever was pushed meanwhile lands too).
LOCK="$ROOT/.claude/worktrees/.box-lock"
mkdir -p "$ROOT/.claude/worktrees"
waited=0
until mkdir "$LOCK" 2>/dev/null; do
  holder=$(cat "$LOCK/pid" 2>/dev/null || true)
  if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then
    echo "  taking over a stale box lock (pid $holder is gone)"; rm -rf "$LOCK"; continue
  fi
  [ "$waited" = 0 ] && echo "→ another npm run box is running (pid ${holder:-?}); waiting for it"
  waited=$((waited + 1)); [ "$waited" -gt 360 ] && die "the other box run still holds $LOCK after 60 minutes"
  sleep 10
done
echo $$ >"$LOCK/pid"
trap 'rm -rf "$LOCK"' EXIT
docker inspect -f '{{.State.Running}}' "$BOX" 2>/dev/null | grep -q true || die "the $BOX container is not running (ee/e2e/box.sh up)"

say "removing earlier box worktrees made by this script"
for old in "$ROOT"/.claude/worktrees/box-[0-9][0-9][0-9][0-9]-*; do
  [ -d "$old" ] || continue
  git -C "$ROOT" worktree remove --force "$old" 2>/dev/null || rm -rf "$old"
done
git -C "$ROOT" worktree prune

say "newest GitHub main"
git -C "$ROOT" "${GIT_HTTPS[@]}" fetch -q "https://github.com/$REPO.git" main
git -C "$ROOT" worktree add -q --detach "$WT" FETCH_HEAD
cd "$WT"
MAIN_SHA=$(git rev-parse --short HEAD)
echo "  $(git log --oneline -1 | cut -c1-100)"

say "installing packages in the worktree (its own node_modules)"
npm ci --no-audit --no-fund --prefer-offline >"$WT/.box-npm-ci.log" 2>&1 || die "npm ci failed — see $WT/.box-npm-ci.log"

say "module mains ahead of their pins"
ahead_ids=()
while IFS=' ' read -r id repo ver; do
  n=$(gh api "repos/$repo/compare/v$ver...main" --jq .ahead_by) || die "could not compare $repo v$ver...main"
  if [ "$n" -gt 0 ]; then
    rm -rf "modules/$id" && mkdir -p "modules/$id"
    gh api "repos/$repo/tarball/main" | tar -xzf - -C "modules/$id" --strip-components=1 || die "could not fetch $repo main"
    ahead_ids+=("$id")
    echo "  $id: main is $n commit(s) past v$ver"
  fi
done < <(node -e 'for (const [id, v] of Object.entries(require("./modules.lock.json"))) console.log(id, v.repo, v.version)')
# Official modules with no signed release yet (modules.next.json): their main, always.
while IFS=' ' read -r id repo; do
  [ -n "$id" ] || continue
  rm -rf "modules/$id" && mkdir -p "modules/$id"
  gh api "repos/$repo/tarball/main" | tar -xzf - -C "modules/$id" --strip-components=1 || die "could not fetch $repo main"
  ahead_ids+=("$id")
  echo "  $id: not released yet, building its main"
done < <(node -e 'for (const [id, repo] of Object.entries(require("./modules.next.json"))) console.log(id, repo)')
echo '{}' >modules.next.json
if [ ${#ahead_ids[@]} -gt 0 ]; then
  node -e 'const fs=require("fs");const l=require("./modules.lock.json");for(const id of process.argv.slice(1)) delete l[id];fs.writeFileSync("modules.lock.json",JSON.stringify(l,null,2)+"\n")' "${ahead_ids[@]}"
  git add -A
  git -c user.name=box -c user.email=box@localhost commit -qm "LOCAL BOX BUILD ONLY (never push): module mains ${ahead_ids[*]}"
else
  echo "  none — every module runs its pinned release"
fi

say "module host surface"
# release.sh refuses a stale surface. When another session pushed a change without
# regenerating it, the box still builds (regenerated here, box-only) and says so loudly.
npx svelte-kit sync >/dev/null 2>&1 || true
npx paraglide-js compile --project ./project.inlang --outdir ./src/lib/paraglide >/dev/null 2>&1 || die "paraglide compile failed"
node scripts/module-build/surface.mjs >/dev/null || die "surface generation failed"
if ! git diff --quiet -- contracts/host-surface.lock.json contracts/host-surface.compatible.json src/lib/module-host/surface.generated.ts; then
  git add contracts/host-surface.lock.json contracts/host-surface.compatible.json src/lib/module-host/surface.generated.ts
  git -c user.name=box -c user.email=box@localhost commit -qm "LOCAL BOX BUILD ONLY (never push): host surface regenerated"
  echo "  ⚠ GitHub main's host surface is stale — regenerated for this build only; push the regeneration to main"
else
  echo "  up to date"
fi

say "building the release ($ARCH)"
bash scripts/release.sh "$ARCH" >"$WT/.box-release.log" 2>&1 || { tail -30 "$WT/.box-release.log"; die "release build failed — see $WT/.box-release.log"; }

DIR="/var/lib/ee-local-release-$NAME"
UNIT="ee-upgrade-$NAME"
say "installing on $BOX ($DIR)"
# Docker Desktop resets its VM's UDP buffers on restart; calls (LiveKit) need them raised.
docker run --rm --privileged --net=host --platform "linux/$ARCH" --entrypoint sh "$BOX" -c \
  'for k in rmem_max wmem_max; do f=/proc/sys/net/core/$k; [ "$(cat $f)" -ge 5000000 ] || echo 5000000 > $f; done' >/dev/null
docker exec "$BOX" mkdir -p "$DIR"
docker cp "dist/release/." "$BOX:$DIR/" >/dev/null
# Another session's upgrade only watches an older build; stopping it ends the watch,
# never the live release (ee has no signal handler). This build contains its work.
for u in $(docker exec "$BOX" sh -c "systemctl list-units --type=service --state=active --no-legend 'ee-upgrade-*' | awk '{print \$1}'"); do
  echo "  stopping $u (an older build's watch)"
  docker exec "$BOX" systemctl stop "$u"
done
docker exec "$BOX" systemd-run --quiet --unit="$UNIT" /usr/local/bin/ee upgrade --from "$DIR"

LOG() { docker exec "$BOX" journalctl -u "$UNIT" --no-pager -o cat -n 60; }
for _ in $(seq 1 300); do
  out=$(LOG)
  if grep -q "is live" <<<"$out"; then grep "is live" <<<"$out" | tail -1; break; fi
  if grep -qiE "rolled back|✗|error:" <<<"$out" || ! docker exec "$BOX" systemctl is-active --quiet "$UNIT"; then
    tail -20 <<<"$out"; die "the upgrade did not go live"
  fi
  sleep 3
done
grep -q "is live" <<<"$(LOG)" || die "the upgrade did not go live within 15 minutes"

say "signed-in screenshots"
node "$ROOT/scripts/box-shots.mjs" "$WT/.box-shots"
echo
echo "✓ os.ee.localhost runs GitHub main $MAIN_SHA${ahead_ids:+ + module mains: ${ahead_ids[*]}}"
echo "  screenshots: $WT/.box-shots"
