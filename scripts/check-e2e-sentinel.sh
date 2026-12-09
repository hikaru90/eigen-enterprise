#!/usr/bin/env bash
# Release guard (plan/gate-e2e-built-server.md §1): an e2e harness build must never be packaged.
# Fails loud if the e2e sentinel string appears anywhere under the given directory.
set -euo pipefail
dir="${1:?usage: check-e2e-sentinel.sh <build dir>}"
[ -d "$dir" ] || { echo "check-e2e-sentinel: '$dir' is not a directory" >&2; exit 2; }
if hits="$(grep -rlF 'ee-e2e-harness-build' "$dir")"; then
  echo "check-e2e-sentinel: '$dir' is an e2e harness build (EE_BUILD_MODE=e2e); refusing to release. Files:" >&2
  echo "$hits" >&2
  exit 1
fi
