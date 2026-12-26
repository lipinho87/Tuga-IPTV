// Listas de reprodução e ecrã de carregamento: réplica do PlaylistActivity do Android.
const playlistType = item => (item.type === 'xtream' ? 'Xtream Codes' : 'URL M3U');

function showPlaylists(back = showHome) {
  state.playlistsBack = back;
  renderPlaylists();
  if (activePlaylist()) preloadCatalogs();
  syncPlaylists(false);
}

function renderPlaylists() {
  openPage('playlists', 'playlists-page', `
    <header class="playlists-header">
      <button id="page-back" class="playlists-back" title="Voltar">‹</button><h1>Listas de reprodução</h1>
      <button id="sync-playlists" class="outline-button"></button><button id="add-playlist" class="outline-button">＋  Adicionar lista</button>
    </header>
    <p class="playlists-intro">Adiciona a tua lista ou toca Atualizar para importar uma lista guardada no portal. As listas existentes mantêm-se quando atualizas a app.</p>
    <div class="playlists-rows">${state.playlists.map(item => {
      const active = item.id === state.settings.activeId;
      return `<div class="playlist-row${active ? ' active' : ''}" data-id="${esc(item.id)}">
        <span class="playlist-icon">♫</span>
        <div class="playlist-text"><b translate="no">${esc(item.name || 'Lista IPTV')}</b><small>${playlistType(item)}${active ? '  •  <span>Ativa</span>' : ''}<span data-expiry="${esc(item.id)}"></span></small></div>
        <button class="outline-button" data-use>${active ? 'Ativa' : 'Usar'}</button>
        <button class="playlist-action" data-edit title="Editar">✎</button>
        <button class="playlist-action remove" data-delete title="Remover">×</button>
      </div>`;
    }).join('') || '<p class="playlists-empty">Ainda não tens listas. Toca em ‘Adicionar lista’ para começar.</p>'}</div>`, () => state.playlistsBack());
  refreshExpiry(state.playlists);
  updateSyncButton();
  $('#sync-playlists').onclick = () => syncPlaylists(true);
  $('#add-playlist').onclick = choosePlaylistType;
  $('.playlists-rows').onclick = event => {
    const button = event.target.closest('button');
    const item = button && state.playlists.find(playlist => playlist.id === button.closest('.playlist-row').dataset.id);
    if (!item) return;
    if ('edit' in button.dataset) showPlaylistDialog(item);
    else if ('delete' in button.dataset) confirmRemovePlaylist(item);
    else { button.disabled = true; usePlaylist(item); }
  };
}

const refreshPlaylistsPage = () => { if (state.route === 'playlists') renderPlaylists(); };

function updateSyncButton() {
  const button = $('#sync-playlists');
  if (!button) return;
  button.disabled = Boolean(state.syncingPlaylists);
  button.textContent = state.syncingPlaylists ? 'A sincronizar…' : '↻  Atualizar';
}

async function syncPlaylists(notify) {
  if (state.syncingPlaylists) return;
  state.syncingPlaylists = true;
  updateSyncButton();
  const before = activePlaylist();
  let message = 'Listas do portal atualizadas.';
  try {
    await syncPortalPlaylists();
    // A sincronização automática não troca uma lista local escolhida neste computador.
    if (!notify && before && before.source !== 'site' && state.playlists.some(item => item.id === before.id)) {
      state.settings.activeId = before.id;
      await saveSettings();
    }
  } catch (error) {
    message = error.message || 'Falha ao sincronizar.';
  }
  state.syncingPlaylists = false;
  if (state.route !== 'playlists') return;
  renderPlaylists();
  if (notify) showToast(message);
  if ((before?.id || '') !== (state.settings.activeId || '') && !document.querySelector('.modal-backdrop')) loadActivePlaylist();
}

async function usePlaylist(item) {
  try {
    if (item.source === 'site') {
      await portalRequest(`/api/playlists/${enc(item.id)}/active`, 'PUT');
      await syncPortalPlaylists();
    } else {
      state.settings.activeId = item.id;
      await saveSettings();
    }
  } catch (error) {
    refreshPlaylistsPage();
    showToast(error.message);
    return;
  }
  if (state.route !== 'playlists') return;
  showToast(`Lista ativa: ${item.name}`);
  loadActivePlaylist();
}

// ----- Janelas -----
function playlistModal(className, html) {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop playlist-modal';
  modal.innerHTML = `<div class="modal ${className}">${html}</div>`;
  modal.onkeydown = event => { if (event.key === 'Escape') modal.remove(); };
  modal.onclick = event => { if (event.target.closest('[data-close]')) modal.remove(); };
  document.body.append(modal);
  return modal;
}

function choosePlaylistType() {
  const modal = playlistModal('playlist-types', `<h2>Que tipo de lista queres adicionar?</h2>
    <button data-type="m3u">URL M3U</button><button data-type="xtream">Xtream Codes API</button>
    <div class="modal-actions"><button class="text-button" data-close>Fechar</button></div>`);
  modal.querySelectorAll('[data-type]').forEach(button => {
    button.onclick = () => { modal.remove(); showPlaylistDialog(null, button.dataset.type); };
  });
  modal.querySelector('[data-type]').focus();
}

const PLAYLIST_FIELDS = {
  m3u: [['name', 'Nome da lista', 'Ex.: A minha lista'], ['url', 'URL M3U', 'https://servidor/lista.m3u']],
  xtream: [['name', 'Nome da lista', 'Ex.: A minha lista'], ['server', 'Endereço do servidor', 'https://servidor:porta'],
    ['username', 'Utilizador', 'Utilizador Xtream'], ['password', 'Palavra-passe', 'Palavra-passe Xtream']],
};

function showPlaylistDialog(existing, type = existing?.type || 'm3u') {
  const modal = playlistModal('playlist-dialog', `<h2>${existing ? 'Editar lista de reprodução' : 'Adicionar lista de reprodução'}</h2>
    <div class="playlist-tabs"><button class="outline-button" data-tab="m3u">URL M3U</button><button class="outline-button" data-tab="xtream">Xtream Codes API</button></div>
    <form class="playlist-form"><div id="playlist-fields"></div>
      <p>${existing?.source === 'site' ? 'As alterações serão sincronizadas com o serviço TugaIPTV.' : 'Os dados são guardados localmente neste dispositivo.'}</p>
      <button class="outline-button" id="playlist-save">${existing ? 'Guardar alterações' : 'Adicionar lista'}</button>
      <div id="playlist-error" role="alert"></div></form>
    <div class="modal-actions"><button class="text-button" data-close>Fechar</button></div>`);
  const values = { ...existing };
  const form = modal.querySelector('form');
  const render = next => {
    for (const input of form.querySelectorAll('input')) values[input.name] = input.value; // não perde o que já foi escrito
    type = next;
    modal.querySelectorAll('[data-tab]').forEach(tab => tab.classList.toggle('selected', tab.dataset.tab === type));
    modal.querySelector('#playlist-fields').innerHTML = PLAYLIST_FIELDS[type].map(([name, label, hint]) =>
      `<label>${label}<input name="${name}" ${name === 'password' ? 'type="password"' : ''} autocomplete="off" spellcheck="false" placeholder="${hint}" value="${esc(values[name])}"></label>`).join('');
    modal.querySelector('#playlist-error').textContent = '';
    form.querySelector('input').focus();
  };
  modal.querySelectorAll('[data-tab]').forEach(tab => { tab.onclick = () => render(tab.dataset.tab); });
  form.onsubmit = async event => {
    event.preventDefault();
    const save = modal.querySelector('#playlist-save');
    save.disabled = true;
    try {
      await savePlaylist(existing, readPlaylistForm(form, type), modal);
    } catch (error) {
      modal.querySelector('#playlist-error').textContent = error.message || 'Não foi possível guardar a lista';
      if (error.field) form.elements[error.field].focus();
    }
    save.disabled = false;
  };
  render(type);
}

function readPlaylistForm(form, type) {
  const value = name => form.elements[name].value.trim();
  const check = (valid, field, message) => { if (!valid) throw Object.assign(new Error(message), { field }); };
  const item = { name: value('name'), type };
  check(item.name, 'name', 'Escreve um nome para a lista');
  if (type === 'm3u') {
    item.url = value('url');
    check(/^https?:\/\/./i.test(item.url), 'url', 'Introduz um endereço HTTP ou HTTPS válido');
  } else {
    Object.assign(item, { server: value('server').replace(/\/+$/, ''), username: value('username'), password: form.elements.password.value });
    check(/^https?:\/\/./i.test(item.server), 'server', 'O servidor deve começar por http:// ou https://');
    check(item.username, 'username', 'Introduz o utilizador');
    check(item.password, 'password', 'Introduz a palavra-passe');
  }
  return item;
}

async function savePlaylist(existing, item, modal) {
  if (existing?.source === 'site') {
    await portalRequest(`/api/playlists/${enc(existing.id)}`, 'PUT', item);
    await syncPortalPlaylists();
  } else if (existing) {
    const index = state.playlists.findIndex(playlist => playlist.id === existing.id);
    if (index < 0) throw new Error('A lista já não existe neste dispositivo.');
    state.playlists[index] = { ...item, id: existing.id, source: existing.source || 'local' };
    await saveSettings();
  } else {
    const id = crypto.randomUUID().replaceAll('-', '');
    state.playlists.push({ ...item, id, source: 'local' });
    state.settings.activeId = id;
    await saveSettings();
  }
  modal.remove();
  if (state.route !== 'playlists') return;
  renderPlaylists();
  showToast(existing ? 'Lista atualizada.' : 'Lista guardada; a carregar canais, filmes e séries…');
  if (!existing || existing.id === state.settings.activeId) loadActivePlaylist();
}

function confirmRemovePlaylist(item) {
  const modal = playlistModal('playlist-remove', `<h2>Remover lista</h2><p><span>Queres remover esta lista deste dispositivo?</span><br><b translate="no">${esc(item.name)}</b></p>
    <div class="modal-actions"><button class="text-button" data-close>Cancelar</button><button class="text-button" id="playlist-remove">Remover</button></div>`);
  modal.querySelector('[data-close]').focus();
  modal.querySelector('#playlist-remove').onclick = async () => {
    modal.remove();
    try {
      if (item.source === 'site') {
        await portalRequest(`/api/playlists/${enc(item.id)}`, 'DELETE');
        await syncPortalPlaylists();
      } else {
        state.playlists = state.playlists.filter(playlist => playlist.id !== item.id);
        if (state.settings.activeId === item.id) state.settings.activeId = state.playlists[0]?.id || '';
        await saveSettings();
      }
    } catch (error) {
      showToast(error.message);
    }
    refreshPlaylistsPage();
  };
}

// ===== Ecrã de carregamento: logótipo, percentagem e barra =====
const LOADING_STAGES = [
  { kind: 'live', from: 5, to: 25, message: 'A carregar canais de TV ao vivo…' },
  { kind: 'movies', from: 25, to: 60, message: 'A carregar filmes…' },
  { kind: 'series', from: 60, to: 95, message: 'A carregar séries…' },
];
let loadingRun = 0;
let loadingStage = null;
let loadingPercent = 0;

async function preloadCatalogs() {
  for (const { kind } of LOADING_STAGES) await loadCatalog(kind).catch(() => {});
}

async function loadActivePlaylist() {
  const playlist = activePlaylist();
  if (!playlist) return;
  const run = ++loadingRun;
  const visible = () => run === loadingRun && state.route === 'playlist-loading';
  showLoadingScreen();
  const items = {};
  let failure = '';
  for (const stage of LOADING_STAGES) {
    if (run !== loadingRun || activePlaylist()?.id !== playlist.id) return;
    loadingStage = { ...stage, key: catalogRequestKey(playlist, stage.kind) };
    if (visible()) updateLoadingScreen(stage.from, stage.message);
    try { items[stage.kind] = await loadCatalog(stage.kind); } catch (error) { failure ||= error.message; }
    if (visible()) updateLoadingScreen(stage.to, stage.message);
  }
  if (run === loadingRun) loadingStage = null;
  if (!visible()) return;
  const count = kind => items[kind]?.length || 0;
  const summary = `Carregados ${count('live')} canais, ${count('movies')} filmes e ${count('series')} séries.`;
  const message = failure ? `Carregamento parcial. ${summary} ${failure}` : summary;
  updateLoadingScreen(100, message);
  setTimeout(() => {
    if (!visible()) return;
    renderPlaylists();
    showToast(message);
  }, 1200);
}

function showLoadingScreen() {
  loadingPercent = 0;
  openPage('playlist-loading', 'loading-page', `<button id="page-back" class="playlists-back" title="Voltar">‹</button>
    <section class="loading-box">${BRAND_MARK}<h1>Tuga IPTV</h1>
      <div class="loading-ring"><i></i><b id="loading-percent">0%</b></div>
      <p id="loading-message" aria-live="polite">A preparar a lista…</p><small id="loading-size"></small>
      <div class="loading-bar"><i id="loading-bar"></i></div>
      <small>Na primeira carga, o catálogo completo pode demorar alguns minutos.</small>
    </section>`, renderPlaylists);
}

function updateLoadingScreen(percent, message) {
  loadingPercent = Math.max(loadingPercent, Math.min(100, Math.round(percent)));
  $('#loading-percent').textContent = `${loadingPercent}%`;
  $('#loading-bar').style.width = `${loadingPercent}%`;
  if (message === undefined) return;
  $('#loading-message').textContent = message;
  $('#loading-size').textContent = '';
}

// Dentro de cada etapa avança com os bytes recebidos. Poucos fornecedores dizem o tamanho
// total; sem ele, a percentagem aproxima-se do fim da etapa sem nunca lá chegar.
window.tuga.onDownload(({ id, received, total }) => {
  if (state.route !== 'playlist-loading' || loadingStage?.key !== id) return;
  const { from, to } = loadingStage;
  const megabytes = received / 1048576;
  updateLoadingScreen(from + (to - from) * (total ? Math.min(1, received / total) : 1 - Math.exp(-megabytes / 25)) * 0.95);
  if (megabytes >= 1) $('#loading-size').textContent = `${Math.round(megabytes)} MB`;
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && state.route === 'playlist-loading') renderPlaylists();
});
