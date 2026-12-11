#!/usr/bin/env node
// A loopback HTTP proxy that resolves destination names over HTTPS.
import http from 'node:http';
import net from 'node:net';

const args = process.argv.slice(2);
const port = args.length ? Number(args[1]) : 8898;
if ((args.length && (args.length !== 2 || args[0] !== '--port' || !/^\d+$/.test(args[1]))) ||
    !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Usage: node tools/doh-proxy.mjs [--port 1-65535]');
  process.exit(2);
}

const bindHost = '127.0.0.1';
const resolvers = ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve'];
const cache = new Map();

async function resolveHost (host) {
  if (net.isIP(host)) return host;
  const cached = cache.get(host);
  if (cached && cached.expires > Date.now()) return cached.address;
  cache.delete(host);

  for (const [type, family] of [[1, 4], [28, 6]]) {
    for (const base of resolvers) {
      try {
        const url = new URL(base);
        url.search = new URLSearchParams({ name: host, type });
        const response = await fetch(url, {
          headers: { accept: 'application/dns-json' },
          signal: AbortSignal.timeout(4000)
        });
        if (!response.ok) {
          await response.body?.cancel();
          continue;
        }
        const data = await response.json();
        const answer = data.Answer?.find(record => record.type === type && net.isIP(record.data) === family);
        if (data.Status !== 0 || !answer) continue;
        if (answer.TTL > 0) {
          if (cache.size >= 1024) cache.delete(cache.keys().next().value);
          cache.set(host, { address: answer.data, expires: Date.now() + Math.min(answer.TTL, 300) * 1000 });
        }
        return answer.data;
      } catch { /* Try the other resolver. */ }
    }
  }
  throw new Error('DoH lookup failed');
}

function endHttp (res, status, text) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function endToEndHeaders (headers) {
  const omit = new Set([
    'connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate',
    'te', 'trailer', 'transfer-encoding', 'upgrade',
    ...(headers.connection || '').toLowerCase().split(',').map(name => name.trim())
  ]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !omit.has(name)));
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, resolver: 'doh', port }));
    return;
  }
  const target = URL.parse(req.url);
  if (!target || target.protocol !== 'http:' || target.username || target.password) {
    endHttp(res, 400, 'Send an absolute HTTP URL or use CONNECT for HTTPS.');
    return;
  }
  try {
    const address = await resolveHost(target.hostname.replace(/^\[|\]$/g, ''));
    if (res.destroyed) return;
    const upstream = http.request({
      host: address,
      port: target.port || 80,
      method: req.method,
      path: target.pathname + target.search,
      headers: { ...endToEndHeaders(req.headers), host: target.host },
      timeout: 15000
    }, response => {
      res.writeHead(response.statusCode, endToEndHeaders(response.headers));
      response.on('error', () => res.destroy());
      response.pipe(res);
    });
    upstream.on('timeout', () => upstream.destroy(new Error('Upstream request timed out')));
    upstream.on('error', () => {
      if (res.destroyed) return;
      if (res.headersSent) res.destroy();
      else endHttp(res, 502, 'Upstream request failed.');
    });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  } catch {
    if (!res.destroyed) endHttp(res, 502, 'DoH lookup failed.');
  }
});

server.on('connect', async (req, client, head) => {
  client.on('error', () => client.destroy());
  const authority = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+):(\d+)$/i.exec(req.url);
  const targetPort = Number(authority?.[2]);
  const host = authority?.[1].replace(/^\[|\]$/g, '');
  if (!authority || targetPort < 1 || targetPort > 65535 || (authority[1].startsWith('[') && net.isIP(host) !== 6)) {
    client.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return;
  }
  client.pause();
  const fail = () => client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
  try {
    const address = await resolveHost(host);
    if (client.destroyed) return;
    const upstream = net.connect({ host: address, port: targetPort, timeout: 15000 });
    let established = false;
    upstream.once('timeout', () => upstream.destroy(new Error('Upstream connection timed out')));
    client.once('close', () => upstream.destroy());
    upstream.once('connect', () => {
      established = true;
      upstream.setTimeout(0);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => {
      if (established) client.destroy();
      else fail();
    });
  } catch {
    if (!client.destroyed) fail();
  }
});

server.on('error', err => {
  console.error(`Could not listen on ${bindHost}:${port}: ${err.message}`);
  process.exitCode = 1;
});
server.listen(port, bindHost, () => console.log(`DoH proxy listening on http://${bindHost}:${port}`));
