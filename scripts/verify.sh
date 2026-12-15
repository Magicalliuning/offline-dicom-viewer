#!/usr/bin/env bash
set -euo pipefail
if [[ "$#" != 1 || "$1" != "--local-only" ]]; then
  printf '%s\n' "Usage: ./scripts/verify.sh --local-only" >&2
  exit 2
fi
cd "$(dirname "$0")/.."
export npm_config_offline=true
# Chrome uses a Unix domain socket whose path must fit in sockaddr_un.
scratch="$(mktemp -d /tmp/odv.XXXXXXXX)"
trap 'case "$scratch" in /tmp/odv.????????) rm -rf -- "$scratch" ;; esac' EXIT
export TMPDIR="$scratch"
./node_modules/.bin/tsc -p .
node --experimental-strip-types scripts/build.ts
for test in release append editing reformat shell viewer; do
  node --experimental-strip-types "tests/$test.ts"
done
printf '%s\n' 'PASS ./scripts/verify.sh --local-only'
