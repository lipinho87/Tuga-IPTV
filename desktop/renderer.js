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
  liveEpgLoading: false, liveEpgError: '', liveEpgRequestedChannel: null,
  liveCategorySearch: '', liveChannelSearch: '',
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

async function requestJson(url, options = {}) {
  const response = await window.tuga.request(url, options);
  const data = parseJson(response.text);
  if (!response.ok) throw new Error(data.error || `Erro HTTP ${response.status}`);
  return data;
}

async function requestText(url, options = {}) {
  const response = await window.tuga.request(url, options);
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

function categoryCounts(items) {
  const map = new Map();
  for (const item of items) map.set(item.category || 'Outros', (map.get(item.category || 'Outros') || 0) + 1);
  return map;
}

function logoOrIcon(url) {
  return url ? `<img loading="lazy" src="${esc(url)}" onerror="this.remove()">` : '▶';
}

function topbar(title, search = '') {
  return `<header class="topbar"><button class="back-button" data-action="home">‹</button><div class="brand"><div class="brand-mark">T</div><span class="page-title">${esc(title)}</span></div>${search ? `<input id="page-search" class="search" placeholder="${esc(search)}">` : ''}<div class="spacer"></div><button class="toolbar-button" data-action="playlists" title="Listas">☷</button><button class="toolbar-button" data-action="pairing" title="Dispositivo">⚙</button></header>`;
}

function shell(title, body, search = '') {
  app.innerHTML = `<main class="app-shell">${topbar(title, search)}${body}</main>`;
  app.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => routeAction(button.dataset.action)));
}

function routeAction(action) {
  if (action === 'home') return showHome();
  if (action === 'playlists') return showPlaylists();
  if (action === 'pairing') return showPairing();
}

function showHome() {
  state.route = 'home';
  const playlist = activePlaylist();
  const isTrial = state.settings.licenseTrial;
  const expiresAt = state.settings.licenseExpiresAt || 0;
  let licenseHtml = '';
  if (isTrial && expiresAt > 0) {
    const remaining = expiresAt - Date.now();
    const days = Math.max(0, Math.ceil(remaining / 86400000));
    licenseHtml = `<div class="license-banner trial">${days === 1 ? 'Trial gratuito: falta 1 dia · depois, 4,99 €/mês' : `Trial gratuito: faltam ${days} dias · depois, 4,99 €/mês`}</div>`;
  } else if (expiresAt > 0) {
    licenseHtml = `<div class="license-banner active">Licença ativa · 4,99 €/mês após o período de teste</div>`;
  } else {
    licenseHtml = `<div class="license-banner active">Licença ativa</div>`;
  }

  const now = new Date();
  const timeStr = now.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString('pt-PT', { weekday: 'long', day: '2-digit', month: '2-digit' });

  shell('Início', `<section class="content home-content">
    ${licenseHtml}
    <div class="home-columns">
      <div class="home-column">
        <article class="home-card" data-open="live"><span class="emoji">📺</span><h2>TV ao vivo</h2><p>Canais, categorias e programação</p></article>
      </div>
      <div class="home-column">
        <article class="home-card" data-open="movies"><span class="emoji">🎬</span><h2>Filmes</h2><p>Catálogo completo e pesquisa</p></article>
        <button class="quick-button shortcut" data-action="playlists">☷ &nbsp; Listas de reprodução</button>
      </div>
      <div class="home-column">
        <article class="home-card" data-open="series"><span class="emoji">🎞️</span><h2>Séries</h2><p>Temporadas e episódios</p></article>
        <div class="quick-row">
          <button class="quick-button half" data-open="catchup">◴ &nbsp; Catch Up</button>
          <button class="quick-button half" data-open="favorites">♡ &nbsp; Favoritos</button>
        </div>
      </div>
    </div>
  </section><footer class="footer"><span>Lista ativa: ${esc(playlist?.name || 'Nenhuma')}</span><div class="footer-clock"><span class="footer-time">${timeStr}</span><span class="footer-date">${dateStr}</span></div></footer>`);

  // Atualizar relógio a cada minuto
  if (window.homeClockInterval) clearInterval(window.homeClockInterval);
  window.homeClockInterval = setInterval(() => {
    const now = new Date();
    const timeEl = document.querySelector('.footer-time');
    const dateEl = document.querySelector('.footer-date');
    if (timeEl) timeEl.textContent = now.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
    if (dateEl) dateEl.textContent = now.toLocaleDateString('pt-PT', { weekday: 'long', day: '2-digit', month: '2-digit' });
  }, 60000);

  app.querySelectorAll('[data-open]').forEach(card => card.addEventListener('click', () => {
    const section = card.dataset.open;
    if (section === 'live') showLive();
    if (section === 'movies') showCatalog('Filmes');
    if (section === 'series') showCatalog('Séries');
    if (section === 'catchup') showCatchup();
    if (section === 'favorites' || section === 'history') showSaved(section);
  }));
  app.querySelectorAll('[data-action="playlists"]').forEach(btn => btn.addEventListener('click', () => routeAction('playlists')));
}

function showSplash(next) {
  app.innerHTML = `<main class="splash"><img class="splash-logo" src="../tugaiptv-logo-proposta.svg" alt="Tuga IPTV"><div class="spinner"></div></main>`;
  setTimeout(next, 3000);
}

function showPairing() {
  state.route = 'pairing';
  const serviceUrl = state.settings.serviceUrl || SERVICE_DEFAULT;
  const isTrial = state.settings.licenseTrial;
  const expiresAt = state.settings.licenseExpiresAt || 0;
  let trialHtml = '';
  if (isTrial && expiresAt > 0) {
    const remaining = expiresAt - Date.now();
    const days = Math.max(0, Math.ceil(remaining / 86400000));
    trialHtml = `<div class="pair-banner trial">${days === 1 ? 'Trial gratuito: falta 1 dia · depois, 4,99 €/mês' : `Trial gratuito: faltam ${days} dias · depois, 4,99 €/mês`}</div>`;
  } else if (expiresAt > 0) {
    trialHtml = `<div class="pair-banner active">Licença ativa · 4,99 €/mês após o período de teste</div>`;
  } else {
    trialHtml = `<div class="pair-banner active">Licença ativa</div>`;
  }

  const html = `<section class="content pairing-content">
    <header class="pair-header">
      <div class="pair-brand">
        <img src="../tugaiptv-logo-proposta.svg" alt="TugaIPTV" class="pair-logo">
        <div class="pair-brand-text">
          <span class="pair-brand-tuga">Tuga</span><span class="pair-brand-iptv">IPTV</span>
        </div>
      </div>
      <span class="pair-online" title="Online" aria-label="Online">●</span>
    </header>
    ${trialHtml}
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
        <button id="pair-website" class="pair-website-btn">${serviceUrl ? '⌁  Abrir website de gestão' : '⌁  Configurar website'}</button>
        <button id="pair-local" class="pair-btn outline pair-local-btn">＋  Adicionar lista pela aplicação</button>
        <div class="pair-qr-placeholder" aria-label="Código QR">O código QR será apresentado<br>quando o website estiver disponível.</div>
      </div>
    </div>
    <p id="pair-status" class="status-text"></p>
  </section>`;

  shell('Associar dispositivo', html);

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
  $('#pair-website').onclick = () => {
    const url = state.settings.serviceUrl || SERVICE_DEFAULT;
    if (url && !url.includes('tugaiptv.workers.dev')) {
      window.tuga.openExternal(url);
    } else {
      showServiceUrlDialog();
    }
  };

  // Local playlist button
  $('#pair-local').onclick = () => {
    state.settings.setupDone = true;
    saveSettings().then(() => showPlaylists());
  };

  // Continue button
  $('#pair-continue').onclick = async () => {
    state.settings.setupDone = true;
    await saveSettings();
    showHome();
  };

  // Refresh button - sync
  $('#pair-refresh').onclick = () => syncWebsite(true);

  // Cancel button
  $('#pair-cancel').onclick = () => showHome();
}

function showServiceUrlDialog() {
  const current = state.settings.serviceUrl || SERVICE_DEFAULT;
  const input = prompt('Introduz o endereço do serviço TugaIPTV (https://...):', current);
  if (input && input.trim()) {
    const url = input.trim().replace(/\/+$/, '');
    if (!url.startsWith('https://')) {
      alert('Usa um endereço https:// para proteger a chave e os dados da lista.');
      return;
    }
    state.settings.serviceUrl = url;
    saveSettings().then(() => showPairing());
  }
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

async function syncWebsite(showStatus = false) {
  const status = $('#pair-status');
  if (status) status.textContent = 'A sincronizar…';
  try {
    const base = (state.settings.serviceUrl || SERVICE_DEFAULT).replace(/\/+$/, '');
    let token = state.settings.serviceToken || '';
    if (!token) {
      const login = await requestJson(`${base}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mac: state.settings.mac, key: state.settings.key }),
      });
      token = login.token;
      state.settings.serviceToken = token;
    }
    const result = await requestJson(`${base}/api/app/playlists`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const local = state.playlists.filter(item => item.source !== 'site');
    const remote = (result.playlists || []).map(item => ({ ...item, source: 'site' }));
    state.playlists = [...remote, ...local];
    const activeRemote = remote.find(item => item.active);
    if (activeRemote) state.settings.activeId = activeRemote.id;
    await saveSettings();
    if (status) status.textContent = 'Listas sincronizadas com o portal.';
    if (showStatus) setTimeout(() => { if ($('#pair-status')) $('#pair-status').textContent = `${remote.length} listas sincronizadas.`; }, 250);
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
  $('#sync-playlists').onclick = () => refreshPortalPlaylists(true);
  app.querySelectorAll('[data-use], [data-activate]').forEach(btn => {
    const id = btn.dataset.use || btn.dataset.activate;
    const fromSite = btn.hasAttribute('data-activate');
    btn.onclick = async () => {
      if (fromSite) {
        await activatePortalPlaylist(id);
      } else {
        state.settings.activeId = id;
        await saveSettings();
      }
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

async function refreshPortalPlaylists(notify) {
  const syncBtn = $('#sync-playlists');
  if (syncBtn) { syncBtn.disabled = true; syncBtn.textContent = 'A sincronizar…'; }
  try {
    const oldActive = state.settings.activeId;
    await syncWebsite(false);
    showPlaylists();
    if (notify) {
      const status = $('#playlist-status');
      if (status) status.textContent = 'Listas do portal atualizadas.';
    }
    if (oldActive !== state.settings.activeId) {
      await preloadActivePlaylist(true);
    }
  } finally {
    if (syncBtn) { syncBtn.disabled = false; syncBtn.textContent = '↻  Atualizar'; }
  }
}

async function activatePortalPlaylist(id) {
  const status = $('#playlist-status');
  try {
    const result = await requestJson(`${apiBase()}&action=activate_playlist&playlist_id=${enc(id)}`, { timeout: 30000 });
    if (result.success) {
      state.settings.activeId = id;
      await saveSettings();
      if (status) status.textContent = 'Lista ativada.';
    } else {
      if (status) status.textContent = result.message || 'Falha ao ativar lista.';
    }
  } catch (e) {
    if (status) status.textContent = e.message;
  }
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
      await requestJson(`${apiBase()}&action=update_playlist&playlist_id=${enc(existing.id)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item)
      });
      if (existing.id === state.settings.activeId) await preloadActivePlaylist(true);
    } else if (isEdit) {
      const idx = state.playlists.findIndex(p => p.id === existing.id);
      if (idx >= 0) { item.id = existing.id; state.playlists[idx] = item; }
      if (existing.id === state.settings.activeId) await preloadActivePlaylist(true);
    } else {
      item.id = crypto.randomUUID().replaceAll('-', '');
      state.playlists.unshift(item);
      state.settings.activeId = item.id;
    }

    await saveSettings();
    modal.remove();
    showPlaylists();
    if (!isEdit || fromSite) {
      const status = $('#playlist-status');
      if (status) status.textContent = isEdit ? 'Lista atualizada.' : 'Lista guardada; a carregar canais, filmes e séries…';
      if (!fromSite) loadPlaylistCatalog().catch(e => { const s = $('#playlist-status'); if (s) s.textContent = e.message; });
    }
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
      requestJson(`${apiBase()}&action=delete_playlist&playlist_id=${enc(id)}`, { method: 'POST' })
        .then(() => showPlaylists())
        .catch(e => { const s = $('#playlist-status'); if (s) s.textContent = e.message; });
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
      loadPlaylistCatalog().catch(error => { const status = $('#playlist-status'); if (status) status.textContent = error.message; });
    } catch (e) { error.textContent = e.message; }
  };
}

function showCatalogIntro(message) {
  return `<div class="empty-state">${esc(message)}</div>`;
}

const liveTypes = { live: 'TV ao vivo', movie: 'Filmes', series: 'Séries' };
function categoryList(items, selected, action) {
  const counts = categoryCounts(items);
  const rows = [['Todos', items.length], ...[...counts.entries()].sort((a,b) => a[0].localeCompare(b[0], 'pt'))];
  return rows.map(([name, count]) => `<button class="row ${name === selected ? 'selected' : ''}" data-${action}="${esc(name)}"><span class="row-name">${esc(name)}</span><span class="count">${count}</span></button>`).join('');
}
function liveItemUrl(item) {
  if (item.url) return item.url;
  const s = xtreamSource();
  return `${s.server}/live/${enc(s.username)}/${enc(s.password)}/${enc(item.stream_id)}.${enc(item.container_extension || 'ts')}`;
}
function vodItemUrl(item) {
  if (item.url) return item.url;
  const s = xtreamSource();
  return `${s.server}/movie/${enc(s.username)}/${enc(s.password)}/${enc(item.stream_id)}.${enc(item.container_extension || 'mp4')}`;
}
function normalized(item, kind) {
  return { ...item, id: String(item.stream_id || item.series_id || item.id || crypto.randomUUID()), title: item.name || item.title || 'Sem título', category: item.category_name || item.category || 'Outros', logo: item.stream_icon || item.cover || item.logo || '', kind };
}
async function loadPlaylistCatalog() {
  const playlist = activePlaylist();
  if (!playlist) throw new Error('Adiciona uma lista de reprodução primeiro.');
  if (playlist._loaded) return;
  const loading = $('#catalog-loading'); if (loading) loading.textContent = 'A carregar canais e catálogo…';
  if (playlist.type === 'm3u' && !xtreamSource(playlist)) {
    const data = parseM3u(await requestText(playlist.url, { timeout: 180000 }));
    playlist.epgUrl = data.epgUrl;
    playlist.live = data.entries.filter(x => x.kind === 'live').map((x,i) => normalized({ ...x, stream_id: x.url, name: x.title }, 'live'));
    playlist.movies = data.entries.filter(x => x.kind === 'movie').map((x,i) => normalized({ ...x, stream_id: x.url, name: x.title }, 'movie'));
    playlist.series = data.entries.filter(x => x.kind === 'series').map((x,i) => normalized({ ...x, series_id: x.url, name: x.title }, 'series'));
  } else {
    const groups = await Promise.all(['get_live_categories','get_vod_categories','get_series_categories'].map(action => xtreamAction(action)));
    const cats = groups.map(rows => Array.isArray(rows) ? rows : []);
    const liveCat = new Map(cats[0].map(x => [String(x.category_id), x.category_name]));
    const vodCat = new Map(cats[1].map(x => [String(x.category_id), x.category_name]));
    const seriesCat = new Map(cats[2].map(x => [String(x.category_id), x.category_name]));
    const [live,movies,series] = await Promise.all(['get_live_streams','get_vod_streams','get_series'].map(action => xtreamAction(action)));
    playlist.live = (Array.isArray(live) ? live : []).map(x => normalized({ ...x, category_name: liveCat.get(String(x.category_id)) || 'Outros' }, 'live'));
    playlist.movies = (Array.isArray(movies) ? movies : []).map(x => normalized({ ...x, category_name: vodCat.get(String(x.category_id)) || 'Outros' }, 'movie'));
    playlist.series = (Array.isArray(series) ? series : []).map(x => normalized({ ...x, category_name: seriesCat.get(String(x.category_id)) || 'Outros' }, 'series'));
  }
  playlist._loaded = true;
  await saveSettings();
  if (loading) loading.textContent = `Carregados: ${playlist.live.length} canais · ${playlist.movies.length} filmes · ${playlist.series.length} séries`;
}
function showLive() {
  state.route = 'live'; state.showingGuide = false;
  const playlist = activePlaylist();
  const liveChannels = playlist?.live || [];
  state.liveChannels = liveChannels;

  const header = `<header class="topbar"><button class="back-button" data-action="home">‹</button><div class="brand" style="min-width:0"><span class="page-title" style="font-size:19px;font-weight:700;color:var(--gold)">TV ao vivo</span></div><span style="color:var(--green);font-size:12px;font-weight:700">●</span></header>`;

  const categoriesHtml = renderCategoriesHtml(liveChannels);
  const channelsHtml = renderChannelsHtml(liveChannels, '');

  shell('TV ao vivo', `${header}<section class="content live-layout" style="padding:6px;height:calc(100vh - 76px)">
    <div class="live-col">
      <input id="category-search" class="live-search" placeholder="Pesquisar categoria     ⌕">
      <div class="live-scroll" id="categories">${categoriesHtml}</div>
    </div>
    <div class="live-col">
      <input id="channel-search" class="live-search" placeholder="Pesquisar canais     ⌕">
      <div class="live-scroll" id="channels">${channelsHtml}</div>
    </div>
    <div class="live-col live-preview" id="live-preview">
      ${renderPreviewHtml()}
    </div>
  </section><div id="catalog-loading" class="status-text"></div>`);

  bindLiveEvents();
  loadPlaylistCatalog().then(() => {
    state.liveChannels = activePlaylist().live || [];
    $('#categories').innerHTML = renderCategoriesHtml(state.liveChannels);
    $('#channels').innerHTML = renderChannelsHtml(state.liveChannels, '');
    bindLiveListEvents();
    renderPreview();
  }).catch(e => { const el=$('#catalog-loading'); if(el) el.textContent=e.message; });
}
function renderLiveCategories() {
  const el=$('#categories'); if(!el)return; el.innerHTML=categoryList(state.liveChannels,state.selectedCategory,'category');
  el.querySelectorAll('[data-category]').forEach(b=>b.onclick=()=>{state.selectedCategory=b.dataset.category;renderLiveCategories();renderChannels();});
}
function renderChannels() {
  const el=$('#channels'); if(!el)return;
  const q=($('#channel-search')?.value||'').toLowerCase();
  const list=state.liveChannels.filter(x=>(state.selectedCategory==='Todos'||x.category===state.selectedCategory)&&x.title.toLowerCase().includes(q));
  el.innerHTML=list.map(x=>`<button class="row ${state.selectedChannel?.id===x.id?'selected':''}" data-channel="${esc(x.id)}">${logoOrIcon(x.logo)}<span class="row-name">${esc(x.title)}</span></button>`).join('')||showCatalogIntro('Não há canais nesta categoria.');
  el.querySelectorAll('[data-channel]').forEach(b=>b.onclick=()=>selectChannel(list.find(x=>x.id===b.dataset.channel)));
}
async function selectChannel(item) {
  state.selectedChannel=item; renderChannels(); const title=$('#preview-title'); if(title)title.textContent=item.title;
  const video=$('#preview-video'); if(video){ try { if(state.previewPlayer)state.previewPlayer.destroy(); const url=await window.tuga.proxyUrl(liveItemUrl(item),item.headers||{}); video.src=url; await video.play(); state.previewPlayer=video; } catch {} }
  const box=$('#preview-epg'); if(box)box.textContent='A procurar programação…';
  try { let active=[]; if(xtreamSource()){const data=await xtreamAction('get_short_epg',{stream_id:item.stream_id,limit:'5'});const entries=Array.isArray(data)?data:(data.epg_listings||[]);const now=Date.now();active=entries.map(x=>({title:decodeEpg(x.title),desc:decodeEpg(x.description),start:getEpoch(x,'start_timestamp','start'),end:getEpoch(x,'stop_timestamp','end')})).filter(x=>x.end>now).slice(0,4);}else{active=await loadM3uEpg(item);} if(box)box.innerHTML=active.length?active.map(x=>`<div><b>${formatTime(x.start)}–${formatTime(x.end)} · ${esc(x.title)}</b><br>${esc(x.desc)}</div>`).join('<br>'):'Sem informação de programação.'; } catch { if(box)box.textContent='Sem informação de programação.'; }
  const play=$('#play-live'); if(play)play.onclick=()=>playMedia(item.title,liveItemUrl(item),true,item.headers||{});
}
function parseXmlTvTime(value){const match=String(value||'').match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?/);if(!match)return 0;const offset=match[7]?`${match[7]}${match[8]}:${match[9]}`:'Z';return Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${offset}`)||0;}
async function loadM3uEpg(channel){const address=activePlaylist()?.epgUrl;if(!address||!channel.epgId)throw new Error('Esta lista não tem um endereço EPG associado ao canal.');const text=await requestText(address,{timeout:180000});const xml=new DOMParser().parseFromString(text,'application/xml');if(xml.querySelector('parsererror'))throw new Error('O ficheiro EPG não é XML válido.');const now=Date.now();return [...xml.querySelectorAll(`programme[channel="${CSS.escape(channel.epgId)}"]`)].map(node=>({title:node.querySelector('title')?.textContent?.trim()||'',desc:node.querySelector('desc')?.textContent?.trim()||'',start:parseXmlTvTime(node.getAttribute('start')),end:parseXmlTvTime(node.getAttribute('stop'))})).filter(x=>x.title&&x.end>now).sort((a,b)=>a.start-b.start).slice(0,4);}
function mediaCard(item, kind) { const image=item.logo||''; return `<article class="media-card" data-media="${esc(item.id)}" data-kind="${kind}"><div class="poster">${image?`<img loading="lazy" src="${esc(image)}" onerror="this.remove()">`:'▶'}</div><div class="media-caption">${esc(item.title)}</div></article>`; }
function showCatalog(title) {
  const kind=title==='Filmes'?'movie':'series'; state.route=kind; const playlist=activePlaylist();
  shell(title,`<section class="content catalog-layout"><aside class="panel"><input id="category-search" class="search" placeholder="Pesquisar categoria"><div id="catalog-categories" class="scroll-list"></div></aside><section class="panel"><div class="toolbar-row"><input id="catalog-search" class="search" placeholder="Pesquisar ${title.toLowerCase()}"><span class="pill" id="catalog-count">0</span></div><div id="catalog-grid" class="items-grid"></div></section></section><div id="catalog-loading" class="status-text">A preparar catálogo…</div>`,'');
  loadPlaylistCatalog().then(()=>{state[ kind==='movie'?'movies':'series']=playlist[kind==='movie'?'movies':'series']||[]; renderVideoCatalog(kind);}).catch(e=>{const el=$('#catalog-loading');if(el)el.textContent=e.message;});
  bindLibraryEvents();
}
function renderVideoCatalog(kind) {
  const list=kind==='movie'?state.movies:state.series; const selected=kind==='movie'?state.selectedMovieCategory:state.selectedSeriesCategory;
  const cats=$('#catalog-categories'),grid=$('#catalog-grid'); if(!cats||!grid)return;
  cats.innerHTML=categoryList(list,selected,'catalog-category');
  cats.querySelectorAll('[data-catalog-category]').forEach(b=>b.onclick=()=>{if(kind==='movie')state.selectedMovieCategory=b.dataset.catalogCategory;else state.selectedSeriesCategory=b.dataset.catalogCategory;renderVideoCatalog(kind);});
  const q=($('#catalog-search')?.value||'').toLowerCase(); const filtered=list.filter(x=>(selected==='Todos'||x.category===selected)&&x.title.toLowerCase().includes(q));
  $('#catalog-count').textContent=String(filtered.length); grid.innerHTML=filtered.map(x=>mediaCard(x,kind)).join('')||showCatalogIntro('Não foram encontrados títulos.');
  grid.querySelectorAll('[data-media]').forEach(card=>card.onclick=()=>openVideoDetail(filtered.find(x=>x.id===card.dataset.media),kind));
}
async function openVideoDetail(item,kind) {
  if(kind==='movie'){playMedia(item.title,vodItemUrl(item),false);return;}
  state.route='series-detail'; const body=`<section class="content"><div class="info-page"><button id="detail-back" class="secondary">‹ Voltar às séries</button><h1>${esc(item.title)}</h1><p>${esc(item.plot||'')}</p><div id="seasons" class="seasons">A carregar temporadas…</div><div id="episodes"></div></div></section>`;
  shell('Séries',body); $('#detail-back').onclick=()=>showCatalog('Séries');
  try { const data=await xtreamAction('get_series_info',{series_id:item.id}); const info=data.info||{}; const episodes=data.episodes||{}; const seasons=Object.keys(episodes).sort((a,b)=>Number(a)-Number(b)); const area=$('#seasons');
    if(!seasons.length){area.textContent='Não foram encontradas temporadas.';return;}
    area.innerHTML=seasons.map((s,i)=>`<button class="season-button ${i===0?'selected':''}" data-season="${esc(s)}">Temporada ${esc(s)}</button>`).join('');
    area.querySelectorAll('[data-season]').forEach(b=>b.onclick=()=>{area.querySelectorAll('.season-button').forEach(x=>x.classList.toggle('selected',x===b));renderEpisodes(episodes[b.dataset.season],item);});
    renderEpisodes(episodes[seasons[0]],item);
  } catch(e){$('#episodes').textContent=e.message;}
}
function renderEpisodes(episodes,series) { const root=$('#episodes'); if(!root)return; root.innerHTML=(episodes||[]).map((ep,i)=>{const season=ep.season||ep.season_number||'';const num=ep.episode_num||ep.episode_number||i+1;const sn=String(season).padStart(2,'0'),en=String(num).padStart(2,'0'); const ext=ep.container_extension||'mp4'; const s=xtreamSource(); const url=ep.url||`${s.server}/series/${enc(s.username)}/${enc(s.password)}/${enc(ep.id)}.${enc(ext)}`; return `<div class="episode-row" data-episode="${i}"><b>S${sn}E${en} · ${esc(ep.title||`Episódio ${num}`)}</b><br><span class="count">${esc(ep.info?.plot||'')}</span></div>`;}).join('')||'Sem episódios.';
  root.querySelectorAll('[data-episode]').forEach((b,i)=>b.onclick=()=>{const ep=episodes[i],s=xtreamSource(),ext=ep.container_extension||'mp4'; const url=ep.url||`${s.server}/series/${enc(s.username)}/${enc(s.password)}/${enc(ep.id)}.${enc(ext)}`;playMedia(`${series.title} · S${String(ep.season||'1').padStart(2,'0')}E${String(ep.episode_num||i+1).padStart(2,'0')}`,url,false);});
}
function showCatchup() { state.route='catchup'; shell('Catch Up',`<section class="content live-layout"><aside class="list-panel"><h3>Categorias</h3><div id="catch-categories" class="scroll-list"></div></aside><aside class="list-panel"><h3>Canais com gravações</h3><div id="catch-channels" class="scroll-list"></div></aside><section class="panel"><h3 id="catch-title">Escolhe um canal</h3><div id="catch-programs" class="scroll-list"></div></section></section><div id="catalog-loading" class="status-text">A carregar canais Catch Up…</div>`);
  loadPlaylistCatalog().then(()=>{const pl=activePlaylist();state.catchupChannels=(pl.live||[]).filter(x=>x.hasArchive||Number(x.tv_archive||x.catchupDays)>0);state.catchupCategories=[...new Set(state.catchupChannels.map(x=>x.category))];$('#catch-categories').innerHTML=state.catchupCategories.map(x=>`<button class="row" data-catch-cat="${esc(x)}">${esc(x)}</button>`).join('')||'A lista não indica canais com Catch Up.';$('#catch-categories').querySelectorAll('[data-catch-cat]').forEach(b=>b.onclick=()=>renderCatchChannels(b.dataset.catchCat));if(state.catchupCategories[0])renderCatchChannels(state.catchupCategories[0]);const l=$('#catalog-loading');if(l)l.textContent='';}).catch(e=>$('#catalog-loading').textContent=e.message);
}
function renderCatchChannels(category){const root=$('#catch-channels');root.innerHTML=state.catchupChannels.filter(x=>x.category===category).map(x=>`<button class="row" data-catch-channel="${esc(x.id)}">${esc(x.title)}</button>`).join('');root.querySelectorAll('[data-catch-channel]').forEach(b=>b.onclick=()=>loadCatchPrograms(state.catchupChannels.find(x=>x.id===b.dataset.catchChannel)));}
async function loadCatchPrograms(channel){$('#catch-title').textContent=channel.title;$('#catch-programs').textContent='A carregar programas…';try{const data=await xtreamAction('get_simple_data_table',{stream_id:channel.stream_id});const list=Array.isArray(data)?data:(data.epg_listings||[]);const root=$('#catch-programs');root.innerHTML=list.map((x,i)=>`<div class="episode-row" data-catch-prog="${i}"><b>${esc(decodeEpg(x.title))}</b><br>${formatTime(getEpoch(x,'start_timestamp','start'),true)} · ${esc(decodeEpg(x.description||''))}</div>`).join('')||'Não há programas disponíveis.';root.querySelectorAll('[data-catch-prog]').forEach((b,i)=>b.onclick=()=>{const p=list[i],s=xtreamSource(),start=getEpoch(p,'start_timestamp','start')/1000,duration=Math.max(1,Math.ceil((getEpoch(p,'stop_timestamp','end')-getEpoch(p,'start_timestamp','start'))/60000));const url=`${s.server}/timeshift/${enc(s.username)}/${enc(s.password)}/${duration}/${formatTimeshift(start)}/${enc(channel.stream_id)}.ts`;playMedia(`${channel.title} · ${decodeEpg(p.title)}`,url,true);});}catch(e){$('#catch-programs').textContent=e.message;}}
function formatTimeshift(seconds){const d=new Date(seconds*1000);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}%3A${String(d.getHours()).padStart(2,'0')}-${String(d.getMinutes()).padStart(2,'0')}`;}
function bindLibraryEvents(){const cat=$('#category-search');if(cat)cat.oninput=()=>{document.querySelectorAll('#categories .row,#catalog-categories .row').forEach(x=>x.classList.toggle('hidden',!x.textContent.toLowerCase().includes(cat.value.toLowerCase())));};const q=$('#channel-search');if(q)q.oninput=renderChannels;const search=$('#catalog-search');if(search)search.oninput=()=>renderVideoCatalog(state.route==='movie'?'movie':'series');}
function playMedia(title,url,isLive=false,headers={}) {
  const overlay=$('#player-overlay'),video=$('#player-video'); state.playback={title,url,isLive,headers}; overlay.classList.remove('hidden');$('#player-title').textContent=title;$('#player-epg').textContent='';$('#player-error').textContent='';$('#player-live-badge').classList.toggle('hidden',!isLive);$('#player-seek').disabled=isLive;
  if(state.playerEngine){state.playerEngine.destroy();state.playerEngine=null;}if(state.hlsEngine){state.hlsEngine.destroy();state.hlsEngine=null;}video.pause();video.removeAttribute('src');video.load();
  window.tuga.proxyUrl(url,headers).then(proxy=>{if(/\.m3u8($|\?)/i.test(url)&&window.Hls&&Hls.isSupported()){state.hlsEngine=new Hls();state.hlsEngine.loadSource(proxy);state.hlsEngine.attachMedia(video);state.hlsEngine.on(Hls.Events.MANIFEST_PARSED,()=>video.play().catch(()=>{}));}else if(window.mpegts&&mpegts.isSupported()&&(/\.ts($|\?)/i.test(url)||isLive)){state.playerEngine=mpegts.createPlayer({type:'mpegts',url:proxy,isLive,hasAudio:true},{enableWorker:true,lazyLoad:false,stashInitialSize:128});state.playerEngine.attachMediaElement(video);state.playerEngine.load();state.playerEngine.play().catch(()=>{});state.playerEngine.on(mpegts.Events.ERROR,(_t,_d,detail)=>$('#player-error').textContent=detail||'Erro na transmissão');}else{video.src=proxy;video.play().catch(()=>{});}}).catch(e=>$('#player-error').textContent=e.message);
  $('#player-quality').textContent='A detetar qualidade…';video.onloadedmetadata=()=>$('#player-quality').textContent=video.videoHeight?`${video.videoHeight}p`:'Qualidade indisponível';
}
function closePlayer(){const video=$('#player-video');video.pause();video.removeAttribute('src');if(state.playerEngine)state.playerEngine.destroy();if(state.hlsEngine)state.hlsEngine.destroy();state.playerEngine=state.hlsEngine=null;$('#player-overlay').classList.add('hidden');}
function showSaved(which){state.route=which;const ids=new Set(state.settings[which]||[]);const all=[...(activePlaylist()?.live||[]),...(activePlaylist()?.movies||[]),...(activePlaylist()?.series||[])];const list=all.filter(x=>ids.has(x.id));shell(which==='favorites'?'Favoritos':'Histórico',`<section class="content"><div class="items-grid">${list.map(x=>mediaCard(x,x.kind)).join('')||showCatalogIntro('Ainda não há conteúdos.')}</div></section>`);}
function showError(message){app.innerHTML=`<main class="splash"><div class="brand-mark large">T</div><h1>Tuga IPTV</h1><p>${esc(message)}</p><button id="retry" class="primary">Tentar novamente</button></main>`;$('#retry').onclick=boot;}
async function boot(){try{state.settings=await window.tuga.readSettings();state.playlists=state.settings.playlists||[];if(!state.settings.mac||!state.settings.key)Object.assign(state.settings,randomDeviceIdentity());if(!state.settings.setupDone){await saveSettings();showSplash(showPairing);return;}showSplash(showHome);}catch(e){showError(e.message||'Não foi possível iniciar a aplicação.');}}
$('#player-close').onclick=closePlayer;$('#player-play-pause').onclick=()=>{const v=$('#player-video');if(v.paused)v.play();else v.pause();};$('#player-fullscreen').onclick=()=>{const v=$('#player-video');if(document.fullscreenElement)document.exitFullscreen();else v.requestFullscreen?.();};$('#player-favorite').onclick=async()=>{if(!state.playback)return;const id=state.playback.id||state.playback.url;const list=new Set(state.settings.favorites||[]);list.has(id)?list.delete(id):list.add(id);state.settings.favorites=[...list];await saveSettings();};$('#player-external').onclick=()=>state.playback&&window.tuga.openExternal(state.playback.url);
$('#volume-slider').oninput=e=>{const value=Number(e.target.value);$('#player-video').volume=value/100;$('#volume-value').textContent=`${value}%`;};$('#brightness-slider').oninput=e=>{const value=Number(e.target.value);$('#player-video').style.filter=`brightness(${value/100})`;$('#brightness-value').textContent=`${value}%`;};$('#player-seek').oninput=e=>{const v=$('#player-video');if(v.duration)v.currentTime=v.duration*Number(e.target.value)/1000;};$('#player-video').ontimeupdate=()=>{const v=$('#player-video');if(!v.duration)return;$('#player-seek').value=String(Math.round(v.currentTime/v.duration*1000));$('#player-current-time').textContent=formatTime(v.currentTime*1000);$('#player-duration').textContent=formatTime(v.duration*1000);};$('#player-back-15').onclick=()=>{const v=$('#player-video');if(Number.isFinite(v.duration))v.currentTime=Math.max(0,v.currentTime-15);};$('#player-forward-15').onclick=()=>{const v=$('#player-video');if(Number.isFinite(v.duration))v.currentTime=Math.min(v.duration,v.currentTime+15);};
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#player-overlay').classList.contains('hidden'))closePlayer();if(e.key===' '&&document.activeElement.tagName!=='INPUT'){e.preventDefault();$('#player-play-pause').click();}});
boot();
