const SERVICE_DEFAULT = 'https://tugaiptv-portal.tugaiptv.workers.dev';
const $ = selector => document.querySelector(selector);
const app = $('#app');
const state = {
  settings: {}, route: 'home', playlists: [], active: null,
  liveCategories: [], liveChannels: [], selectedCategory: 'Todas', selectedChannel: null,
  epg: [], movies: [], movieCategories: [], selectedMovieCategory: 'Todos',
  series: [], seriesCategories: [], selectedSeriesCategory: 'Todos',
  catchupChannels: [], catchupCategories: [], selectedCatchupCategory: 'Todos',
  selectedCatchupChannel: null, catchupPrograms: [], playback: null,
  previewPlayer: null, playerEngine: null, hlsEngine: null, lastModal: null,
  // Live TV Android parity
  liveFilteredChannels: [], liveRenderedCount: 0, liveLoading: false,
  liveChannelLoadError: '', liveShowingGuide: false, liveEpgProgrammes: [],
  liveEpgLoading: false, liveEpgError: '', liveEpgRequest: null,
  CHANNEL_PAGE_SIZE: 120,
};

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));
const enc = value => encodeURIComponent(String(value ?? ''));
const activePlaylist = () => state.playlists.find(item => item.id === state.settings.activeId) || null;

function parseJson(text) {
  try { return JSON.parse(text); } catch { throw new Error('O servidor devolveu dados inválidos.'); }
}

async function sendRequest(url, options) {
  try {
    return await window.tuga.request(url, options);
  } catch {
    throw new Error('Não foi possível contactar o servidor. Confirma o endereço e a ligação à Internet.');
  }
}

async function requestJson(url, options = {}) {
  const response = await sendRequest(url, options);
  const data = parseJson(response.text);
  if (!response.ok) throw Object.assign(new Error(data.error || `Erro HTTP ${response.status}`), { status: response.status });
  return data;
}

async function requestText(url, options = {}) {
  const response = await sendRequest(url, options);
  if (!response.ok) throw new Error(`O servidor respondeu com erro HTTP ${response.status}.`);
  return response.text;
}

function xtreamSource(playlist = activePlaylist()) {
  if (!playlist) throw new Error('Adiciona ou ativa uma lista primeiro.');
  if (playlist.server && playlist.username && playlist.password) {
    return { server: playlist.server.replace(/\/+$/, ''), username: playlist.username, password: playlist.password };
  }
  if (playlist.url) {
    const url = new URL(playlist.url);
    const username = url.searchParams.get('username');
    const password = url.searchParams.get('password');
    const format = (url.searchParams.get('type') || '').toLowerCase();
    if (username && password && ['m3u_plus', 'm3u'].includes(format)) {
      const suffix = url.pathname.replace(/\/get\.php$/i, '').replace(/\/+$/, '');
      return { server: `${url.origin}${suffix}`, username, password };
    }
  }
  return null;
}

function apiBase(source) {
  return `${source.server}/player_api.php?username=${enc(source.username)}&password=${enc(source.password)}`;
}

async function xtreamAction(action, params = {}, playlist = activePlaylist()) {
  const source = xtreamSource(playlist);
  if (!source) throw new Error('Esta função precisa de uma lista Xtream Codes.');
  const query = new URLSearchParams({ action, ...params });
  return requestJson(`${apiBase(source)}&${query.toString()}`, { timeout: 90000 });
}

function m3uAttributes(line) {
  const result = {};
  const pattern = /([\w-]+)="([^"]*)"/g;
  let match;
  while ((match = pattern.exec(line))) result[match[1].toLowerCase()] = match[2];
  return result;
}

function parseM3u(text) {
  const entries = [];
  let current = null;
  let epgUrl = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXTM3U')) {
      const attrs = m3uAttributes(line);
      epgUrl = attrs['url-tvg'] || attrs['x-tvg-url'] || attrs['tvg-url'] || '';
    } else if (line.startsWith('#EXTINF:')) {
      const comma = line.indexOf(',');
      const attrs = m3uAttributes(line);
      current = {
        title: comma >= 0 ? line.slice(comma + 1).trim() : (attrs['tvg-name'] || 'Canal'),
        category: attrs['group-title'] || 'Outros',
        logo: attrs['tvg-logo'] || '',
        epgId: attrs['tvg-id'] || '',
        catchupDays: parseInt(attrs['catchup-days'] || attrs['archive-days'] || '0', 10) || 0,
        hasArchive: Boolean(attrs.catchup && attrs.catchup !== 'disabled'),
      };
    } else if (line.startsWith('#EXTVLCOPT:') && current) {
      const opt = line.slice('#EXTVLCOPT:'.length);
      const ix = opt.indexOf(':');
      if (ix > 0) {
        current.headers ||= {};
        const key = opt.slice(0, ix).replace(/^http-/, '').toLowerCase();
        if (key === 'user-agent') current.headers['User-Agent'] = opt.slice(ix + 1);
        if (key === 'referrer') current.headers.Referer = opt.slice(ix + 1);
      }
    } else if (!line.startsWith('#') && current && /^https?:\/\//i.test(line)) {
      const categoryLower = current.category.toLowerCase();
      const urlLower = line.toLowerCase();
      let kind = 'live';
      if (categoryLower.includes('series') || categoryLower.includes('série') || urlLower.includes('/series/')) kind = 'series';
      else if (categoryLower.includes('movie') || categoryLower.includes('filme') || categoryLower.includes('vod') || urlLower.includes('/movie/')) kind = 'movie';
      entries.push({ ...current, url: line, kind });
      current = null;
    }
  }
  return { entries, epgUrl };
}

function decodeEpg(value) {
  if (!value) return '';
  const text = String(value).trim();
  if (text.length < 8 || !/^[A-Za-z0-9+/=\r\n]+$/.test(text)) return text;
  try {
    const decoded = atob(text.replace(/\s/g, ''));
    const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
    const result = new TextDecoder().decode(bytes).trim();
    return result && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(result) ? result : text;
  } catch { return text; }
}

function getEpoch(item, epochKey, dateKey) {
  const direct = Number(item[epochKey]);
  if (Number.isFinite(direct) && direct > 0) return direct < 10000000000 ? direct * 1000 : direct;
  const parsed = Date.parse(item[dateKey] || '');
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatTime(ms, withDate = false) {
  if (!ms) return '--:--';
  return new Intl.DateTimeFormat('pt-PT', withDate
    ? { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }
    : { hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
}

function debounce(action, delay = 150) {
  let timer = 0;
  return () => { clearTimeout(timer); timer = setTimeout(action, delay); };
}

function categoryCounts(items) {
  const map = new Map();
  for (const item of items) map.set(item.category || 'Outros', (map.get(item.category || 'Outros') || 0) + 1);
  return map;
}

function topbar(title, search = '') {
  return `<header class="topbar"><button class="back-button" data-action="home">‹</button><div class="brand"><div class="brand-mark">T</div><span class="page-title">${esc(title)}</span></div>${search ? `<input id="page-search" class="search" placeholder="${esc(search)}">` : ''}<div class="spacer"></div><button class="toolbar-button" data-action="playlists" title="Listas">☷</button><button class="toolbar-button" data-action="pairing" title="Dispositivo">⚙</button></header>`;
}

function shell(title, body, search = '') {
  releasePreview();
  app.innerHTML = `<main class="app-shell">${topbar(title, search)}${body}</main>`;
  app.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => routeAction(button.dataset.action)));
}

function routeAction(action) {
  if (action === 'home') return showHome();
  if (action === 'playlists') return showPlaylists();
  if (action === 'pairing') return showPairing();
}

// Mesmo logótipo que o brandLockup() do Android; embutido para funcionar também no executável.
const BRAND_MARK = '<svg class="brand-tv" viewBox="0 0 256 256" aria-hidden="true"><g fill="none" stroke="#29d59a" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"><path d="M72 79 52 45M184 79l20-34"/><rect x="38" y="80" width="180" height="149" rx="31"/></g><circle cx="49" cy="39" r="13" fill="#29d59a"/><circle cx="207" cy="39" r="13" fill="#f44750"/><path fill="#29d59a" d="m101 119 57 29-57 29z"/><path fill="#f44750" d="m158 148-57 29v-29z"/></svg>';
const brandLockup = (className = '') => `<div class="brand-lockup ${className}" role="img" aria-label="TugaIPTV">${BRAND_MARK}<span><b>Tuga</b><i>IPTV</i></span></div>`;

const icon = body => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  live: icon('<rect x="2.5" y="6.5" width="19" height="13" rx="2.5"/><path d="m8 2.5 4 4 4-4M10 10.2v5.6l4.8-2.8z"/>'),
  movies: icon('<path d="M3 10h18v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10l-.6-3.2a1.5 1.5 0 0 1 1.2-1.7l14.8-2.7a1 1 0 0 1 1.2.8l.5 2.8zM7.6 4.4l2.6 4.2M12.9 3.400l2.6 4.2"/>'),
  series: icon('<rect x="6.5" y="3.5" width="15" height="11.5" rx="2"/><path d="M4 7v9a2 2 0 0 0 2 2h12M2 10v8.500a2 2 0 0 0 2 2h11M12.3 6.900v4.700l4-2.350z"/>'),
  playlists: icon('<path d="M4 6h16M4 12h10M4 18h10M17.5 14v5l3.5-2.500z"/>'),
  catchup: icon('<path d="M3.5 12a8.5 8.5 0 1 0 2.8-6.3L3.5 8M3.5 3.5V8H8M12 7.5V12l3 2"/>'),
  favorites: icon('<path d="M12 20s-7.5-4.6-7.5-10.200A4.3 4.3 0 0 1 12 7.200a4.3 4.3 0 0 1 7.5 2.600C19.5 15.4 12 20 12 20z"/>'),
};

function homeCard(section, title, subtitle, unit) {
  const count = activePlaylist()?.counts?.[section];
  const detail = count ? `${count.toLocaleString('pt-PT')} ${unit}` : subtitle;
  return `<button class="home-card ${section}" data-open="${section}"><span class="home-card-icon">${ICONS[section]}</span><span class="home-card-title">${title}</span><span class="home-card-detail">${detail}</span></button>`;
}

const homeShortcut = (section, title) => `<button class="home-shortcut" data-open="${section}">${ICONS[section]}<span>${title}</span></button>`;

function updateHomeClock() {
  const now = new Date();
  const time = $('#home-time');
  if (!time) return;
  time.textContent = now.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
  $('#home-date').textContent = now.toLocaleDateString('pt-PT');
}

// Estrutura e medidas (dp) do MainActivity.showHomeScreen() do Android.
function showHome() {
  state.route = 'home';
  releasePreview();
  const playlist = activePlaylist();
  app.innerHTML = `<main class="home-page">
    <header class="home-header">${brandLockup()}
      <nav class="home-toolbar">
        <button data-open="notifications">Notificações</button><button data-open="portal">Portal</button><button data-open="update">Atualizar</button><button data-open="settings">Definições</button><button data-open="exit">Sair</button>
        <span class="home-online" title="Online">●</span>
      </nav>
    </header>
    ${licenseBannerHtml('home-license')}
    <section class="home-grid">
      ${homeCard('live', 'TV ao vivo', 'Canais e programação', 'canais')}
      <div class="home-column">
        ${homeCard('movies', 'Filmes', 'Catálogo e pesquisa', 'filmes')}
        ${homeShortcut('playlists', 'Listas de reprodução')}
      </div>
      <div class="home-column">
        ${homeCard('series', 'Séries', 'Temporadas e episódios', 'séries')}
        <div class="home-shortcuts">${homeShortcut('catchup', 'Catch Up')}${homeShortcut('favorites', 'Favoritos')}</div>
      </div>
    </section>
    <footer class="home-footer">
      <div><strong>Lista de reprodução atual: ${esc(playlist?.name || 'Nenhuma')}</strong><span>${playlist ? 'Lista guardada neste dispositivo' : 'Adiciona a tua lista ou sincroniza com o portal'}</span></div>
      <div class="home-clock"><strong id="home-time"></strong><span id="home-date"></span></div>
    </footer>
  </main>`;
  updateHomeClock();
  const open = {
    live: showLive,
    movies: () => showCatalog('Filmes'),
    series: () => showCatalog('Séries'),
    playlists: showPlaylists,
    catchup: showCatchup,
    favorites: () => showSaved('favorites'),
    notifications: () => showMessage('Notificações', 'Sem notificações.'),
    portal: showPairing,
    update: showUpdate,
    settings: showSettings,
    exit: () => { if (confirm('Desejas sair da aplicação?')) window.close(); },
  };
  app.querySelectorAll('[data-open]').forEach(button => { button.onclick = () => open[button.dataset.open](); });
}
setInterval(updateHomeClock, 10000);

function showSplash(next) {
  app.innerHTML = `<main class="splash">${brandLockup('large')}<div class="spinner"></div></main>`;
  setTimeout(next, 1500);
}

function showPairing() {
  state.route = 'pairing';
  releasePreview();
  const html = `<section class="content pairing-content">
    <header class="pair-header">
      ${brandLockup()}
      <span class="pair-online" title="Online" aria-label="Online">●</span>
    </header>
    ${licenseBannerHtml('pair-banner')}
    <div class="pair-columns">
      <div class="pair-col pair-col-left">
        <h2 class="pair-title">Adiciona a tua primeira lista</h2>
        <p class="pair-instructions">Acede ao website de gestão e introduz os dados abaixo para associares a tua lista.</p>
        <div class="pair-field-row" id="pair-mac-row">
          <span class="pair-field-icon" aria-hidden="true">▣</span>
          <div class="pair-field-content">
            <span class="pair-field-label">Endereço MAC</span>
            <span class="pair-field-value" id="pair-mac">${esc(state.settings.mac)}</span>
          </div>
          <button class="pair-copy-btn" data-copy="${esc(state.settings.mac)}" data-item="Endereço MAC" title="Copiar MAC">⧉ Copiar</button>
        </div>
        <div class="pair-field-row" id="pair-key-row">
          <span class="pair-field-icon" aria-hidden="true">▣</span>
          <div class="pair-field-content">
            <span class="pair-field-label">Chave do dispositivo</span>
            <span class="pair-field-value" id="pair-key">${esc(state.settings.key)}</span>
          </div>
          <button class="pair-copy-btn" data-copy="${esc(state.settings.key)}" data-item="Chave do dispositivo" title="Copiar chave">⧉ Copiar</button>
        </div>
        <p class="pair-mac-note">O Windows não disponibiliza o MAC físico; este é um identificador próprio da app.</p>
        <div class="pair-buttons">
          <button id="pair-continue" class="pair-btn outline">Continuar</button>
          <button id="pair-refresh" class="pair-btn outline">Recarregar</button>
          <button id="pair-cancel" class="pair-btn outline">Cancelar</button>
        </div>
      </div>
      <div class="pair-col pair-col-right">
        <button id="pair-website" class="pair-website-btn">⌁  Abrir website de gestão</button>
        <button id="pair-local" class="pair-btn outline pair-local-btn">＋  Adicionar lista pela aplicação</button>
        <div class="pair-qr-placeholder" aria-label="Código QR">O código QR será apresentado<br>quando o website estiver disponível.</div>
      </div>
    </div>
    <p id="pair-status" class="status-text"></p>
  </section>`;

  app.innerHTML = `<main class="app-shell">${html}</main>`;

  // Copy buttons with focus states like Android
  app.querySelectorAll('.pair-copy-btn').forEach(btn => {
    btn.onclick = () => {
      navigator.clipboard.writeText(btn.dataset.copy);
      const originalText = btn.textContent;
      btn.textContent = 'Copiado!';
      setTimeout(() => btn.textContent = originalText, 1500);
    };
    btn.onfocus = () => {
      btn.style.background = '#283531';
      btn.style.borderColor = 'var(--gold)';
      btn.style.borderWidth = '2px';
    };
    btn.onblur = () => {
      btn.style.background = '';
      btn.style.borderColor = '';
      btn.style.borderWidth = '';
    };
  });

  // Website button
  $('#pair-website').onclick = () => window.tuga.openExternal(serviceBase());

  $('#pair-local').onclick = () => leavePairing(showPlaylists);
  $('#pair-continue').onclick = () => leavePairing(showHome);

  // Refresh button - sync
  $('#pair-refresh').onclick = () => syncWebsite(true);

  // Cancel button
  $('#pair-cancel').onclick = () => leavePairing(showHome);
}

function randomDeviceIdentity() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  bytes[0] = (bytes[0] & 0xfe) | 0x02;
  const mac = [...bytes].map(value => value.toString(16).padStart(2, '0')).join(':').toUpperCase();
  const key = String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
  return { mac, key };
}

async function saveSettings() {
  state.settings.playlists = state.playlists;
  await window.tuga.writeSettings(state.settings);
}

async function portalLogin(base) {
  // O portal só regista um dispositivo novo se receber a data de instalação, como no Android.
  state.settings.trialInstallAt ||= Date.now();
  const login = await requestJson(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mac: state.settings.mac, key: state.settings.key, trial_started_at: state.settings.trialInstallAt }),
  });
  if (!login.token) throw new Error('O serviço não devolveu uma sessão válida.');
  state.settings.serviceToken = login.token;
}

// Pedido autenticado ao portal; volta a iniciar sessão uma vez se esta tiver expirado.
async function portalRequest(path, method = 'GET', body = null) {
  const base = (state.settings.serviceUrl || SERVICE_DEFAULT).replace(/\/+$/, '');
  const send = () => requestJson(`${base}${path}`, {
    method,
    headers: { Authorization: `Bearer ${state.settings.serviceToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!state.settings.serviceToken) await portalLogin(base);
  try {
    return await send();
  } catch (error) {
    if (error.status === 402) recheckLicense().catch(() => {});
    if (error.status !== 401) throw error;
    await portalLogin(base);
    return send();
  }
}

async function syncPortalPlaylists() {
  const result = await portalRequest('/api/app/playlists');
  const previous = new Map(state.playlists.map(item => [item.id, item]));
  const local = state.playlists.filter(item => item.source !== 'site');
  const remote = (result.playlists || []).map(item => {
    const old = previous.get(item.id);
    const sameSource = old && ['type', 'url', 'server', 'username', 'password'].every(key => (old[key] || '') === (item[key] || ''));
    // Mantém os totais do catálogo quando a origem da lista não mudou.
    return sameSource ? { ...old, ...item, source: 'site' } : { ...item, source: 'site' };
  });
  state.playlists = [...remote, ...local];
  const activeRemote = remote.find(item => item.active);
  if (activeRemote) state.settings.activeId = activeRemote.id;
  else if (!activePlaylist()) state.settings.activeId = state.playlists[0]?.id || '';
  await saveSettings();
  recheckLicense().catch(() => {});
  return remote.length;
}

async function syncWebsite(showStatus = false) {
  const status = $('#pair-status');
  if (status) status.textContent = 'A sincronizar…';
  try {
    const count = await syncPortalPlaylists();
    if (status) status.textContent = 'Listas sincronizadas com o portal.';
    if (showStatus) setTimeout(() => { if ($('#pair-status')) $('#pair-status').textContent = `${count} listas sincronizadas.`; }, 250);
    return true;
  } catch (error) {
    if (status) status.textContent = error.message || 'Falha ao sincronizar.';
    return false;
  }
}

function showPlaylists() {
  state.route = 'playlists';
  const activeId = state.settings.activeId;
  const rows = state.playlists.map(item => {
    const isActive = item.id === activeId;
    const fromSite = item.source === 'site';
    const typeLabel = item.type === 'xtream' ? 'Xtream Codes' : 'URL M3U';
    const actionLabel = fromSite ? (isActive ? 'Ativa' : 'Ativar') : (isActive ? 'Ativa' : 'Usar');
    const actionAttr = fromSite ? 'data-activate' : 'data-use';
    return `<div class="playlist-row${isActive ? ' active' : ''}" data-id="${esc(item.id)}">
      <span class="playlist-icon">♫</span>
      <div class="playlist-info">
        <span class="playlist-name">${esc(item.name)}</span>
        <span class="playlist-meta">${esc(typeLabel)}${isActive ? '  •  Ativa' : ''}${fromSite ? '  •  Portal' : ''}</span>
      </div>
      <button class="playlist-btn secondary" ${actionAttr}="${esc(item.id)}">${esc(actionLabel)}</button>
      <button class="playlist-btn secondary edit-btn" data-edit="${esc(item.id)}" title="Editar">✎</button>
      <button class="playlist-btn secondary delete-btn" data-delete="${esc(item.id)}" title="Remover">×</button>
    </div>`;
  }).join('');

  shell('Listas de reprodução', `<section class="content playlists-content">
    <div class="info-page">
      <div class="panel-header">
        <button class="back-button" data-action="home">‹</button>
        <h2>Listas de reprodução</h2>
        <div class="spacer"></div>
        <button id="sync-playlists" class="secondary">↻  Atualizar</button>
        <button id="add-playlist" class="primary">＋  Adicionar lista</button>
      </div>
      <p class="playlist-intro">Adiciona a tua lista ou toca Atualizar para importar uma lista guardada no portal. As listas existentes mantêm-se quando atualizas a app.</p>
      <div id="playlist-list" class="scroll-list">${rows || '<p class="status-text">Ainda não tens listas. Toca em ‘Adicionar lista’ para começar.</p>'}</div>
      <p id="playlist-status" class="status-text"></p>
    </div>
  </section>`);

  $('#add-playlist').onclick = () => showPlaylistDialog(null);
  $('#sync-playlists').onclick = refreshPortalPlaylists;
  app.querySelectorAll('[data-use], [data-activate]').forEach(btn => {
    const id = btn.dataset.use || btn.dataset.activate;
    const fromSite = btn.hasAttribute('data-activate');
    btn.onclick = async () => {
      btn.disabled = true;
      if (fromSite) {
        await activatePortalPlaylist(id);
        btn.disabled = false;
        return;
      }
      state.settings.activeId = id;
      await saveSettings();
      showPlaylists();
    };
  });
  app.querySelectorAll('[data-edit]').forEach(btn => {
    btn.onclick = () => showPlaylistDialog(state.playlists.find(p => p.id === btn.dataset.edit));
  });
  app.querySelectorAll('[data-delete]').forEach(btn => {
    btn.onclick = () => confirmRemovePlaylist(btn.dataset.delete);
  });
}

function setPlaylistStatus(message) {
  const status = $('#playlist-status');
  if (status) status.textContent = message;
}

function renderPlaylistsIfOpen() {
  if (state.route === 'playlists') showPlaylists();
}

async function loadActiveCatalogWithStatus() {
  const playlist = activePlaylist();
  if (!playlist) return;
  setPlaylistStatus('A carregar canais, filmes e séries…');
  try {
    const [live, movies, series] = await Promise.all(CATALOG_KINDS.map(loadCatalog));
    setPlaylistStatus(`Carregados ${live.length} canais, ${movies.length} filmes e ${series.length} séries.`);
  } catch (error) {
    setPlaylistStatus(error.message);
  }
}

async function refreshPortalPlaylists() {
  const syncBtn = $('#sync-playlists');
  if (syncBtn) { syncBtn.disabled = true; syncBtn.textContent = 'A sincronizar…'; }
  const oldActive = state.settings.activeId;
  let message = 'Listas do portal atualizadas.';
  try {
    await syncPortalPlaylists();
  } catch (error) {
    message = error.message || 'Falha ao sincronizar.';
  }
  renderPlaylistsIfOpen();
  setPlaylistStatus(message);
  if (oldActive !== state.settings.activeId) await loadActiveCatalogWithStatus();
}

async function activatePortalPlaylist(id) {
  setPlaylistStatus('A ativar a lista…');
  try {
    await portalRequest(`/api/playlists/${enc(id)}/active`, 'PUT');
    await syncPortalPlaylists();
  } catch (error) {
    setPlaylistStatus(error.message);
    return;
  }
  renderPlaylistsIfOpen();
  await loadActiveCatalogWithStatus();
}

async function deletePortalPlaylist(id) {
  setPlaylistStatus('A remover a lista…');
  try {
    await portalRequest(`/api/playlists/${enc(id)}`, 'DELETE');
    await syncPortalPlaylists();
  } catch (error) {
    setPlaylistStatus(error.message);
    return;
  }
  renderPlaylistsIfOpen();
  setPlaylistStatus('Lista removida.');
}

function showPlaylistDialog(existing) {
  const isEdit = !!existing;
  const fromSite = existing?.source === 'site';
  const type = existing?.type || 'm3u';

  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `<div class="modal"><h2>${isEdit ? 'Editar lista de reprodução' : 'Adicionar lista de reprodução'}</h2>
    <div class="playlist-tabs">
      <button class="tab-btn${type === 'm3u' ? ' active' : ''}" data-tab="m3u">URL M3U</button>
      <button class="tab-btn${type === 'xtream' ? ' active' : ''}" data-tab="xtream">Xtream Codes API</button>
    </div>
    <div class="form-grid" id="playlist-form">
      <!-- fields injected here -->
    </div>
    <div id="pl-error" class="status-text"></div>
    <p class="playlist-note">${fromSite ? 'As alterações serão sincronizadas com o serviço TugaIPTV.' : 'Os dados são guardados localmente neste dispositivo.'}</p>
    <div class="modal-actions"><button class="secondary" id="pl-cancel">Fechar</button><button class="primary" id="pl-save">${isEdit ? 'Guardar alterações' : 'Adicionar lista'}</button></div></div>`;

  document.body.append(modal);
  renderPlaylistForm(type, existing, modal);

  modal.querySelectorAll('.tab-btn').forEach(btn => {
    btn.onclick = () => {
      modal.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderPlaylistForm(btn.dataset.tab, existing, modal);
    };
  });

  $('#pl-cancel', modal).onclick = () => modal.remove();
  modal.onclick = e => { if (e.target === modal) modal.remove(); };
  $('#pl-save', modal).onclick = () => savePlaylist(modal, existing);
}

function renderPlaylistForm(type, existing, modal) {
  const form = modal.querySelector('#playlist-form');
  if (type === 'm3u') {
    form.innerHTML = `
      <div class="field"><label>Nome da lista</label><input id="pl-name" placeholder="Ex.: A minha lista" value="${esc(existing?.name || '')}"></div>
      <div class="field full"><label>URL M3U</label><input id="pl-url" placeholder="https://servidor/lista.m3u" value="${esc(existing?.url || '')}"></div>
    `;
  } else {
    form.innerHTML = `
      <div class="field"><label>Nome da lista</label><input id="pl-name" placeholder="Ex.: A minha lista" value="${esc(existing?.name || '')}"></div>
      <div class="field full"><label>Endereço do servidor</label><input id="pl-server" placeholder="https://servidor:porta" value="${esc(existing?.server || '')}"></div>
      <div class="field"><label>Utilizador</label><input id="pl-user" placeholder="Utilizador Xtream" value="${esc(existing?.username || '')}"></div>
      <div class="field"><label>Palavra-passe</label><input id="pl-pass" type="password" placeholder="Palavra-passe Xtream" value="${esc(existing?.password || '')}"></div>
    `;
  }
}

async function savePlaylist(modal, existing) {
  const errorEl = modal.querySelector('#pl-error');
  const isEdit = !!existing;
  const fromSite = existing?.source === 'site';
  const activeTab = modal.querySelector('.tab-btn.active')?.dataset.tab || 'm3u';

  const name = modal.querySelector('#pl-name').value.trim();
  if (!name) { errorEl.textContent = 'Escreve um nome para a lista'; return; }

  let item = { name, type: activeTab, source: fromSite ? 'site' : 'local' };

  try {
    if (activeTab === 'm3u') {
      const url = modal.querySelector('#pl-url').value.trim();
      if (!/^https?:\/\//i.test(url)) { errorEl.textContent = 'Introduz um endereço HTTP ou HTTPS válido'; return; }
      item.url = url;
    } else {
      const server = modal.querySelector('#pl-server').value.trim().replace(/\/+$/, '');
      const username = modal.querySelector('#pl-user').value.trim();
      const password = modal.querySelector('#pl-pass').value;
      if (!/^https?:\/\//i.test(server)) { errorEl.textContent = 'O servidor deve começar por http:// ou https://'; return; }
      if (!username) { errorEl.textContent = 'Introduz o utilizador'; return; }
      if (!password) { errorEl.textContent = 'Introduz a palavra-passe'; return; }
      item.server = server; item.username = username; item.password = password;
    }

    if (isEdit && fromSite) {
      delete item.source;
      await portalRequest(`/api/playlists/${enc(existing.id)}`, 'PUT', item);
      await syncPortalPlaylists();
    } else if (isEdit) {
      const idx = state.playlists.findIndex(p => p.id === existing.id);
      if (idx >= 0) { item.id = existing.id; state.playlists[idx] = item; }
    } else {
      item.id = crypto.randomUUID().replaceAll('-', '');
      state.playlists.unshift(item);
      state.settings.activeId = item.id;
    }

    await saveSettings();
    modal.remove();
    showPlaylists();
    setPlaylistStatus(isEdit ? 'Lista atualizada.' : 'Lista guardada.');
    if (!isEdit || existing.id === state.settings.activeId) loadActiveCatalogWithStatus();
  } catch (e) {
    errorEl.textContent = e.message || 'Não foi possível guardar a lista';
  }
}

function confirmRemovePlaylist(id) {
  const playlist = state.playlists.find(p => p.id === id);
  if (!playlist) return;
  const fromSite = playlist.source === 'site';
  if (confirm(`Queres remover ‘${playlist.name}’ deste dispositivo?`)) {
    if (fromSite) {
      deletePortalPlaylist(id);
    } else {
      state.playlists = state.playlists.filter(p => p.id !== id);
      if (state.settings.activeId === id) state.settings.activeId = state.playlists[0]?.id || '';
      saveSettings().then(showPlaylists);
    }
  }
}

function showAddPlaylist() {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `<div class="modal"><h2>Adicionar lista</h2><div class="form-grid">
    <div class="field"><label>Nome</label><input id="pl-name" placeholder="A minha lista"></div>
    <div class="field"><label>Tipo de lista</label><select id="pl-type"><option value="xtream">Xtream Codes API</option><option value="m3u">URL M3U</option></select></div>
    <div id="xtream-fields" class="field full"><div class="form-grid"><div class="field full"><label>Endereço do servidor</label><input id="pl-server" placeholder="http://servidor:porta"></div><div class="field"><label>Utilizador</label><input id="pl-user"></div><div class="field"><label>Palavra-passe</label><input id="pl-pass" type="password"></div></div></div>
    <div id="m3u-fields" class="field full hidden"><label>URL M3U</label><input id="pl-url" placeholder="http://servidor/get.php?... "></div>
  </div><div id="pl-error" class="status-text"></div><div class="modal-actions"><button class="secondary" id="pl-cancel">Cancelar</button><button class="primary" id="pl-save">Guardar e ativar</button></div></div>`;
  document.body.append(modal);
  $('#pl-type').onchange = () => {
    $('#xtream-fields').classList.toggle('hidden', $('#pl-type').value !== 'xtream');
    $('#m3u-fields').classList.toggle('hidden', $('#pl-type').value !== 'm3u');
  };
  $('#pl-cancel').onclick = () => modal.remove();
  modal.onclick = event => { if (event.target === modal) modal.remove(); };
  $('#pl-save').onclick = async () => {
    const error = $('#pl-error');
    const type = $('#pl-type').value;
    const item = { id: crypto.randomUUID().replaceAll('-', ''), name: $('#pl-name').value.trim() || 'Lista IPTV', type, source: 'local' };
    try {
      if (type === 'xtream') {
        item.server = $('#pl-server').value.trim().replace(/\/+$/, '');
        item.username = $('#pl-user').value.trim();
        item.password = $('#pl-pass').value;
        if (!item.server || !item.username || !item.password) throw new Error('Preenche o servidor, utilizador e palavra-passe.');
        await requestJson(apiBase(item), { timeout: 25000 });
      } else {
        item.url = $('#pl-url').value.trim();
        if (!item.url) throw new Error('Introduz o endereço M3U.');
        new URL(item.url);
      }
      state.playlists.unshift(item);
      state.settings.activeId = item.id;
      await saveSettings();
      modal.remove();
      showPlaylists();
      loadActiveCatalogWithStatus();
    } catch (e) { error.textContent = e.message; }
  };
}

const liveTypes = { live: 'TV ao vivo', movie: 'Filmes', series: 'Séries' };
// Mesma regra do LiveStreamFormat.apply() do Android.
function streamFormat(url) {
  const target = { hls: '.m3u8', mpegts: '.ts' }[state.settings.streamFormat];
  return target ? url.replace(/\.(ts|m3u8)(?=[?#]|$)/i, target) : url;
}
function liveItemUrl(item) {
  if (item.url) return streamFormat(item.url);
  const s = xtreamSource();
  return streamFormat(`${s.server}/live/${enc(s.username)}/${enc(s.password)}/${enc(item.stream_id)}.${enc(item.container_extension || 'ts')}`);
}
function vodItemUrl(item) {
  if (item.url) return item.url;
  const s = xtreamSource();
  return `${s.server}/movie/${enc(s.username)}/${enc(s.password)}/${enc(item.stream_id)}.${enc(item.container_extension || 'mp4')}`;
}
// ===== Catálogos: um ficheiro por tipo, fora das definições e carregado só quando é preciso =====
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
const CATALOG_KINDS = ['live', 'movies', 'series'];
const XTREAM_ACTIONS = {
  live: ['get_live_categories', 'get_live_streams', 'live'],
  movies: ['get_vod_categories', 'get_vod_streams', 'movie'],
  series: ['get_series_categories', 'get_series', 'series'],
};
const catalogs = new Map(); // `${origem}\n${tipo}` -> { items, savedAt }
const catalogRequests = new Map();
const catalogSource = playlist => JSON.stringify([playlist.type, playlist.url, playlist.server, playlist.username, playlist.password, 2]); // 2: versão do formato guardado
const catalogKey = (playlist, kind) => `${catalogSource(playlist)}\n${kind}`;

function catalogItems(kind, playlist = activePlaylist()) {
  return (playlist && catalogs.get(catalogKey(playlist, kind))?.items) || [];
}

// Guarda só os campos que a app usa; as respostas dos fornecedores trazem muitos mais.
function normalized(item, kind) {
  const result = {
    id: String(item.stream_id || item.series_id || item.id || crypto.randomUUID()),
    title: item.name || item.title || 'Sem título',
    category: item.category_name || item.category || 'Outros',
    logo: item.stream_icon || item.cover || item.logo || '',
    kind,
  };
  for (const field of ['stream_id', 'container_extension', 'url', 'headers', 'epgId', 'catchupDays', 'hasArchive', 'tv_archive', 'tv_archive_duration', 'rating']) {
    if (item[field]) result[field] = item[field];
  }
  return result;
}

// A sincronização com o portal pode ter trocado o objeto durante o download.
const currentPlaylist = playlist => state.playlists.find(item => item.id === playlist.id) || playlist;

function storeCatalog(playlist, kind, items) {
  const source = catalogSource(playlist);
  // Em memória fica só a lista ativa; as outras voltam do disco.
  const active = activePlaylist();
  for (const key of catalogs.keys()) if (active && !key.startsWith(`${catalogSource(active)}\n`)) catalogs.delete(key);
  catalogs.set(`${source}\n${kind}`, { items, savedAt: Date.now() });
  const current = currentPlaylist(playlist);
  current.counts = { ...current.counts, [kind]: items.length };
  window.tuga.writeCatalog(source, kind, JSON.stringify(items)).catch(() => {});
}

async function fetchCatalog(playlist, kind) {
  if (playlist.type === 'm3u' && !xtreamSource(playlist)) {
    const { entries, epgUrl } = parseM3u(await requestText(playlist.url, { timeout: 180000 }));
    currentPlaylist(playlist).epgUrl = epgUrl;
    const groups = { live: [], movie: [], series: [] };
    for (const entry of entries) groups[entry.kind].push(normalized({ ...entry, id: entry.url }, entry.kind));
    storeCatalog(playlist, 'live', groups.live);
    storeCatalog(playlist, 'movies', groups.movie);
    storeCatalog(playlist, 'series', groups.series);
  } else {
    const [categoriesAction, itemsAction, itemKind] = XTREAM_ACTIONS[kind];
    const [categories, items] = await Promise.all([xtreamAction(categoriesAction, {}, playlist), xtreamAction(itemsAction, {}, playlist)]);
    const names = new Map((Array.isArray(categories) ? categories : []).map(row => [String(row.category_id), row.category_name]));
    storeCatalog(playlist, kind, (Array.isArray(items) ? items : []).map(item =>
      normalized({ ...item, category_name: names.get(String(item.category_id)) || 'Outros' }, itemKind)));
  }
  await saveSettings();
}

function refreshCatalog(playlist, kind) {
  // Uma lista M3U traz os três tipos no mesmo ficheiro, por isso partilha o pedido.
  const shared = playlist.type === 'm3u' && !xtreamSource(playlist);
  const key = shared ? catalogSource(playlist) : catalogKey(playlist, kind);
  if (!catalogRequests.has(key)) {
    catalogRequests.set(key, fetchCatalog(playlist, kind).finally(() => catalogRequests.delete(key)));
  }
  return catalogRequests.get(key);
}

async function loadCatalog(kind) {
  const playlist = activePlaylist();
  if (!playlist) throw new Error('Adiciona uma lista de reprodução primeiro.');
  const key = catalogKey(playlist, kind);
  if (!catalogs.has(key)) {
    const saved = await window.tuga.readCatalog(catalogSource(playlist), kind);
    if (saved && !catalogs.has(key)) {
      try { catalogs.set(key, { items: JSON.parse(saved.text), savedAt: saved.savedAt }); } catch { /* ficheiro danificado: pede de novo */ }
    }
  }
  const current = catalogs.get(key);
  if (!current) await refreshCatalog(playlist, kind);
  // Como no Android: mostra já o que está guardado e atualiza em segundo plano.
  else if (Date.now() - current.savedAt > CATALOG_TTL_MS) refreshCatalog(playlist, kind).catch(() => {});
  return catalogItems(kind, playlist);
}

// ===== TV ao vivo: réplica do LiveTvActivity do Android =====
const LIVE_ALL = 'Todas';

function showLive() {
  state.route = 'live';
  releasePreview();
  const channels = catalogItems('live');
  Object.assign(state, {
    liveChannels: channels, selectedCategory: LIVE_ALL, selectedChannel: channels[0] || null,
    liveShowingGuide: false, liveEpgProgrammes: [], liveEpgError: '', liveEpgLoading: false,
    liveLoading: !channels.length, liveChannelLoadError: '',
  });
  app.innerHTML = `<main class="live-page">
    <header class="live-header"><button class="live-back" id="live-back" title="Voltar">‹</button><h1>TV ao vivo</h1><span class="live-dot">●</span></header>
    <section class="live-layout">
      <div class="live-col"><input id="live-category-search" class="live-search" placeholder="Pesquisar categoria     ⌕"><div class="live-scroll" id="live-categories"></div></div>
      <div class="live-col"><input id="live-channel-search" class="live-search" placeholder="Pesquisar canais     ⌕"><div class="live-scroll" id="live-channels"></div></div>
      <div class="live-col live-preview" id="live-preview"></div>
    </section></main>`;
  $('#live-back').onclick = showHome;
  $('#live-category-search').oninput = renderLiveCategories;
  $('#live-channel-search').oninput = debounce(renderLiveChannels);
  $('#live-categories').onclick = event => {
    const row = event.target.closest('[data-category]');
    if (!row) return;
    state.selectedCategory = row.dataset.category;
    renderLiveCategories();
    renderLiveChannels();
  };
  const list = $('#live-channels');
  list.onclick = event => {
    const row = event.target.closest('[data-index]');
    if (row) selectLiveChannel(state.liveFilteredChannels[Number(row.dataset.index)]);
  };
  list.onscroll = () => {
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 160) appendLiveChannelPage();
  };
  renderLiveScreen();

  loadCatalog('live').then(() => updateLiveChannels(''), error => updateLiveChannels(error.message));
}

function renderLiveScreen() {
  renderLiveCategories();
  renderLiveChannels();
  renderLivePreview();
  if (state.selectedChannel) loadLiveEpg();
}

function updateLiveChannels(error) {
  if (state.route !== 'live') return;
  const channels = catalogItems('live');
  const unchanged = channels === state.liveChannels && channels.length > 0;
  state.liveLoading = false;
  if (unchanged) return;
  state.liveChannels = channels;
  state.liveChannelLoadError = error
    || (activePlaylist() && !channels.length ? 'A lista foi carregada, mas não contém canais de TV ao vivo.' : '');
  state.selectedChannel = channels[0] || null;
  state.liveEpgProgrammes = [];
  state.liveEpgError = '';
  state.liveEpgLoading = false;
  renderLiveScreen();
}

function renderLiveCategories() {
  const root = $('#live-categories');
  if (!root) return;
  const query = $('#live-category-search').value.toLowerCase();
  const rows = [[LIVE_ALL, state.liveChannels.length], ...categoryCounts(state.liveChannels)];
  const scroll = root.scrollTop;
  root.innerHTML = rows.filter(([name]) => name.toLowerCase().includes(query))
    .map(([name, count]) => `<button class="live-row ${name === state.selectedCategory ? 'selected' : ''}" data-category="${esc(name)}">${esc(name)}&nbsp;&nbsp; ${count}</button>`).join('');
  root.scrollTop = scroll;
}

function renderLiveChannels() {
  const root = $('#live-channels');
  if (!root) return;
  const query = $('#live-channel-search').value.toLowerCase();
  state.liveFilteredChannels = state.liveChannels.filter(channel =>
    (state.selectedCategory === LIVE_ALL || channel.category === state.selectedCategory)
    && channel.title.toLowerCase().includes(query));
  state.liveRenderedCount = 0;
  root.innerHTML = '';
  root.scrollTop = 0;
  if (!state.liveFilteredChannels.length) {
    const message = state.liveLoading ? 'A carregar canais…'
      : state.liveChannelLoadError
      || (state.liveChannels.length ? 'Não foram encontrados canais.' : 'Sem canais. Adiciona ou ativa uma lista IPTV.');
    root.innerHTML = `<div class="live-empty">${esc(message)}</div>`;
    return;
  }
  appendLiveChannelPage();
}

function appendLiveChannelPage() {
  const root = $('#live-channels');
  const channels = state.liveFilteredChannels;
  const start = state.liveRenderedCount;
  if (!root || start >= channels.length) return;
  const end = Math.min(start + state.CHANNEL_PAGE_SIZE, channels.length);
  root.querySelector('.live-more')?.remove();
  let html = channels.slice(start, end).map((channel, offset) =>
    `<button class="live-row ${channel === state.selectedChannel ? 'selected' : ''}" data-index="${start + offset}">▮&nbsp; ${esc(channel.title)}</button>`).join('');
  if (end < channels.length) html += `<div class="live-more">A carregar mais canais…&nbsp; ${end} / ${channels.length}</div>`;
  root.insertAdjacentHTML('beforeend', html);
  state.liveRenderedCount = end;
}

function selectLiveChannel(channel) {
  if (!channel) return;
  setLiveChannel(channel);
  renderLivePreview();
}

// Muda o canal escolhido e a programação, sem mexer na pré-visualização.
function setLiveChannel(channel) {
  state.selectedChannel = channel;
  state.liveShowingGuide = false;
  state.liveEpgProgrammes = [];
  state.liveEpgError = '';
  state.liveEpgLoading = false;
  addHistory(channel.id);
  document.querySelectorAll('#live-channels [data-index]').forEach(row =>
    row.classList.toggle('selected', state.liveFilteredChannels[Number(row.dataset.index)] === channel));
  loadLiveEpg();
}

let historyTimer = 0;
function addHistory(id) {
  state.settings.history = [id, ...(state.settings.history || []).filter(item => item !== id)].slice(0, 100);
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => saveSettings().catch(() => {}), 1500);
}

function releasePreview() {
  const release = state.previewPlayer;
  state.previewPlayer = null;
  if (release) release();
}

function renderLivePreview() {
  releasePreview();
  const root = $('#live-preview');
  if (!root) return;
  if (state.liveShowingGuide) { renderLiveGuide(root); return; }
  const channel = state.selectedChannel;
  if (!channel) {
    const message = state.liveLoading ? 'A carregar canais da lista…'
      : state.liveChannelLoadError || 'Ainda não há canais nesta lista.\nAdiciona uma lista IPTV para começar.';
    root.innerHTML = `<div class="live-no-channel">${esc(message)}</div><button id="live-add" class="live-action-btn live-add">＋&nbsp; Adicionar lista</button>`;
    $('#live-add').onclick = showPlaylists;
    return;
  }
  const favorite = (state.settings.favorites || []).includes(channel.id);
  root.innerHTML = `<div class="live-preview-frame" id="live-frame" title="Abrir o canal em ecrã inteiro"><video id="live-video" playsinline></video><span id="live-status" class="live-preview-status">A carregar pré-visualização…</span></div>
    <div class="live-preview-details">
      <div class="live-channel-title">▶&nbsp; ${esc(channel.title)}</div>
      <div class="live-programme"><p id="live-programme"></p></div>
      <div class="live-actions">
        <button class="live-action-btn" id="live-epg">EPG</button>
        <button class="live-action-btn" id="live-favorite">${favorite ? '♥' : '♡'}&nbsp; Favoritos</button>
        <button class="live-action-btn" id="live-lock">▣&nbsp; Bloquear</button>
        <button class="live-action-btn" id="live-fullscreen">⛶&nbsp; Ecrã inteiro</button>
      </div>
    </div>`;
  updateLiveProgramme();
  $('#live-frame').onclick = openLivePlayer;
  $('#live-fullscreen').onclick = openLivePlayer;
  $('#live-epg').onclick = () => {
    state.liveShowingGuide = true;
    if (!state.liveEpgProgrammes.length && !state.liveEpgLoading) loadLiveEpg();
    else renderLivePreview();
  };
  $('#live-favorite').onclick = async () => {
    const added = await toggleFavorite(channel);
    $('#live-favorite').innerHTML = added ? '♥&nbsp; Nos favoritos' : '♡&nbsp; Favoritos';
  };
  $('#live-lock').onclick = () => showMessage('Bloquear canal', 'O controlo parental será configurado numa próxima etapa.');

  const video = $('#live-video');
  const status = $('#live-status');
  video.onloadeddata = () => status.classList.add('hidden');
  state.previewPlayer = attachStream(video, liveItemUrl(channel), channel.headers, () => {
    status.textContent = 'Não foi possível reproduzir este canal.';
    if (state.sharedVideo) $('#player-error').textContent = status.textContent;
    status.classList.remove('hidden');
  });
}

function renderLiveGuide(root) {
  const { liveEpgProgrammes: programmes, liveEpgLoading: loading, liveEpgError: error } = state;
  const empty = !programmes.length && !loading
    ? `<div class="live-guide-empty">${esc(error || 'Ainda não há informação EPG para este canal. Clica em atualizar para tentar novamente.')}</div>` : '';
  root.innerHTML = `<div class="live-guide-header">${esc(state.selectedChannel?.title || 'Guia de programação')}</div>
    <div class="live-guide-sub">${esc(loading ? 'A carregar programação…' : error || 'Programação do canal')}</div>
    <div class="live-guide-scroll">${empty}${programmes.map(item => `<article class="live-guide-item"><div class="live-guide-title">${esc(item.title)}</div><div class="live-guide-time">${liveProgrammeTime(item)}</div>${item.desc ? `<div class="live-guide-desc">${esc(item.desc)}</div>` : ''}</article>`).join('')}</div>
    <button class="live-action-btn live-guide-btn" id="live-guide-back">‹&nbsp; Voltar ao canal</button>
    <button class="live-action-btn live-guide-btn" id="live-guide-refresh">↻&nbsp; Atualizar EPG</button>`;
  $('#live-guide-back').onclick = () => { state.liveShowingGuide = false; renderLivePreview(); };
  $('#live-guide-refresh').onclick = () => { m3uEpgCache = null; loadLiveEpg(); };
}

const liveProgrammeTime = item => `${formatTime(item.start)} – ${formatTime(item.end)}`;

function liveProgrammeText() {
  if (state.liveEpgLoading) return 'A carregar programação…';
  const [current, next] = state.liveEpgProgrammes;
  if (!current) return state.liveEpgError || 'Ainda não há informação EPG para este canal.';
  const onAir = current.start <= Date.now();
  let text = `${onAir ? 'NO AR' : 'A SEGUIR'}  ·  ${liveProgrammeTime(current)}  ·  ${current.title}`;
  if (next && onAir) text += `\nA seguir: ${liveProgrammeTime(next)}  ·  ${next.title}`;
  return text;
}

function updateLiveProgramme() {
  const element = $('#live-programme');
  if (element) element.textContent = liveProgrammeText();
  if (state.playback?.isLive) $('#player-epg').textContent = liveProgrammeText();
}

async function loadLiveEpg() {
  const channel = state.selectedChannel;
  if (!channel || state.liveEpgLoading) return;
  const request = state.liveEpgRequest = {};
  state.liveEpgLoading = true;
  state.liveEpgError = '';
  updateLiveProgramme();
  if (state.liveShowingGuide) renderLivePreview();
  let programmes = [];
  let error = '';
  try {
    programmes = xtreamSource() ? await loadXtreamEpg(channel) : await loadM3uEpg(channel);
    if (!programmes.length) error = 'O EPG não contém programas futuros para este canal.';
  } catch (failure) {
    error = failure.message || 'Não foi possível carregar a programação.';
  }
  if (state.liveEpgRequest !== request || state.selectedChannel !== channel) return;
  state.liveEpgLoading = false;
  state.liveEpgProgrammes = programmes;
  state.liveEpgError = error;
  if (state.liveShowingGuide) renderLivePreview();
  else updateLiveProgramme();
}

async function loadXtreamEpg(channel) {
  const data = await xtreamAction('get_short_epg', { stream_id: channel.stream_id, limit: '20' });
  const entries = Array.isArray(data) ? data : (data.epg_listings || data.data || []);
  const now = Date.now();
  return entries.map(item => ({
    title: decodeEpg(item.title), desc: decodeEpg(item.description),
    start: getEpoch(item, 'start_timestamp', 'start'), end: getEpoch(item, 'stop_timestamp', 'end'),
  })).filter(item => item.title && (!item.end || item.end > now)).sort((a, b) => a.start - b.start).slice(0, 100);
}

function showMessage(title, message) {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `<div class="modal"><h2>${esc(title)}</h2><p class="modal-text">${esc(message)}</p><div class="modal-actions"><button class="primary">OK</button></div></div>`;
  modal.querySelector('button').onclick = () => modal.remove();
  (document.fullscreenElement || document.body).append(modal);
  modal.querySelector('button').focus();
}

function parseXmlTvTime(value) {
  const match = String(value || '').trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?/);
  if (!match) return 0;
  const offset = match[7] ? `${match[7]}${match[8]}:${match[9]}` : '';
  return Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${offset}`) || 0;
}

let m3uEpgCache = null;
async function m3uEpgDocument(address) {
  if (m3uEpgCache?.address === address && Date.now() - m3uEpgCache.at < 1800000) return m3uEpgCache.xml;
  const xml = new DOMParser().parseFromString(await requestText(address, { timeout: 180000 }), 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('O ficheiro EPG não é XML válido.');
  m3uEpgCache = { address, xml, at: Date.now() };
  return xml;
}

async function loadM3uEpg(channel) {
  const address = activePlaylist()?.epgUrl;
  if (!address) throw new Error('Esta lista M3U não informa um endereço EPG (url-tvg).');
  if (!channel.epgId) throw new Error('Este canal não tem tvg-id para o associar ao EPG.');
  const xml = await m3uEpgDocument(address);
  const now = Date.now();
  return [...xml.querySelectorAll(`programme[channel="${CSS.escape(channel.epgId)}"]`)].map(node => ({
    title: node.querySelector('title')?.textContent?.trim() || '',
    desc: node.querySelector('desc')?.textContent?.trim() || '',
    start: parseXmlTvTime(node.getAttribute('start')), end: parseXmlTvTime(node.getAttribute('stop')),
  })).filter(item => item.title && (!item.end || item.end > now)).sort((a, b) => a.start - b.start).slice(0, 100);
}
function showError(message){app.innerHTML=`<main class="splash"><div class="brand-mark large">T</div><h1>Tuga IPTV</h1><p>${esc(message)}</p><button id="retry" class="primary">Tentar novamente</button></main>`;$('#retry').onclick=boot;}
// ===== Licença: mesmo fluxo do MainActivity.checkDeviceLicense() do Android =====
const LICENSE_RECHECK_MS = 60 * 60 * 1000;
const serviceBase = () => (state.settings.serviceUrl || SERVICE_DEFAULT).replace(/\/+$/, '');

function licenseBanner() {
  if (!state.license) return { kind: 'trial', text: 'A verificar a licença…' };
  const { trial, expiresAt = 0, status } = state.license;
  if (status !== 'active') return { kind: 'problem', text: licenseProblem() };
  if (trial) {
    const days = Math.max(0, Math.ceil((expiresAt - Date.now()) / 86400000));
    return { kind: 'trial', text: `Trial gratuito: ${days === 1 ? 'falta 1 dia' : `faltam ${days} dias`} · depois, 4,99 €/mês` };
  }
  return { kind: 'active', text: expiresAt ? `Licença ativa até ${new Date(expiresAt).toLocaleDateString('pt-PT')}` : 'Licença ativa' };
}

function licenseBannerHtml(className) {
  const { kind, text } = licenseBanner();
  return `<div id="license-status" class="${className} ${kind}">${esc(text)}</div>`;
}

async function checkLicense() {
  state.license = await window.tuga.checkLicense({ base: serviceBase(), mac: state.settings.mac, key: state.settings.key });
  return state.license;
}

// Atualiza o estado com a app aberta e bloqueia-a se a licença tiver terminado.
async function recheckLicense() {
  if (state.route === 'activation' || state.route === 'splash') return;
  const license = await checkLicense();
  if (state.route === 'activation' || state.route === 'splash') return;
  if (license.status !== 'active' && state.route !== 'pairing') { showActivation(); return; }
  updateLicenseBanner();
}

function updateLicenseBanner() {
  const element = $('#license-status');
  if (!element) return;
  const { kind, text } = licenseBanner();
  element.classList.remove('trial', 'active', 'problem');
  element.classList.add(kind);
  element.textContent = text;
}

// Logótipo e, a seguir, sempre o ecrã do MAC. A licença é verificada entretanto.
function startApp() {
  state.route = 'splash';
  state.license = null;
  state.licenseCheck = checkLicense().then(license => {
    updateLicenseBanner();
    if (license.status === 'active' && activePlaylist()) loadCatalog('live').catch(() => {}); // a TV abre logo a seguir
  });
  showSplash(showPairing);
}

// Só se sai do ecrã do MAC para a aplicação com a licença ativa.
async function leavePairing(next) {
  if (!state.license) {
    $('#pair-status').textContent = 'A verificar a licença…';
    await state.licenseCheck;
    if (state.route !== 'pairing') return;
  }
  if (state.license.status !== 'active') { showActivation(); return; }
  state.settings.setupDone = true;
  await saveSettings();
  next();
}

function licenseProblem() {
  const { status, error, expiresAt } = state.license;
  if (error) return error;
  if (status === 'inactive' && expiresAt && expiresAt <= Date.now()) return 'O período de teste ou a licença terminou. Ativa a assinatura para continuares.';
  return 'Este dispositivo não tem uma licença ativa.';
}

function showActivation() {
  state.route = 'activation';
  releasePreview();
  closePlayer();
  document.querySelectorAll('.modal-backdrop').forEach(modal => modal.remove());
  const id = state.license.deviceId;
  app.innerHTML = `<main class="activation">
    ${brandLockup()}
    <h1>Ativação do dispositivo</h1>
    <p>Trial gratuito de 10 dias; depois, 4,99 €/mês. Copia o ID ou introduz um código de ativação.</p>
    <div class="pair-field-row activation-id"><span class="pair-field-icon" aria-hidden="true">▣</span><div class="pair-field-content"><span class="pair-field-label">ID do dispositivo (UUID)</span><span class="pair-field-value">${esc(id)}</span></div><button class="pair-copy-btn" id="activation-copy">⧉ Copiar</button></div>
    <p class="activation-portal">Para assinar no portal: MAC ${esc(state.settings.mac)} · Chave ${esc(state.settings.key)}</p>
    <input id="activation-code" placeholder="Código de ativação" autocomplete="off" spellcheck="false">
    <p id="activation-status" role="status">${esc(licenseProblem())}</p>
    <div class="activation-actions"><button class="pair-btn outline" id="activation-submit">Ativar com código</button><button class="pair-btn outline" id="activation-retry">Verificar licença</button><button class="pair-btn outline" id="activation-portal">Abrir portal</button></div>
  </main>`;
  const status = $('#activation-status');
  const submit = $('#activation-submit');
  $('#activation-copy').onclick = async event => {
    await navigator.clipboard.writeText(id);
    event.target.textContent = 'Copiado!';
  };
  submit.onclick = async () => {
    const code = $('#activation-code').value.trim();
    if (!code) { status.textContent = 'Introduz o código de ativação.'; return; }
    submit.disabled = true;
    status.textContent = 'A validar o código…';
    const license = await window.tuga.activateLicense({ base: serviceBase(), code });
    submit.disabled = false;
    if (license.status === 'active') { state.license = license; showPairing(); }
    else status.textContent = license.error || 'Não foi possível ativar o dispositivo.';
  };
  $('#activation-code').onkeydown = event => { if (event.key === 'Enter') submit.click(); };
  $('#activation-retry').onclick = async () => {
    status.textContent = 'A verificar a licença…';
    if ((await checkLicense()).status === 'active') showPairing();
    else if (state.route === 'activation') status.textContent = licenseProblem();
  };
  $('#activation-portal').onclick = () => window.tuga.openExternal(serviceBase());
  // Regista o MAC no portal, para poder ser usado lá na assinatura.
  portalRequest('/api/app/access').then(saveSettings).catch(() => {});
}

async function boot() {
  try {
    state.settings = await window.tuga.readSettings();
    state.playlists = state.settings.playlists || [];
    if (!state.settings.mac || !state.settings.key) {
      Object.assign(state.settings, randomDeviceIdentity());
      await saveSettings();
    }
    applyLanguage(state.settings.language);
    startApp();
  } catch (error) {
    showError(error.message || 'Não foi possível iniciar a aplicação.');
  }
}
setInterval(() => recheckLicense().catch(() => {}), LICENSE_RECHECK_MS);
boot();
