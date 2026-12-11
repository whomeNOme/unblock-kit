#!/usr/bin/env bash
set -euo pipefail
echo "Checking SOCKS5 127.0.0.1:9050…" >&2
curl --disable --noproxy '' --fail --silent --show-error --max-time 20 \
  --socks5-hostname 127.0.0.1:9050 https://check.torproject.org/api/ip |
  jq -e 'if .IsTor == true then . else error("The proxy did not exit through Tor") end'
