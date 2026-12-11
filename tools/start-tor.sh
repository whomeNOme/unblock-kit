#!/usr/bin/env bash
set -euo pipefail

if (( $# > 1 )); then
  echo "Usage: bash tools/start-tor.sh [path/to/torrc]" >&2
  exit 2
fi
if ! command -v tor >/dev/null; then
  echo "Tor is not installed or is not on PATH. See the Tor setup in README.md." >&2
  exit 1
fi

config=${1:-/dev/null}
if [[ ! -r "$config" ]]; then
  printf 'Cannot read Tor configuration: %s\n' "$config" >&2
  exit 1
fi

data="${XDG_DATA_HOME:-$HOME/.local/share}/site-unblock/tor/data"
umask 077
mkdir -p -- "$data"

printf '%s\n' 'Starting Tor on SOCKS5 127.0.0.1:9050. Wait for “Bootstrapped 100%”; press Ctrl+C to stop.'
exec tor -f "$config" --SocksPort 127.0.0.1:9050 --DataDirectory "$data" \
  --RunAsDaemon 0 --Log 'notice stdout'
