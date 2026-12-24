// Ecrãs do Android: Filmes e Séries, detalhes, Catch Up, coleção e definições.

const pageHeader = (title, extra = '') => `<header class="live-header"><button class="live-back" id="page-back" title="Voltar">‹</button><h1>${esc(title)}</h1>${extra}<span class="live-dot">●</span></header>`;

function openPage(route, className, html, back) {
  state.route = route;
  releasePreview();
  app.innerHTML = `<main class="live-page ${className}">${html}</main>`;
  $('#page-back').onclick = back;
}

// Acrescenta linhas à medida que se desce, para listas com milhares de entradas.
function pagedList(root, items, render, size = 120) {
  let count = 0;
  const more = () => {
    const page = items.slice(count, count + size);
    if (!page.length) return;
    root.insertAdjacentHTML('beforeend', page.map((item, index) => render(item, count + index)).join(''));
    count += page.length;
    if (root.clientHeight && root.scrollHeight <= root.clientHeight) more();
  };
  root.innerHTML = '';
  root.scrollTop = 0;
  root.onscroll = () => { if (root.scrollTop + root.clientHeight >= root.scrollHeight - 600) more(); };
  more();
  return { showUntil(position) { while (count < items.length && root.scrollHeight - root.clientHeight < position) more(); root.scrollTop = position; } };
}

// ----- Favoritos e histórico: os canais guardam só o id, como até aqui; o resto leva o tipo -----
const savedKey = item => (item.kind === 'live' ? item.id : `${item.kind}:${item.id}`);
const isFavorite = item => (state.settings.favorites || []).includes(savedKey(item));
async function toggleFavorite(item) {
  const ids = new Set(state.settings.favorites || []);
  const added = !ids.delete(savedKey(item));
  if (added) ids.add(savedKey(item));
  state.settings.favorites = [...ids];
  await saveSettings();
  return added;
}
function savedItems(which, items) {
  const known = new Map(items.map(item => [savedKey(item), item]));
  return (state.settings[which] || []).map(key => known.get(key)).filter(Boolean);
}

// ===== Filmes e Séries (VideoLibraryActivity) =====
const LIBRARY = {
  movie: { catalog: 'movies', title: 'Filmes', recent: 'Retomar para assistir', search: 'Pesquisar filmes' },
  series: { catalog: 'series', title: 'Séries', recent: 'Visualizado recentemente', search: 'Pesquisar série' },
};
const titleOrder = new Intl.Collator('pt', { sensitivity: 'base', numeric: true });

function showCatalog(title, keep = false) {
  const kind = title === 'Filmes' ? 'movie' : 'series';
  const info = LIBRARY[kind];
  const previous = keep && state.library?.kind === kind ? state.library : null;
  const library = state.library = previous || { kind, items: [], counts: new Map(), category: 'Todo', query: '', categoryQuery: '', byName: false, scroll: 0 };
  openPage(kind, 'library-page', `${pageHeader(info.title, `<input id="library-search" class="live-search library-search" placeholder="${info.search}     ⌕">`)}
    <section class="library-layout">
      <div class="live-col"><input id="library-category-search" class="live-search" placeholder="Pesquisar categoria     ⌕"><div class="live-scroll" id="library-categories"></div></div>
      <div class="live-col">
        <div class="library-controls"><button id="library-sort"></button><strong id="library-category"></strong></div>
        <div class="live-scroll library-grid" id="library-grid"></div>
      </div>
    </section>`, showHome);
  $('#library-search').value = library.query;
  $('#library-category-search').value = library.categoryQuery;
  $('#library-search').oninput = debounce(() => { library.query = $('#library-search')?.value || ''; renderLibraryGrid(); });
  $('#library-category-search').oninput = event => { library.categoryQuery = event.target.value; renderLibraryCategories(); };
  $('#library-sort').onclick = () => { library.byName = !library.byName; renderLibraryGrid(); };
  $('#library-categories').onclick = event => {
    const row = event.target.closest('[data-category]');
    if (!row) return;
    library.category = row.dataset.category;
    renderLibraryCategories();
    renderLibraryGrid();
  };
  const grid = $('#library-grid');
  grid.addEventListener('error', event => event.target.remove(), true); // cartaz em falta: fica o título
  grid.onclick = event => {
    const card = event.target.closest('[data-index]');
    if (!card) return;
    library.scroll = grid.scrollTop;
    showDetail(library.shown[Number(card.dataset.index)], () => showCatalog(info.title, true));
  };
  const draw = message => {
    library.message = message;
    renderLibraryCategories();
    renderLibraryGrid(library.scroll);
  };
  draw(library.items.length ? '' : 'A carregar o catálogo…');
  loadCatalog(info.catalog).then(items => {
    if (state.library !== library || state.route !== kind) return;
    if (items === library.items && items.length) return;
    library.items = items;
    library.counts = categoryCounts(items);
    draw('');
  }, error => { if (state.library === library && state.route === kind) draw(error.message); });
}

function renderLibraryCategories() {
  const { kind, items, counts, category, categoryQuery } = state.library;
  const root = $('#library-categories');
  if (!root) return;
  const rows = [
    [LIBRARY[kind].recent, savedItems('history', items).length], ['Todo', items.length], ['Favorito', savedItems('favorites', items).length],
    ...counts,
  ].filter(([name]) => name.toLowerCase().includes(categoryQuery.toLowerCase()));
  const scroll = root.scrollTop;
  root.innerHTML = rows.map(([name, count]) => `<button class="live-row ${name === category ? 'selected' : ''}" data-category="${esc(name)}">${esc(name)}&nbsp;&nbsp; ${count}</button>`).join('');
  root.scrollTop = scroll;
}

function posterCard(item, index) {
  return `<button class="library-card" data-index="${index}"><span class="library-poster"><b>${esc(item.title)}</b>${item.logo ? `<img loading="lazy" decoding="async" src="${esc(item.logo)}" alt="">` : ''}${item.rating ? `<i>★ ${Number(item.rating).toFixed(1)}</i>` : ''}</span><span class="library-title">${esc(item.title)}</span></button>`;
}

function renderLibraryGrid(scroll = 0) {
  const library = state.library;
  const grid = $('#library-grid');
  if (!grid) return;
  const { kind, items, category } = library;
  const query = library.query.toLowerCase();
  const stored = { [LIBRARY[kind].recent]: 'history', Favorito: 'favorites' }[category];
  let shown = stored ? savedItems(stored, items) : category === 'Todo' ? items : items.filter(item => item.category === category);
  if (query) shown = shown.filter(item => item.title.toLowerCase().includes(query));
  if (library.byName) shown = [...shown].sort((a, b) => titleOrder.compare(a.title, b.title));
  library.shown = shown;
  $('#library-sort').textContent = library.byName ? 'Ordenar por nome  ⌄' : 'Ordenar por número  ⌄';
  $('#library-category').textContent = category;
  const list = pagedList(grid, shown, posterCard, 60);
  if (!shown.length) {
    grid.innerHTML = `<div class="live-empty">${esc(library.message || (stored ? 'Ainda não tens conteúdos nesta lista.' : 'Não há títulos nesta categoria da lista ativa.'))}</div>`;
  } else if (scroll) list.showUntil(scroll);
}

// ===== Detalhes (VideoDetailActivity) =====
const NO_DETAILS = 'Detalhes deste conteúdo indisponíveis.';

function showDetail(item, back) {
  const series = item.kind === 'series';
  addHistory(savedKey(item));
  openPage('detail', 'detail-page', `<header class="detail-top"><button class="live-back" id="page-back" title="Voltar">‹</button><strong>${series ? 'Série' : 'Filme'}</strong></header>
    <section class="detail-hero">
      <div class="detail-poster" id="detail-poster"><b>${esc(item.title.toUpperCase())}</b></div>
      <div class="detail-body">
        <div class="detail-heading"><h1>${esc(item.title)}</h1><span id="detail-rating"></span></div>
        <p id="detail-metadata">${esc(item.category)}</p>
        <div id="detail-synopsis">${NO_DETAILS}</div>
        <div class="detail-actions"><button id="detail-play">▶  Reproduzir</button><button id="detail-trailer">▷  Trailer</button><button id="detail-favorite"></button></div>
      </div>
    </section>
    ${series ? `<section class="detail-episodes" id="detail-episodes"><div class="detail-selects"><label>TEMPORADA<select id="detail-season" disabled></select></label><label>EPISÓDIO<select id="detail-episode" disabled></select></label></div><p id="detail-selected">A carregar temporadas e episódios…</p></section>` : ''}`, back);
  const page = $('.detail-page');
  const current = () => page.isConnected;
  const detail = { episode: null, trailer: '' };
  const favoriteText = () => { $('#detail-favorite').textContent = isFavorite(item) ? '♥  Nos favoritos' : '♡  Favoritos'; };
  const poster = address => {
    if (!address) return;
    const image = new Image();
    image.alt = '';
    image.onload = () => { if (current()) $('#detail-poster').replaceChildren(image); };
    image.src = address;
  };
  const rating = value => { if (Number(value) > 0) $('#detail-rating').textContent = `★  ${Number(value).toFixed(1)}`; };
  favoriteText();
  poster(item.logo);
  rating(item.rating);
  $('#detail-favorite').onclick = async () => { await toggleFavorite(item); if (current()) favoriteText(); };
  $('#detail-trailer').onclick = () => {
    if (detail.trailer) window.tuga.openExternal(detail.trailer);
    else showMessage('Trailer', 'Não há trailer disponível para este título.');
  };
  $('#detail-play').onclick = () => {
    if (!series) { playMedia({ title: item.title, url: vodItemUrl(item), headers: item.headers, item }); return; }
    if (!detail.episode) { showMessage('Reprodução', 'Seleciona um episódio ou confirma se a lista fornece o endereço de vídeo.'); return; }
    const { code, title, url } = detail.episode;
    playMedia({ title: `${item.title}  ·  ${code}`, subtitle: title, url, headers: item.headers, item });
  };

  if (series && item.url) { // série de uma lista M3U: a entrada já é o próprio vídeo
    detail.episode = { code: 'S01E01', title: item.title, url: item.url };
    $('#detail-episodes').remove();
    return;
  }
  if (!xtreamSource()) return;
  xtreamAction(series ? 'get_series_info' : 'get_vod_info', { [series ? 'series_id' : 'vod_id']: item.id }).then(data => {
    if (!current()) return;
    applyDetailInfo(data, item, detail, poster, rating);
    if (series) showEpisodes(data.episodes, detail);
  }, error => { if (current() && series) $('#detail-episodes').innerHTML = `<p>${esc(error.message)}</p>`; });
}

function applyDetailInfo(data, item, detail, poster, rating) {
  const info = Array.isArray(data.info) ? {} : data.info || data;
  const first = (...keys) => {
    for (const key of keys) {
      const value = String((Array.isArray(info[key]) ? info[key][0] : info[key]) ?? '').trim();
      if (value && value !== 'null' && value !== '0') return value;
    }
    return '';
  };
  const director = first('director');
  const metadata = [first('genre', 'category') || item.category, first('releasedate', 'releaseDate', 'release_date', 'year'),
    first('duration', 'runtime'), director && `Realização: ${director}`].filter(Boolean);
  $('#detail-metadata').textContent = metadata.join('  ·  ');
  const cast = first('cast', 'actors');
  $('#detail-synopsis').textContent = (first('plot', 'description', 'overview') || NO_DETAILS) + (cast ? `\n\nElenco: ${cast}` : '');
  rating(first('rating', 'rating_5based', 'tmdb_rating'));
  poster(first('movie_image', 'cover_big', 'cover', 'stream_icon', 'poster'));
  const trailer = first('youtube_trailer', 'trailer');
  if (/^[\w-]{11}$/.test(trailer)) detail.trailer = `https://www.youtube.com/watch?v=${trailer}`;
  else if (/^https:\/\/(www\.youtube\.com|youtu\.be)\//.test(trailer)) detail.trailer = trailer;
}

function showEpisodes(map, detail) {
  const source = xtreamSource();
  const number = (value, fallback) => { const digits = String(value ?? '').replace(/\D/g, ''); return digits ? Number(digits) : fallback; };
  const pad = value => String(value).padStart(2, '0');
  // Alguns servidores devolvem as temporadas como lista em vez de objeto.
  const seasons = Object.entries(map || {}).map(([key, episodes]) => {
    const list = Array.isArray(episodes) ? episodes : Object.values(episodes || {});
    const season = number(Array.isArray(map) ? list[0]?.season : key, 0);
    return { season, episodes: list.filter(episode => episode?.id).map((episode, index) => {
      const position = number(episode.episode_num, index + 1);
      return {
        code: `S${pad(season)}E${pad(position)}`, title: episode.title || `Episódio ${position}`,
        url: `${source.server}/series/${enc(source.username)}/${enc(source.password)}/${enc(episode.id)}.${enc(episode.container_extension || 'mp4')}`,
      };
    }) };
  }).filter(entry => entry.episodes.length).sort((a, b) => a.season - b.season);
  if (!seasons.length) { $('#detail-episodes').innerHTML = '<p>Esta série não tem episódios disponíveis.</p>'; return; }
  const seasonSelect = $('#detail-season');
  const episodeSelect = $('#detail-episode');
  const chooseEpisode = () => {
    detail.episode = seasons[seasonSelect.selectedIndex].episodes[episodeSelect.selectedIndex];
    $('#detail-selected').textContent = `${detail.episode.code}  ·  ${detail.episode.title}`;
    $('#detail-play').textContent = `▶  ${detail.episode.code}`;
  };
  const chooseSeason = () => {
    episodeSelect.innerHTML = seasons[seasonSelect.selectedIndex].episodes.map(episode => `<option>${esc(episode.code)}  ·  ${esc(episode.title)}</option>`).join('');
    chooseEpisode();
  };
  seasonSelect.innerHTML = seasons.map(({ season }) => `<option>${season ? `Temporada ${pad(season)}` : 'Especiais'}</option>`).join('');
  seasonSelect.disabled = episodeSelect.disabled = false;
  seasonSelect.onchange = chooseSeason;
  episodeSelect.onchange = chooseEpisode;
  chooseSeason();
}

// ===== Catch Up (CatchUpActivity) =====
const CATCHUP_ALL = 'Todos';
const CATCHUP_PROMPT = 'Seleciona um canal para ver os programas que já deram.';
const catchupDays = channel => Number(channel.tv_archive_duration || channel.catchupDays) || 0;

function showCatchup() {
  const catchup = state.catchup = { channels: [], counts: new Map(), category: CATCHUP_ALL, query: '', channel: null };
  openPage('catchup', 'catchup-page', `${pageHeader('Catch Up', '<span class="catchup-status" id="catchup-status">A carregar canais com programas anteriores…</span>')}
    <section class="catchup-layout">
      <div class="live-col catchup-panel"><input id="catchup-category-search" class="live-search" placeholder="Pesquisar categoria     ⌕"><div class="live-scroll" id="catchup-categories"></div></div>
      <div class="live-col catchup-panel"><input id="catchup-search" class="live-search" placeholder="Pesquisar canais     ⌕"><div class="live-scroll" id="catchup-channels"></div></div>
      <div class="live-col catchup-panel"><h2 id="catchup-heading">Programas anteriores</h2><div class="live-scroll" id="catchup-programs"></div></div>
    </section>`, showHome);
  $('#catchup-category-search').oninput = renderCatchupCategories;
  $('#catchup-search').oninput = debounce(renderCatchupChannels);
  $('#catchup-categories').onclick = event => {
    const row = event.target.closest('[data-category]');
    if (!row) return;
    Object.assign(catchup, { category: row.dataset.category, channel: null });
    renderCatchupCategories();
    renderCatchupChannels();
    showCatchupMessage(CATCHUP_PROMPT);
  };
  $('#catchup-channels').onclick = event => {
    const row = event.target.closest('[data-index]');
    if (row) selectCatchupChannel(catchup.shown[Number(row.dataset.index)]);
  };
  $('#catchup-programs').onclick = event => {
    const row = event.target.closest('[data-program]');
    if (row) playCatchup(catchup.channel, catchup.programs[Number(row.dataset.program)], catchup.timeZone);
  };
  const fail = message => { $('#catchup-status').textContent = message; showCatchupMessage(message); };
  loadCatalog('live').then(items => {
    if (state.route !== 'catchup' || state.catchup !== catchup) return;
    if (!xtreamSource()) { fail('Esta lista não fornece a informação Catch Up do servidor Xtream.'); return; }
    catchup.channels = items.filter(item => Number(item.tv_archive) > 0).sort((a, b) => titleOrder.compare(a.title, b.title));
    catchup.counts = new Map([...categoryCounts(catchup.channels)].sort((a, b) => titleOrder.compare(a[0], b[0])));
    $('#catchup-status').textContent = `${catchup.channels.length} canais com Catch Up em ${catchup.counts.size} categorias`;
    renderCatchupCategories();
    renderCatchupChannels();
    showCatchupMessage(CATCHUP_PROMPT);
  }, error => { if (state.route === 'catchup' && state.catchup === catchup) fail(error.message); });
}

function renderCatchupCategories() {
  const { channels, counts, category } = state.catchup;
  const root = $('#catchup-categories');
  if (!root) return;
  const query = $('#catchup-category-search').value.toLowerCase();
  const scroll = root.scrollTop;
  root.innerHTML = [[CATCHUP_ALL, channels.length], ...counts].filter(([name]) => name.toLowerCase().includes(query))
    .map(([name, count]) => `<button class="live-row ${name === category ? 'selected' : ''}" data-category="${esc(name)}">${esc(name)}&nbsp;&nbsp; ${count}</button>`).join('');
  root.scrollTop = scroll;
}

function renderCatchupChannels() {
  const catchup = state.catchup;
  const root = $('#catchup-channels');
  if (!root) return;
  const query = $('#catchup-search').value.toLowerCase();
  catchup.shown = catchup.channels.filter(channel => (catchup.category === CATCHUP_ALL || channel.category === catchup.category)
    && channel.title.toLowerCase().includes(query));
  pagedList(root, catchup.shown, (channel, index) => {
    const days = catchupDays(channel);
    return `<button class="live-row catchup-channel ${channel === catchup.channel ? 'selected' : ''}" data-index="${index}">▮&nbsp; ${esc(channel.title)}${days ? `<small>Programas guardados: ${days} ${days === 1 ? 'dia' : 'dias'}</small>` : ''}</button>`;
  });
  if (!catchup.shown.length) root.innerHTML = '<div class="live-empty">Não há canais nesta categoria.</div>';
}

function showCatchupMessage(message, heading = 'Programas anteriores') {
  $('#catchup-heading').textContent = heading;
  $('#catchup-programs').innerHTML = `<div class="live-guide-empty">${esc(message)}</div>`;
}

async function selectCatchupChannel(channel) {
  const catchup = state.catchup;
  catchup.channel = channel;
  document.querySelectorAll('#catchup-channels [data-index]').forEach(row =>
    row.classList.toggle('selected', catchup.shown[Number(row.dataset.index)] === channel));
  const heading = `${channel.title} — programas anteriores`;
  showCatchupMessage('A carregar a programação…', heading);
  const current = () => state.route === 'catchup' && state.catchup === catchup && catchup.channel === channel;
  try {
    const source = xtreamSource();
    // As horas do pedido têm de ir no fuso horário do servidor.
    catchup.timeZone ||= (await requestJson(apiBase(source)).catch(() => ({})))?.server_info?.timezone || 'UTC';
    const data = await xtreamAction('get_simple_data_table', { stream_id: channel.stream_id });
    if (!current()) return;
    const now = Date.now() / 1000;
    const days = catchupDays(channel);
    const oldest = days ? now - days * 86400 : 0;
    const programs = (Array.isArray(data) ? data : data.epg_listings || []).map(entry => ({
      title: decodeEpg(entry.title), description: decodeEpg(entry.description),
      start: Number(entry.start_timestamp) || 0, stop: Number(entry.stop_timestamp) || 0,
    })).filter(({ title, start, stop }) => title && start > 0 && stop > start && stop <= now && start >= oldest)
      .sort((a, b) => b.start - a.start);
    if (!programs.length) { showCatchupMessage('Não há programas anteriores disponíveis para este canal.', heading); return; }
    catchup.programs = programs;
    pagedList($('#catchup-programs'), programs, (program, index) => `<button class="live-guide-item catchup-program" data-program="${index}"><span class="live-guide-title">${esc(program.title)}</span><span class="catchup-time">${catchupTime(program)}</span>${program.description ? `<span class="live-guide-desc">${esc(program.description)}</span>` : ''}</button>`);
  } catch (error) {
    if (current()) showCatchupMessage(error.message, heading);
  }
}

const catchupTime = program => `${formatTime(program.start * 1000, true).replace(',', '')} - ${formatTime(program.stop * 1000)}`;

function timeshiftStart(seconds, timeZone) {
  const format = zone => new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(seconds * 1000));
  let parts;
  try { parts = format(timeZone); } catch { parts = format('UTC'); }
  const get = type => parts.find(part => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}:${get('hour')}-${get('minute')}`;
}

// offset: segundos a saltar desde o início do programa, em minutos certos.
function playCatchup(channel, program, timeZone, offset = 0) {
  const source = xtreamSource();
  const minutes = Math.max(1, Math.ceil((program.stop - program.start - offset) / 60));
  playMedia({
    title: channel.title, subtitle: `${program.title}  ·  ${catchupTime(program)}`,
    url: `${source.server}/timeshift/${enc(source.username)}/${enc(source.password)}/${minutes}/${timeshiftStart(program.start + offset, timeZone)}/${enc(channel.stream_id)}.ts`,
    catchup: { channel, program, timeZone, offset },
  });
}

// ===== A minha coleção (SavedMediaActivity) =====
async function showSaved(which) {
  openPage(which, 'saved-page', `${pageHeader('A minha coleção')}
    <nav class="saved-tabs"><button data-tab="favorites">♥  Favoritos</button><button data-tab="history">◷  Histórico</button></nav>
    <div class="live-scroll" id="saved-rows"><div class="live-empty">A carregar…</div></div>`, showHome);
  app.querySelectorAll('[data-tab]').forEach(tab => {
    tab.classList.toggle('selected', tab.dataset.tab === which);
    tab.onclick = () => showSaved(tab.dataset.tab);
  });
  const keys = state.settings[which] || [];
  const needed = [...new Set(keys.map(key => (key.startsWith('movie:') ? 'movies' : key.startsWith('series:') ? 'series' : 'live')))];
  const page = $('.saved-page');
  const groups = await Promise.all(needed.map(kind => loadCatalog(kind).catch(() => [])));
  if (!page.isConnected) return;
  const items = savedItems(which, groups.flat());
  const rows = $('#saved-rows');
  const names = { live: 'TV ao vivo', movie: 'Filmes', series: 'Séries' };
  pagedList(rows, items, (item, index) => `<div class="saved-row" data-index="${index}" role="button" tabindex="0"><div><b>${esc(item.title)}</b><small>${names[item.kind]}  ·  ${esc(item.category)}</small></div>${which === 'favorites' ? '<button data-remove title="Remover dos favoritos">♥</button>' : ''}</div>`);
  if (!items.length) rows.innerHTML = `<div class="live-empty">${which === 'favorites' ? 'Ainda não tens favoritos. Adiciona canais no ecrã TV ao vivo.' : 'O histórico aparece aqui quando abrires canais ou conteúdos.'}</div>`;
  const open = async event => {
    const row = event.target.closest('[data-index]');
    if (!row) return;
    const item = items[Number(row.dataset.index)];
    if (event.target.closest('[data-remove]')) { await toggleFavorite(item); showSaved(which); return; }
    if (item.kind !== 'live') { showDetail(item, () => showSaved(which)); return; }
    state.liveQueue = items.filter(entry => entry.kind === 'live');
    setLiveChannel(item);
    playLiveChannel(item);
  };
  rows.onclick = open;
  rows.onkeydown = event => { if (event.key === 'Enter' && event.target.matches('.saved-row')) open(event); };
}

// ===== Definições =====
const STREAM_FORMATS = [['auto', 'Automático (recomendado)'], ['hls', 'HLS'], ['mpegts', 'MPEG-TS']];

function showSettings() {
  const items = [
    ['▤', 'Listas de reprodução', () => showPlaylists(showSettings)],
    ['⌂', 'Conta e dispositivo', showPairing],
    ['↻', 'Atualizar agora', showUpdate],
    ['⇄', 'Formato de transmissão', showStreamFormat],
    ['文', 'Idioma', showLanguage],
    ['▶', 'TV ao vivo', showLive],
    ['ⓘ', 'Versão da aplicação', async () => showSettingsInfo('Versão da aplicação', `TugaIPTV\nVersão ${await window.tuga.version()}`)],
    ['?', 'Ajuda e FAQ', () => showSettingsInfo('Ajuda e FAQ', 'Adiciona ou gere as tuas listas em Listas de reprodução.\n\nO endereço e o código do dispositivo estão em Conta e dispositivo.')],
  ];
  openPage('settings', 'settings-page', `${pageHeader('Definições')}
    <section class="settings-grid">${items.map(([symbol, title], index) => `<button data-setting="${index}"><span>${symbol}</span><b>${title}</b></button>`).join('')}</section>`, showHome);
  app.querySelectorAll('[data-setting]').forEach(button => { button.onclick = items[Number(button.dataset.setting)][2]; });
}

const settingsSubpage = (title, html) => openPage('settings', 'settings-page', `${pageHeader(title)}<section class="settings-content">${html}</section>`, showSettings);
const showSettingsInfo = (title, message) => settingsSubpage(title, `<div class="settings-card">${esc(message)}</div>`);

async function showUpdate() {
  const version = await window.tuga.version();
  showSettingsInfo('Atualizar agora', `TugaIPTV para Windows, versão ${version}.\n\nAs atualizações automáticas ainda não estão disponíveis no Windows. Para atualizar, substitui o ficheiro da aplicação pela versão nova.`);
}

function settingsOptions(title, description, options, selected, choose) {
  settingsSubpage(title, `<p>${esc(description)}</p>${options.map(([value, name]) => `<button class="settings-option ${value === selected ? 'selected' : ''}" data-value="${value}"><span>${value === selected ? '✓' : ''}</span><b>${name}</b></button>`).join('')}`);
  app.querySelectorAll('[data-value]').forEach(button => { button.onclick = () => choose(button.dataset.value); });
}

function showStreamFormat() {
  settingsOptions('Formato de transmissão', 'Escolhe como a aplicação pede o vídeo aos canais.\nAutomático mantém o endereço original da lista.',
    STREAM_FORMATS, state.settings.streamFormat || 'auto', async value => {
      state.settings.streamFormat = value;
      await saveSettings();
      showStreamFormat();
      showToast('Formato alterado. Aplica-se ao próximo canal.');
    });
}

function showLanguage() {
  settingsOptions('Idioma da aplicação', 'Escolhe o idioma da aplicação. A alteração aplica-se aos ecrãs da app.',
    [['pt', 'Português'], ['en', 'English']], isEnglish() ? 'en' : 'pt', async value => {
      state.settings.language = value;
      await saveSettings();
      applyLanguage(value);
      showSettings();
      showToast(value === 'en' ? 'Language changed to English.' : 'Idioma alterado para Português.');
    });
}
