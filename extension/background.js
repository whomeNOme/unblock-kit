const KEY = 'site_unblock_settings_v1';
const DEFAULTS = {
  enabled: false,
  allSites: false,
  type: 'SOCKS5',
  host: '127.0.0.1',
  port: 9050,
  domains: []
};
const proxy = chrome.proxy.settings;
const scope = 'regular_only';
const ownsProxy = details => details.levelOfControl === 'controlled_by_this_extension';

function cleanDomain (value) {
  const domain = String(value).trim().toLowerCase()
    .replace(/^https?:\/\//, '').split(/[/?#]/)[0]
    .replace(/:\d+$/, '').replace(/^\*\./, '').replace(/\.$/, '');
  const labels = domain.split('.');
  if (domain.length > 253 || !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    return '';
  }
  return domain;
}

function buildPac (settings) {
  const endpoint = JSON.stringify(`${settings.type} ${settings.host}:${settings.port}`);
  if (settings.allSites) return `function FindProxyForURL(url, host) { return ${endpoint}; }`;
  return `function FindProxyForURL(url, host) {
  host = host.toLowerCase().replace(/\\.$/, '');
  var domains = ${JSON.stringify(settings.domains)};
  for (var i = 0; i < domains.length; i++) {
    var domain = domains[i];
    if (host === domain || dnsDomainIs(host, '.' + domain)) return ${endpoint};
  }
  return 'DIRECT';
}`;
}

async function getSettings () {
  const stored = await chrome.storage.local.get(KEY);
  return { ...DEFAULTS, ...stored[KEY] };
}

function validateSettings (input) {
  const { enabled, allSites, type, port } = input;
  const host = input.host;
  const validHost = /^\[[a-f0-9:.]+\]$/i.test(host) ||
    (/^[a-z0-9.-]+$/i.test(host) && cleanDomain(host));
  try {
    if (!validHost) throw new Error();
    new URL(`http://${host}/`);
  } catch {
    throw new Error('Enter a proxy hostname or an IP address (in brackets for IPv6).');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Enter a whole-number proxy port from 1 to 65535.');
  }
  if (type !== 'SOCKS5' && type !== 'PROXY') throw new Error('Choose a proxy type.');
  const domains = [...new Set(input.domains.map(value => {
    const domain = cleanDomain(value);
    if (!domain) throw new Error(`Not a valid domain: ${value}`);
    return domain;
  }))];
  if (enabled && !allSites && !domains.length) throw new Error('Add a domain or select all-sites routing.');
  return { enabled, allSites, type, host, port, domains };
}

async function apply (settings) {
  if (!settings.enabled) {
    await proxy.clear({ scope });
    return;
  }
  const details = await proxy.get({});
  const conflict = 'Browser policy or another extension controls the proxy settings.';
  if (!ownsProxy(details) && details.levelOfControl !== 'controllable_by_this_extension') {
    throw new Error(conflict);
  }
  await proxy.set({
    scope,
    value: { mode: 'pac_script', pacScript: { data: buildPac(settings), mandatory: true } }
  });
  if (!ownsProxy(await proxy.get({}))) throw new Error(conflict);
}

async function initialize () {
  try {
    // Older versions also applied to incognito. Remove the inherited setting on upgrade.
    await proxy.clear({ scope: 'regular' });
    await apply(await getSettings());
  } catch (err) {
    console.error('Could not restore the saved proxy:', err);
  }
  await updateBadge(await proxy.get({}));
}

async function updateBadge (details) {
  const active = ownsProxy(details);
  if (active) await chrome.action.setBadgeBackgroundColor({ color: '#208744' });
  await chrome.action.setBadgeText({ text: active ? 'ON' : '' });
}

proxy.onChange.addListener(details => {
  if (!details.incognitoSpecific) updateBadge(details).catch(console.error);
});
chrome.runtime.onInstalled.addListener(() => { initialize().catch(console.error); });

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    let settings = await getSettings();
    if (msg.type === 'disable') {
      settings.enabled = false;
      await apply(settings);
      await chrome.storage.local.set({ [KEY]: settings });
    } else if (msg.type === 'save') {
      settings = validateSettings(msg.settings);
      await apply(settings);
      await chrome.storage.local.set({ [KEY]: settings });
    } else if (msg.type !== 'getState') {
      throw new Error('Unknown request.');
    }
    return { settings, active: ownsProxy(await proxy.get({})) };
  })().then(reply, err => reply({ error: err.message }));
  return true;
});
