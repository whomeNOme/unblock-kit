# Site Unblock

A Chromium extension that sends selected domains through a SOCKS5 or HTTP proxy. The extension chooses the route; Tor, SSH, or the included DNS-over-HTTPS (DoH) helper supplies the proxy. The extension does not start the proxy for you.

## Platform support

| Component | Where it runs | Requirements |
| --- | --- | --- |
| Browser extension | Desktop Brave, Chrome, Chromium, or Edge on Linux, macOS, or Windows | Chromium 120 or newer; browser policy must allow unpacked extensions and proxy changes |
| Tor launcher and check | Linux or macOS | Bash, `tor`; `curl` and `jq` for the check |
| SSH tunnel | Linux, macOS, or Windows | OpenSSH client and an SSH server you can use |
| DoH helper | Linux, macOS, or Windows | Node.js 22.1 or newer; no npm packages |
| Network diagnostic | Linux | Bash, curl, OpenSSL, Python 3, `getent`, `awk`, and `timeout` |

Firefox, Safari, and mobile browsers are not supported. No Tor or transport executables are bundled.

## Install the extension

```sh
git clone https://github.com/whomeNOme/unblock-kit.git
cd unblock-kit
```

Or download and extract **Code → Download ZIP** from GitHub. Keep the extracted folder; the browser loads the extension in place.

1. Open `brave://extensions`, `chrome://extensions`, or `edge://extensions` in your browser.
2. Turn on **Developer mode**, click **Load unpacked**, and select the `extension` subfolder (the one containing `manifest.json`).
3. Start one of the proxies below. Open Site Unblock, choose its preset or enter its address, and add one domain per line. The list starts empty. **+ current site** adds the active tab's hostname.
4. Press **Enable**, then reload the site. **Save** updates your settings without turning routing on or off.

A domain matches itself and all its subdomains; it does not match unrelated domains with a similar ending. Third-party resources follow their own domain rules, so add the site's CDN domains if needed. **Route all websites through the proxy** does not need a domain list. **Disable** removes this extension's routing and lets the browser's other proxy settings take effect. Disable routing before stopping your proxy if you want to resume normal browsing.

## Choose a proxy

### Tor (SOCKS5, port 9050)

Install Tor using the [Tor Project's platform instructions](https://support.torproject.org/little-t-tor/getting-started/installing/). For example:

```sh
# Arch Linux
sudo pacman -Syu tor curl jq
# macOS with Homebrew
brew install tor jq
```

On Debian and Ubuntu, follow the Tor Project's repository setup before installing `tor`; on Windows, use the [Tor Expert Bundle](https://www.torproject.org/download/tor/) and run `tor.exe` with `SocksPort 127.0.0.1:9050` in its `torrc`. The Bash launcher is not required on Windows. If an existing Tor service already listens on `127.0.0.1:9050`, use that service rather than starting a second copy.

```sh
bash tools/start-tor.sh
# In another terminal, once the first says “Bootstrapped 100%”:
bash tools/check-tor.sh
```

Select the **Tor** preset. The check goes through SOCKS5 and exits successfully only if the Tor Project reports `IsTor: true`. Keep the launcher running while browsing; press **Ctrl+C** in that terminal to stop it. The launcher stores Tor state under `${XDG_DATA_HOME:-$HOME/.local/share}/site-unblock/tor/data` and does not edit the system `torrc`.

If direct Tor connections cannot bootstrap, follow the [official bridge and transport instructions](https://support.torproject.org/little-t-tor/circumvention/using-bridges/) to create a local `torrc` with an installed transport and bridges. Use absolute paths for transport executables. Pass that file to the launcher:

```sh
bash tools/start-tor.sh "$HOME/tor-bridges.torrc"
```

Keep your bridge configuration out of the project. No bridge or Tor exit is guaranteed to work on every network or site.

### SSH (SOCKS5, port 1080)

```sh
ssh -N -o ExitOnForwardFailure=yes -D 127.0.0.1:1080 user@your-server
```

Replace `user@your-server` with your own SSH login and select **SSH tunnel**. The remote server makes the site connections. Keep SSH running in the terminal; stop it with **Ctrl+C**. If SSH is unavailable on Windows, install the OpenSSH Client optional feature.

### DNS over HTTPS (HTTP proxy, port 8898)

```sh
node tools/doh-proxy.mjs
# In another terminal:
curl http://127.0.0.1:8898/health
```

Select **DoH proxy**. `/health` confirms the helper is listening; it does not test DNS or site access. The helper sends destination names to Cloudflare and tries Google if needed. It does not fall back to system DNS for destination lookups, although it still needs to resolve and reach the DoH providers themselves. Site connections still go out from your own computer; this won't change your public IP, hide TLS server names, or fix IP/TLS filtering. Stop it with **Ctrl+C**. If `8898` is in use, run `node tools/doh-proxy.mjs --port 8899` and change the port in the extension. The helper only listens on IPv4 loopback.

## Troubleshooting

- **ON but nothing loads:** ON means the browser accepted the routing settings, not that the proxy is running. Check the proxy terminal, host, and port. Requests selected for the proxy do not fall back to `DIRECT` if the proxy is down.
- **INACTIVE or a proxy-control error:** A browser policy or another extension can take priority. Close or disable conflicting proxy extensions or use a separate browser profile.
- **Only the main page loads:** Add the hostnames of failed requests shown in the browser's Network panel, or try all-sites routing. The popup's **Reachability test** checks HTTPS responses from up to four saved domains; it does not prove a page loaded or identify the network exit.
- **The site rejects the connection:** Some services block proxy exits or enforce region or account restrictions. A working tunnel does not grant access to them.
- **Not sure where it fails?** On Linux run `bash diagnose.sh example.com` with the actual hostname. It compares system DNS and DoH, then tries IPv4 TCP, TLS, and HTTPS directly. A difference is a diagnostic clue, not proof of filtering.

## Privacy and scope

Site Unblock is a browser proxy router, not a VPN or a substitute for Tor Browser. Browser proxy exceptions (including Chromium's loopback bypass), traffic outside the regular browser profile, and other apps are not covered. Tor Browser applies additional protections against tracking and fingerprinting that this extension does not provide. A proxy or exit can see destinations and unencrypted HTTP traffic; HTTPS remains between your browser and the site when certificate verification succeeds. Use a proxy you trust.
