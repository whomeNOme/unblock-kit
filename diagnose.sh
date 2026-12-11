#!/usr/bin/env bash
# Compare DNS, TCP, TLS, and HTTP results over IPv4. Does not use a proxy.
set -u

if (( $# == 0 )); then
  echo 'Usage: bash diagnose.sh example.com [another.example ...]' >&2
  exit 2
fi
for tool in curl getent python3 timeout openssl; do
  if ! command -v "$tool" >/dev/null; then
    printf 'Missing required command: %s\n' "$tool" >&2
    exit 2
  fi
done
for domain in "$@"; do
  if [[ ! "$domain" =~ ^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.?$ ]]; then
    printf 'Enter a hostname, not a URL or port: %s\n' "$domain" >&2
    exit 2
  fi
done

DOH_URL='https://cloudflare-dns.com/dns-query'

# Ignore environment proxies and ~/.curlrc so the direct/forced-IP test isolates DNS.
direct_curl () {
  curl --disable --noproxy '*' "$@"
}

doh_ip () {
  direct_curl --fail --silent --max-time 5 -H 'accept: application/dns-json' \
    "$DOH_URL?name=$1&type=A" |
    python3 -c 'import ipaddress, json, sys
try:
    data = json.load(sys.stdin)
    if data.get("Status") == 0:
        for answer in data.get("Answer", []):
            if answer.get("type") == 1:
                print(ipaddress.IPv4Address(answer["data"]))
                break
except (KeyError, ValueError):
    pass'
}

http_code () {
  direct_curl --ipv4 --connect-timeout 4 --max-time 8 --silent --output /dev/null \
    --write-out '%{http_code}' "$@"
}

for domain in "$@"; do
  domain=${domain%.}
  printf '\n=== %s ===\n' "$domain"
  system=$(timeout 5 getent ahostsv4 "$domain" | awk 'NR==1 { print $1 }')
  doh=$(doh_ip "$domain")
  printf 'System DNS: %s\nDoH DNS:    %s\n' "${system:-no IPv4 result}" "${doh:-no IPv4 result}"

  ip=${doh:-$system}
  if [[ -z "$ip" ]]; then
    echo 'No IPv4 address to test. DNS may be unavailable, or the host may be IPv6-only.'
    continue
  fi
  # Pass the address as data; $1 expands in the child Bash.
  # shellcheck disable=SC2016
  if timeout 4 bash -c 'exec 3<>"/dev/tcp/$1/443"' _ "$ip" 2>/dev/null; then
    printf 'TCP %s:443 succeeded.\n' "$ip"
    if tls=$(timeout 5 openssl s_client -connect "$ip:443" -servername "$domain" \
        -verify_hostname "$domain" -verify_return_error -brief </dev/null 2>&1); then
      echo 'TLS handshake and certificate verification succeeded.'
    elif [[ "$tls" == *'verify error'* || "$tls" == *'certificate verify failed'* ]]; then
      echo 'TLS certificate verification failed.'
    else
      echo 'TLS handshake did not complete.'
    fi
  else
    printf 'TCP %s:443 failed or timed out.\n' "$ip"
  fi

  normal=$(http_code "https://$domain/")
  forced=$(http_code --resolve "$domain:443:$ip" "https://$domain/")
  printf 'HTTP status (normal / forced IP): %s / %s (000 = no response)\n' "$normal" "$forced"
  if [[ "$normal" == 000 && "$forced" != 000 && -n "$doh" && "$doh" != "$system" ]]; then
    echo 'Only the DoH address responded. Check system DNS; the difference alone does not prove filtering.'
  elif [[ "$normal" == 403 || "$normal" == 451 || "$forced" == 403 || "$forced" == 451 ]]; then
    echo 'The server responded but refused access. Check sign-in, site policy, or region restrictions.'
  elif [[ "$normal" != 000 || "$forced" != 000 ]]; then
    echo 'The host returned an HTTP response; the status may still indicate a redirect or error.'
  else
    echo 'Neither HTTPS request returned a status. Check the TCP and TLS results above.'
  fi
done
