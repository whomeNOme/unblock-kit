const $ = selector => document.querySelector(selector);
let state;

function toast (text, error = false) {
  const message = $('#toast');
  message.textContent = text;
  message.classList.toggle('error', error);
  message.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { message.hidden = true; }, 6500);
}

async function send (message) {
  const response = await chrome.runtime.sendMessage(message);
  if (response.error) throw new Error(response.error);
  return response;
}

function formSettings (enabled) {
  return {
    enabled,
    allSites: $('#all-sites').checked,
    type: $('#type').value,
    host: $('#host').value.trim(),
    port: Number($('#port').value),
    domains: $('#domains').value.split(/\s+/).filter(Boolean)
  };
}

function render (next) {
  state = next;
  const { settings, active } = state;
  const { enabled, allSites, type, host, port, domains } = settings;
  $('#type').value = type;
  $('#host').value = host;
  $('#port').value = port;
  $('#domains').value = domains.join('\n');
  $('#all-sites').checked = allSites;

  const pill = $('#status-pill');
  pill.textContent = active ? 'ON' : enabled ? 'INACTIVE' : 'OFF';
  pill.classList.toggle('on', active);
  pill.classList.toggle('off', !active);
  const endpoint = `${type === 'SOCKS5' ? 'SOCKS5' : 'HTTP'} ${host}:${port}`;
  $('#proxy-hint').textContent = active
    ? (allSites ? `Website requests use ${endpoint}.` : `Listed domains use ${endpoint}. Other sites go direct.`)
    : enabled ? 'Saved routing is inactive. Check browser policy or other proxy extensions, then retry.'
      : 'Start a local proxy first. Tor/SSH use SOCKS5; the DoH helper uses HTTP.';
  $('#test-panel').hidden = !active || !domains.length;
  $('#test-results').replaceChildren();
}

const PRESETS = {
  tor: ['SOCKS5', 9050, 'bash tools/start-tor.sh'],
  ssh: ['SOCKS5', 1080, 'ssh -N -D 127.0.0.1:1080 user@your-server'],
  doh: ['PROXY', 8898, 'node tools/doh-proxy.mjs']
};

function preset (kind) {
  const [type, port, command] = PRESETS[kind];
  $('#type').value = type;
  $('#host').value = '127.0.0.1';
  $('#port').value = port;
  toast(`Start the proxy with ${command}, then press Enable.`);
}

async function save (enabled) {
  render(await send({ type: 'save', settings: formSettings(enabled) }));
  toast(state.active ? 'Proxy settings applied.' : 'Settings saved. Routing is off.');
}

async function disable () {
  render(await send({ type: 'disable' }));
  toast('Routing disabled. The browser’s other proxy settings apply.');
}

async function addCurrent () {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !/^https?:/i.test(tab.url)) throw new Error('The active tab is not a website.');
  const host = new URL(tab.url).hostname;
  if (host.startsWith('[')) throw new Error('Enter a domain rather than an IPv6 address.');
  const area = $('#domains');
  const lines = area.value.split(/\s+/).filter(Boolean);
  if (!lines.includes(host)) lines.push(host);
  area.value = lines.join('\n');
  toast(`Added ${host}. Press Enable or Save to apply.`);
}

async function testSites () {
  const current = await send({ type: 'getState' });
  if (!current.active) {
    render(current);
    throw new Error('Enable the proxy first.');
  }
  const wrap = $('#test-results');
  wrap.replaceChildren();
  await Promise.all(current.settings.domains.slice(0, 4).map(async domain => {
    const row = document.createElement('div');
    row.className = 'test-row';
    const name = document.createElement('span');
    name.textContent = domain;
    const status = document.createElement('b');
    status.textContent = 'checking…';
    row.append(name, status);
    wrap.append(row);
    try {
      await fetch(`https://${domain}/`, {
        mode: 'no-cors',
        cache: 'no-store',
        redirect: 'manual',
        signal: AbortSignal.timeout(30000)
      });
      status.textContent = 'responded';
      status.className = 'ok';
    } catch (err) {
      status.textContent = err.name === 'TimeoutError' ? 'timeout' : 'failed';
      status.className = 'bad';
    }
  }));
}

function bind () {
  for (const button of document.querySelectorAll('[data-preset]')) {
    button.addEventListener('click', () => preset(button.dataset.preset));
  }
  const actions = {
    enable: () => save(true),
    disable,
    save: () => save(state.settings.enabled),
    'add-current': addCurrent,
    test: testSites
  };
  const buttons = [...document.querySelectorAll('button')];
  for (const [id, run] of Object.entries(actions)) {
    $(`#${id}`).addEventListener('click', async () => {
      for (const button of buttons) button.disabled = true;
      try {
        await run();
      } catch (err) {
        toast(err.message, true);
      } finally {
        for (const button of buttons) button.disabled = false;
      }
    });
  }
}

try {
  render(await send({ type: 'getState' }));
  bind();
} catch (err) {
  toast(`Could not read settings: ${err.message}`, true);
}
