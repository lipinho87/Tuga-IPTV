(function () {
  "use strict";

  var STORAGE_KEY = "tugaiptv.webos.v1";
  var CATALOG_DB_NAME = "tugaiptv-webos";
  var CATALOG_STORE_NAME = "catalogs";
  var LIVE_CHANNEL_BATCH_SIZE = 200;
  var app = document.getElementById("app");
  var player = document.getElementById("player");
  var video = document.getElementById("video");
  var previewVideo = null;
  var previewItem = null;
  var CANDIDATE_DELAY_MS = 500;
  var previewCandidates = [];
  var previewCandidateIndex = 0;
  var previewTimeout = null;
  var playerCandidates = [];
  var playerCandidateIndex = 0;
  var playerAttempt = 0;
  var playerTimeout = null;
  var previewFailure = null;
  var playerFailure = null;
  var catalogDbPromise = null;
  var pendingPlaylistLoads = Object.create(null);
  var loadingHideTimer = null;
  var loadingProgressValue = 0;
  var userPaused = false;
  var homeFocus = "live";
  var BRAND_MARK = '<svg class="brand-tv" viewBox="0 0 256 256" aria-hidden="true"><g fill="none" stroke="#29d59a" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"><path d="M72 79 52 45M184 79l20-34"/><rect x="38" y="80" width="180" height="149" rx="31"/></g><circle cx="49" cy="39" r="13" fill="#29d59a"/><circle cx="207" cy="39" r="13" fill="#f44750"/><path fill="#29d59a" d="m101 119 57 29-57 29z"/><path fill="#f44750" d="m158 148-57 29v-29z"/></svg>';
  var HOME_ICONS = {
    live: '<rect x="2.5" y="6.5" width="19" height="13" rx="2.5"/><path d="m8 2.5 4 4 4-4M10 10.2v5.6l4.8-2.8z"/>',
    movies: '<path d="M3 10h18v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10l-.6-3.2a1.5 1.5 0 0 1 1.2-1.7l14.8-2.7a1 1 0 0 1 1.2.8l.5 2.8zM7.6 4.4l2.6 4.2M12.9 3.400l2.6 4.2"/>',
    series: '<rect x="6.5" y="3.5" width="15" height="11.5" rx="2"/><path d="M4 7v9a2 2 0 0 0 2 2h12M2 10v8.500a2 2 0 0 0 2 2h11M12.3 6.900v4.700l4-2.350z"/>',
    playlists: '<path d="M4 6h16M4 12h10M4 18h10M17.5 14v5l3.5-2.500z"/>',
    catchup: '<path d="M3.5 12a8.5 8.5 0 1 0 2.8-6.3L3.5 8M3.5 3.5V8H8M12 7.5V12l3 2"/>',
    favorites: '<path d="M12 20s-7.5-4.6-7.5-10.200A4.3 4.3 0 0 1 12 7.200a4.3 4.3 0 0 1 7.5 2.600C19.5 15.4 12 20 12 20z"/>'
  };
  var state = {
    playlists: [],
    activeId: "",
    currentPage: "home",
    currentItem: null,
    entries: [],
    selectedCategory: "Todas",
    selectedChannel: null,
    liveCategoryChannels: [],
    liveVisibleChannels: [],
    liveRenderedChannelCount: 0,
    liveSearchQuery: "",
    favorites: [],
    editingPlaylistId: "",
    status: "",
    error: "",
    query: "",
    seriesEpisodes: []
  };

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function readStoredState() {
    try {
      var saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      state.playlists = Array.isArray(saved.playlists) ? saved.playlists : [];
      state.activeId = typeof saved.activeId === "string" ? saved.activeId : "";
      state.favorites = Array.isArray(saved.favorites) ? saved.favorites : [];
    } catch (error) {
      throw new Error("Os dados guardados da app não puderam ser lidos. Limpa os dados da aplicação e tenta novamente.");
    }
  }

  function saveState(playlists, activeId, favorites) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        playlists: playlists === undefined ? state.playlists : playlists,
        activeId: activeId === undefined ? state.activeId : activeId,
        favorites: favorites === undefined ? state.favorites : favorites
      }));
    } catch (error) {
      throw new Error("Não foi possível guardar os dados. Confirma o espaço disponível na TV.");
    }
  }

  function startPlaylistLoading(message) {
    window.clearTimeout(loadingHideTimer);
    loadingProgressValue = 0;
    var overlay = document.getElementById("playlist-loading");
    overlay.classList.remove("hidden");
    overlay.setAttribute("aria-hidden", "false");
    updatePlaylistLoading(0, message || "A preparar a lista…");
  }

  function updatePlaylistLoading(progress, message) {
    var overlay = document.getElementById("playlist-loading");
    if (!overlay || overlay.classList.contains("hidden")) return;
    loadingProgressValue = Math.max(loadingProgressValue, Math.min(100, Math.max(0, Math.round(progress))));
    var percent = document.getElementById("playlist-loading-percent");
    var bar = document.getElementById("playlist-loading-bar-value");
    var progressRing = overlay.querySelector('[role="progressbar"]');
    var loadingMessage = document.getElementById("playlist-loading-message");
    if (percent) percent.textContent = loadingProgressValue + "%";
    if (bar) bar.style.width = loadingProgressValue + "%";
    if (progressRing) progressRing.setAttribute("aria-valuenow", String(loadingProgressValue));
    if (loadingMessage && message) loadingMessage.textContent = message;
  }

  function finishPlaylistLoading() {
    updatePlaylistLoading(100, "Lista carregada.");
    loadingHideTimer = window.setTimeout(hidePlaylistLoading, 700);
  }

  function hidePlaylistLoading() {
    window.clearTimeout(loadingHideTimer);
    loadingHideTimer = null;
    var overlay = document.getElementById("playlist-loading");
    if (!overlay) return;
    overlay.classList.add("hidden");
    overlay.setAttribute("aria-hidden", "true");
  }

  function openCatalogDatabase() {
    if (!window.indexedDB) return Promise.reject(new Error("A TV não disponibiliza armazenamento local para os canais."));
    if (!catalogDbPromise) {
      catalogDbPromise = new Promise(function (resolve, reject) {
        var request = window.indexedDB.open(CATALOG_DB_NAME, 1);
        request.onupgradeneeded = function () {
          if (!request.result.objectStoreNames.contains(CATALOG_STORE_NAME)) {
            request.result.createObjectStore(CATALOG_STORE_NAME, { keyPath: "id" });
          }
        };
        request.onsuccess = function () { resolve(request.result); };
        request.onerror = function () {
          reject(request.error || new Error("Não foi possível abrir a cache local dos canais."));
        };
      });
    }
    return catalogDbPromise.catch(function (error) {
      catalogDbPromise = null;
      throw error;
    });
  }

  function readCatalogCache(id) {
    return openCatalogDatabase().then(function (database) {
      return new Promise(function (resolve, reject) {
        var transaction = database.transaction(CATALOG_STORE_NAME, "readonly");
        var request = transaction.objectStore(CATALOG_STORE_NAME).get(id);
        request.onsuccess = function () { resolve(request.result || null); };
        request.onerror = function () {
          reject(request.error || new Error("Não foi possível ler a cache local dos canais."));
        };
      });
    });
  }

  function writeCatalogCache(id, loaded) {
    return openCatalogDatabase().then(function (database) {
      return new Promise(function (resolve, reject) {
        var transaction = database.transaction(CATALOG_STORE_NAME, "readwrite");
        transaction.objectStore(CATALOG_STORE_NAME).put({
          id: id,
          entries: loaded.entries,
          epgUrl: loaded.epgUrl || "",
          savedAt: Date.now()
        });
        transaction.oncomplete = function () { resolve(); };
        transaction.onerror = function () {
          reject(transaction.error || new Error("Não foi possível guardar a cache local dos canais."));
        };
        transaction.onabort = function () {
          reject(transaction.error || new Error("A gravação da cache local dos canais foi cancelada."));
        };
      });
    });
  }

  function deleteCatalogCache(id) {
    return openCatalogDatabase().then(function (database) {
      return new Promise(function (resolve, reject) {
        var transaction = database.transaction(CATALOG_STORE_NAME, "readwrite");
        transaction.objectStore(CATALOG_STORE_NAME).delete(id);
        transaction.oncomplete = function () { resolve(); };
        transaction.onerror = function () {
          reject(transaction.error || new Error("Não foi possível remover a cache da lista."));
        };
        transaction.onabort = function () {
          reject(transaction.error || new Error("A remoção da cache da lista foi cancelada."));
        };
      });
    });
  }

  function renderCurrentPage() {
    if (state.currentPage === "live") renderLive();
    else if (state.currentPage === "movies" || state.currentPage === "series"
        || state.currentPage === "favorites") renderCatalog(state.currentPage);
    else if (state.currentPage === "playlists") renderPlaylists();
    else renderHome();
  }

  function applyLoadedCatalog(item, loaded, message) {
    if (state.activeId !== item.id) return false;
    var selectedId = state.selectedChannel && state.selectedChannel.id;
    state.entries = loaded.entries;
    state.epgUrl = loaded.epgUrl || "";
    state.selectedChannel = state.entries.filter(function (entry) {
      return entry.kind === "live" && entry.id === selectedId;
    })[0] || state.entries.filter(function (entry) {
      return entry.kind === "live";
    })[0] || null;
    state.status = message;
    state.error = "";
    renderCurrentPage();
    return true;
  }

  function loadPlaylistWithTimeout(item, onProgress) {
    var pending = pendingPlaylistLoads[item.id];
    if (pending && pending.item === item) return pending.promise;

    var timeout;
    var promise = Promise.race([
      loadPlaylist(item, onProgress),
      new Promise(function (_, reject) {
        timeout = window.setTimeout(function () {
          reject(new Error("A lista demorou demasiado tempo a responder. Tenta atualizar novamente."));
        }, 60000);
      })
    ]).then(function (loaded) {
      window.clearTimeout(timeout);
      return loaded;
    }, function (error) {
      window.clearTimeout(timeout);
      throw error;
    });
    pendingPlaylistLoads[item.id] = { item: item, promise: promise };
    promise.then(function () {
      if (pendingPlaylistLoads[item.id] && pendingPlaylistLoads[item.id].promise === promise) {
        delete pendingPlaylistLoads[item.id];
      }
    }, function () {
      if (pendingPlaylistLoads[item.id] && pendingPlaylistLoads[item.id].promise === promise) {
        delete pendingPlaylistLoads[item.id];
      }
    });
    return promise;
  }

  function activePlaylist() {
    for (var i = 0; i < state.playlists.length; i++) {
      if (state.playlists[i].id === state.activeId) return state.playlists[i];
    }
    return null;
  }

  function header(title, backTarget, tools) {
    return '<header class="page-head"><button class="back-button" data-action="back" data-target="'
      + escapeHtml(backTarget || "home") + '" aria-label="Voltar">‹</button><h1>'
      + escapeHtml(title) + '</h1><div class="spacer"></div>'
      + (tools || "") + '<img class="brand-logo compact" src="logo.svg" alt="Tuga IPTV">'
      + '<span class="status-dot" aria-label="Aplicação pronta">●</span></header>';
  }

  function homeIcon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"'
      + ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + HOME_ICONS[name] + '</svg>';
  }

  function homeCard(page, title, subtitle, kind, unit) {
    var count = state.entries.filter(function (entry) { return entry.kind === kind; }).length;
    return '<button class="home-card ' + page + '" data-action="open" data-page="' + page + '" data-home="' + page
      + '"><span class="home-card-icon">' + homeIcon(page) + '</span><span class="home-card-title">' + title
      + '</span><span class="home-card-detail">'
      + (count ? count.toLocaleString("pt-PT") + " " + unit : subtitle) + '</span></button>';
  }

  function homeShortcut(name, title, attributes) {
    return '<button class="home-shortcut" data-home="' + name + '" ' + attributes + '>'
      + homeIcon(name) + '<span>' + title + '</span></button>';
  }

  function homeTool(name, title, attributes) {
    return '<button data-home="' + name + '" ' + attributes + '>' + title + '</button>';
  }

  // Mesma estrutura e medidas do menu principal da aplicação Windows.
  function renderHome() {
    var active = activePlaylist();
    stopPreview();
    app.innerHTML = '<div class="home-page"><header class="home-header">'
      + '<div class="brand-lockup" role="img" aria-label="TugaIPTV">' + BRAND_MARK
      + '<span><b>Tuga</b><i>IPTV</i></span></div><nav class="home-toolbar">'
      + homeTool("notifications", "Notificações", 'data-action="unavailable"')
      + homeTool("portal", "Portal", 'data-action="unavailable"')
      + homeTool("update", "Atualizar", 'data-action="refresh"')
      + homeTool("settings", "Definições", 'data-action="open" data-page="playlists"')
      + homeTool("exit", "Sair", 'data-action="exit"')
      + '<span class="home-online" aria-label="Aplicação pronta">●</span></nav></header>'
      + '<section class="home-grid">'
      + homeCard("live", "TV ao vivo", "Canais e programação", "live", "canais")
      + '<div class="home-column">'
      + homeCard("movies", "Filmes", "Catálogo e pesquisa", "movie", "filmes")
      + homeShortcut("playlists", "Listas de reprodução", 'data-action="open" data-page="playlists"')
      + '</div><div class="home-column">'
      + homeCard("series", "Séries", "Temporadas e episódios", "series", "séries")
      + '<div class="home-shortcuts">'
      + homeShortcut("catchup", "Catch Up", 'data-action="unavailable"')
      + homeShortcut("favorites", "Favoritos", 'data-action="open" data-page="favorites"')
      + '</div></div></section><footer class="home-footer"><div><strong>Lista de reprodução atual: '
      + escapeHtml(active ? active.name : "Nenhuma") + '</strong><span>'
      + escapeHtml(state.error || (active ? state.status || "Lista guardada neste dispositivo"
        : "Adiciona uma lista para começar a ver.")) + '</span></div>'
      + '<div class="home-clock"><strong id="home-time"></strong><span id="home-date"></span></div>'
      + '</footer></div>';
    state.currentPage = "home";
    updateHomeClock();
    focusHome();
  }

  function updateHomeClock() {
    var time = document.getElementById("home-time");
    if (!time) return;
    var now = new Date();
    time.textContent = now.toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" });
    document.getElementById("home-date").textContent = now.toLocaleDateString("pt-PT");
  }

  function focusHome() {
    var target = app.querySelector(".home-dialog button")
      || app.querySelector('[data-home="' + homeFocus + '"]');
    if (target) target.focus();
  }

  function showHomeDialog(message, buttons) {
    closeHomeDialog();
    var home = app.querySelector(".home-page");
    if (!home) return;
    home.insertAdjacentHTML("beforeend", '<div class="home-dialog" role="dialog" aria-modal="true"><div><p>'
      + escapeHtml(message) + '</p><div class="home-dialog-actions">' + buttons + '</div></div></div>');
    focusHome();
  }

  function closeHomeDialog() {
    var dialog = app.querySelector(".home-dialog");
    if (!dialog) return false;
    dialog.parentNode.removeChild(dialog);
    focusHome();
    return true;
  }

  function askToExit() {
    showHomeDialog("Desejas sair da aplicação?",
      '<button class="secondary" data-action="close-dialog">Cancelar</button>'
      + '<button class="primary" data-action="confirm-exit">Sair</button>');
  }

  function renderPlaylists() {
    stopPreview();
    var rows = state.playlists.map(function (item) {
      var active = item.id === state.activeId;
      return '<div class="row playlist-row"><span class="row-name"><strong>'
        + escapeHtml(item.name) + '</strong><br><span class="playlist-type">'
        + (item.type === "xtream" ? "Xtream Codes" : "URL M3U")
        + (active ? " · Ativa" : "") + '</span></span>'
        + (active ? '<button class="secondary" data-action="edit" data-id="' + escapeHtml(item.id) + '">Editar</button>' : "")
        + '<button class="primary" data-action="activate" data-id="' + escapeHtml(item.id) + '">'
        + (active ? "Atualizar" : "Usar") + '</button>'
        + '<button class="danger" data-action="remove" data-id="' + escapeHtml(item.id) + '">Remover</button></div>';
    }).join("");

    app.innerHTML = header("Listas de reprodução", "home")
      + '<section class="page-body list-page"><p class="intro">Adiciona uma lista M3U ou uma ligação Xtream Codes. As credenciais ficam guardadas localmente nesta TV.</p>'
      + '<div class="toolbar"><button class="primary" data-action="show-form">＋ &nbsp; Adicionar lista</button>'
      + '<button class="secondary" data-action="refresh">↻ &nbsp; Atualizar lista ativa</button></div>'
      + '<div class="notice ' + ((state.error || state.status) ? (state.error ? "error" : "") : "hidden")
      + '" id="playlist-feedback">' + escapeHtml(state.error || state.status) + '</div>'
      + '<form id="playlist-form" class="playlist-form hidden">'
      + '<h2 id="playlist-form-title" class="field full">Adicionar lista</h2>'
      + '<div class="field"><label for="playlist-name">Nome da lista</label><input id="playlist-name" name="name" required maxlength="80" placeholder="A minha lista"></div>'
      + '<div class="field"><label for="playlist-type">Tipo de lista</label><select id="playlist-type" name="type"><option value="m3u">URL M3U</option><option value="xtream">Xtream Codes</option></select></div>'
      + '<div class="field full" data-field="m3u"><label for="playlist-url">Endereço M3U</label><input id="playlist-url" name="url" type="url" placeholder="https://servidor/lista.m3u"></div>'
      + '<div class="field full hidden" data-field="xtream"><label for="playlist-server">Endereço do servidor</label><input id="playlist-server" name="server" type="url" placeholder="https://servidor:porta"></div>'
      + '<div class="field hidden" data-field="xtream"><label for="playlist-user">Utilizador</label><input id="playlist-user" name="username" autocomplete="off"></div>'
      + '<div class="field hidden" data-field="xtream"><label for="playlist-password">Palavra-passe</label><input id="playlist-password" name="password" type="password" autocomplete="new-password"></div>'
      + '<div class="notice ' + (state.error ? "error" : "") + '" id="playlist-notice">'
      + escapeHtml(state.error || state.status || "As listas M3U precisam de permitir pedidos CORS no servidor.") + '</div>'
      + '<div class="form-actions"><button type="button" class="secondary" data-action="cancel-form">Cancelar</button>'
      + '<button type="submit" class="primary">Guardar e carregar</button></div></form>'
      + '<div class="scroll-list">' + (rows || '<div class="empty-state"><h2>Sem listas</h2><p>Adiciona uma lista IPTV autorizada para carregar canais e conteúdos.</p></div>') + '</div></section>';
    state.currentPage = "playlists";
    bindPlaylistForm();
    focusFirst();
  }

  function bindPlaylistForm() {
    var form = document.getElementById("playlist-form");
    if (!form) return;
    var type = document.getElementById("playlist-type");
    type.addEventListener("change", function () { updatePlaylistFields(form); });
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (state.editingPlaylistId) editPlaylist(new FormData(form), state.editingPlaylistId);
      else addPlaylist(new FormData(form));
    });
  }

  function updatePlaylistFields(form) {
    var xtream = document.getElementById("playlist-type").value === "xtream";
    Array.prototype.forEach.call(form.querySelectorAll('[data-field="m3u"]'), function (field) {
      field.classList.toggle("hidden", xtream);
      field.querySelector("input").required = !xtream;
    });
    Array.prototype.forEach.call(form.querySelectorAll('[data-field="xtream"]'), function (field) {
      field.classList.toggle("hidden", !xtream);
      field.querySelector("input").required = xtream;
    });
  }

  function showPlaylistForm(item) {
    var form = document.getElementById("playlist-form");
    var type = document.getElementById("playlist-type");
    form.reset();
    state.editingPlaylistId = item ? item.id : "";
    if (item) {
      document.getElementById("playlist-name").value = item.name;
      type.value = item.type;
      document.getElementById("playlist-url").value = item.url || "";
      document.getElementById("playlist-server").value = item.server || "";
      document.getElementById("playlist-user").value = item.username || "";
      document.getElementById("playlist-password").value = item.password || "";
    } else {
      type.value = "m3u";
    }
    updatePlaylistFields(form);
    document.getElementById("playlist-form-title").textContent = item ? "Editar lista ativa" : "Adicionar lista";
    form.querySelector('[type="submit"]').textContent = item ? "Testar e guardar alterações" : "Guardar e carregar";
    form.classList.remove("hidden");
    state.error = "";
    state.status = "";
    updateNotice();
    document.getElementById("playlist-name").focus();
  }

  function playlistFromForm(data, existingId) {
    var type = String(data.get("type") || "m3u");
    var item = {
      id: existingId || ("local-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8)),
      name: String(data.get("name") || "").trim(),
      type: type
    };
    if (type === "m3u") {
      item.url = String(data.get("url") || "").trim();
      if (!TugaPlaylist.isHttpUrl(item.url)) throw new Error("Introduz um endereço M3U HTTP ou HTTPS válido.");
    } else {
      item.server = String(data.get("server") || "").trim().replace(/\/+$/, "");
      item.username = String(data.get("username") || "").trim();
      item.password = String(data.get("password") || "");
      if (!TugaPlaylist.isHttpUrl(item.server) || !item.username || !item.password) {
        throw new Error("Confirma o endereço, o utilizador e a palavra-passe Xtream.");
      }
    }
    if (!item.name) throw new Error("Indica um nome para a lista.");
    return item;
  }

  async function addPlaylist(data) {
    try {
      var item = playlistFromForm(data);
      state.error = "";
      state.status = "";
      startPlaylistLoading("A testar e carregar a lista…");
      updateNotice();
      var loaded = await loadPlaylistWithTimeout(item, updatePlaylistLoading);
      var playlists = [item].concat(state.playlists);
      saveState(playlists, item.id, state.favorites);
      state.playlists = playlists;
      state.activeId = item.id;
      state.entries = loaded.entries;
      state.epgUrl = loaded.epgUrl || "";
      state.selectedChannel = firstKind("live")[0] || null;
      state.status = loaded.entries.length + " conteúdos carregados.";
      state.error = "";
      updatePlaylistLoading(98, "A guardar a lista nesta TV…");
      try {
        await writeCatalogCache(item.id, loaded);
      } catch (cacheError) {
        state.status += " Não foi possível guardar a cache local: "
          + (cacheError.message || "erro de armazenamento") + ".";
      }
      renderHome();
      finishPlaylistLoading();
    } catch (error) {
      hidePlaylistLoading();
      state.error = error.message || "Não foi possível carregar a lista.";
      state.status = "";
      updateNotice();
    }
  }

  async function editPlaylist(data, id) {
    try {
      var current = state.playlists.filter(function (item) { return item.id === id; })[0];
      if (!current || state.activeId !== id) throw new Error("Só podes editar a lista ativa.");
      var updated = playlistFromForm(data, id);
      state.error = "";
      state.status = "";
      startPlaylistLoading("A testar as alterações da lista…");
      updateNotice();

      var loaded = await loadPlaylistWithTimeout(updated, updatePlaylistLoading);
      if (state.activeId !== id) throw new Error("A lista ativa mudou. Volta a selecionar a lista antes de guardar.");

      var playlists = state.playlists.map(function (item) {
        return item.id === id ? updated : item;
      });
      saveState(playlists, id, state.favorites);
      state.playlists = playlists;
      state.editingPlaylistId = "";
      updatePlaylistLoading(98, "A guardar as alterações…");
      var cacheWarning = "";
      try {
        await writeCatalogCache(id, loaded);
      } catch (cacheError) {
        try {
          await deleteCatalogCache(id);
        } catch (deleteError) {
          cacheWarning = " A cache anterior também não pôde ser removida: "
            + (deleteError.message || "erro de armazenamento") + ".";
        }
        cacheWarning = " Não foi possível guardar a nova cache: "
          + (cacheError.message || "erro de armazenamento") + "." + cacheWarning;
      }
      applyLoadedCatalog(updated, loaded, loaded.entries.length + " conteúdos carregados." + cacheWarning);
      finishPlaylistLoading();
    } catch (error) {
      hidePlaylistLoading();
      state.error = error.message || "Não foi possível guardar as alterações da lista.";
      state.status = "";
      updateNotice();
    }
  }

  async function loadPlaylist(item, onProgress) {
    if (item.type === "xtream") return loadXtream(item, onProgress);
    var response;
    if (onProgress) onProgress(5, "A obter canais da lista…");
    try {
      response = await fetch(item.url, { headers: { Accept: "*/*" } });
    } catch (error) {
      throw new Error("Não foi possível obter a lista. Confirma a ligação e se o servidor permite CORS para apps web.");
    }
    if (!response.ok) throw new Error("O servidor da lista respondeu com HTTP " + response.status + ".");
    if (onProgress) onProgress(55, "A processar os canais…");
    var text = await response.text();
    if (text.length > 20000000) throw new Error("A lista excede o limite de 20 MB.");
    var parsed = TugaPlaylist.parseM3u(text);
    parsed.entries.forEach(function (entry) { entry.id = item.id + "-" + entry.id; });
    if (onProgress) onProgress(95, "A preparar a lista…");
    return parsed;
  }

  function apiUrl(item, action, extra) {
    var url = new URL("player_api.php", item.server.replace(/\/+$/, "") + "/");
    url.searchParams.set("username", item.username);
    url.searchParams.set("password", item.password);
    url.searchParams.set("action", action);
    Object.keys(extra || {}).forEach(function (key) { url.searchParams.set(key, extra[key]); });
    return url.toString();
  }

  async function apiJson(item, action, extra) {
    var result = await apiData(item, action, extra);
    if (!Array.isArray(result)) throw new Error("O servidor Xtream não devolveu a lista esperada.");
    return result;
  }

  async function apiData(item, action, extra) {
    var response;
    try {
      response = await fetch(apiUrl(item, action, extra), { headers: { Accept: "application/json" } });
    } catch (error) {
      throw new Error("Falha de ligação ao servidor Xtream. Confirma a rede e o suporte CORS do servidor.");
    }
    if (response.status === 429) {
      var retryAfter = response.headers && response.headers.get("Retry-After");
      var waitMessage = retryAfter && /^\d+$/.test(retryAfter)
        ? " Aguarda " + retryAfter + " segundos antes de tentar novamente."
        : " Aguarda um pouco antes de tentar novamente.";
      throw new Error("O servidor limitou temporariamente os pedidos Xtream (HTTP 429); isso não significa necessariamente que as credenciais estejam erradas."
        + waitMessage);
    }
    if (!response.ok) throw new Error("O servidor Xtream respondeu com HTTP " + response.status + ".");
    var result;
    try { result = await response.json(); }
    catch (error) { throw new Error("O servidor Xtream devolveu uma resposta inválida."); }
    return result;
  }

  function categoryMap(categories) {
    var result = {};
    categories.forEach(function (item) {
      result[String(item.category_id)] = item.category_name || "Outros";
    });
    return result;
  }

  async function loadXtream(item, onProgress) {
    var actions = [
      "get_live_categories",
      "get_live_streams",
      "get_vod_categories",
      "get_vod_streams",
      "get_series_categories",
      "get_series"
    ];
    var milestones = [
      [15, "A carregar categorias de TV ao vivo…"],
      [25, "Canais de TV ao vivo carregados."],
      [40, "A carregar categorias de filmes…"],
      [60, "Filmes carregados."],
      [75, "A carregar categorias de séries…"],
      [95, "Séries carregadas."]
    ];
    var sets = [];
    if (onProgress) onProgress(5, "A carregar canais de TV ao vivo…");
    for (var i = 0; i < actions.length; i++) {
      if (i > 0) {
        await new Promise(function (resolve) { window.setTimeout(resolve, 500); });
      }
      sets.push(await apiJson(item, actions[i]));
      if (onProgress) onProgress(milestones[i][0], milestones[i][1]);
    }
    var liveCategories = categoryMap(sets[0]);
    var movieCategories = categoryMap(sets[2]);
    var seriesCategories = categoryMap(sets[4]);
    var entries = [];
    sets[1].forEach(function (row) {
      entries.push(xtreamEntry(row, liveCategories, "live", item));
    });
    sets[3].forEach(function (row) {
      entries.push(xtreamEntry(row, movieCategories, "movie", item));
    });
    sets[5].forEach(function (row) {
      entries.push(xtreamEntry(row, seriesCategories, "series", item));
    });
    entries = entries.filter(Boolean).slice(0, 50000);
    if (!entries.length) throw new Error("A conta Xtream não contém canais ou conteúdos disponíveis.");
    return { entries: entries, epgUrl: "" };
  }

  function xtreamEntry(row, categories, kind, playlist) {
    var id = row.stream_id || row.series_id;
    if (id == null) return null;
    var idText = String(id);
    var extension = /^[a-z0-9]{1,8}$/i.test(String(row.container_extension || ""))
      ? row.container_extension : kind === "live" ? "ts" : "mp4";
    var url;
    var fallbackUrls = [];
    if (kind === "live") {
      var candidates = TugaPlaylist.xtreamLiveCandidates(
        playlist.server, playlist.username, playlist.password, idText, extension, row.direct_source
      );
      url = candidates[0];
      fallbackUrls = candidates.slice(1);
    } else if (kind === "movie") {
      var path = "movie/" + encodeURIComponent(playlist.username) + "/" + encodeURIComponent(playlist.password)
        + "/" + encodeURIComponent(idText) + "." + extension;
      url = new URL(path, playlist.server.replace(/\/+$/, "") + "/").toString();
    } else {
      var seriesPath = "series/" + encodeURIComponent(playlist.username) + "/" + encodeURIComponent(playlist.password)
        + "/" + encodeURIComponent(idText) + ".mp4";
      url = new URL(seriesPath, playlist.server.replace(/\/+$/, "") + "/").toString();
    }
    return {
      id: playlist.id + "-" + kind + "-" + idText,
      sourceId: idText,
      name: row.name || row.title || "Sem título",
      category: categories[String(row.category_id)] || "Outros",
      logo: row.stream_icon || row.cover || row.cover_big || row.movie_image || "",
      url: url,
      fallbackUrls: fallbackUrls,
      kind: kind,
      seriesId: kind === "series" ? idText : ""
    };
  }

  function categoryNames(items) {
    var names = ["Todas"];
    var seen = Object.create(null);
    items.forEach(function (item) {
      var category = item.category || "Outros";
      if (!seen[category]) {
        seen[category] = true;
        names.push(category);
      }
    });
    return names;
  }

  function liveChannelRow(item) {
    return '<button class="row live-row ' + (item === state.selectedChannel ? "selected" : "")
      + '" data-action="channel" data-id="' + escapeHtml(item.id) + '"><span class="row-name">'
      + escapeHtml(item.name) + '</span></button>';
  }

  function renderLiveChannelBatch() {
    var list = document.getElementById("channels");
    if (!list) return;
    var previousLoadMore = list.querySelector('[data-action="load-more"]');
    var preserveFocus = previousLoadMore && document.activeElement === previousLoadMore;
    if (previousLoadMore) previousLoadMore.remove();

    var start = state.liveRenderedChannelCount;
    var end = Math.min(start + LIVE_CHANNEL_BATCH_SIZE, state.liveVisibleChannels.length);
    var rows = state.liveVisibleChannels.slice(start, end).map(liveChannelRow).join("");
    if (rows) list.insertAdjacentHTML("beforeend", rows);
    else if (start === 0) list.innerHTML = '<div class="empty-state">Não foram encontrados canais.</div>';
    state.liveRenderedChannelCount = end;

    if (end < state.liveVisibleChannels.length) {
      list.insertAdjacentHTML("beforeend", '<button class="row load-more" data-action="load-more">'
        + 'Carregar mais canais (' + (state.liveVisibleChannels.length - end) + ' restantes)</button>');
    }
    if (preserveFocus) {
      var nextLoadMore = list.querySelector('[data-action="load-more"]');
      if (nextLoadMore) nextLoadMore.focus();
      else if (end > start) list.lastElementChild.focus();
    }
  }

  function resetLiveChannelList() {
    var query = state.liveSearchQuery;
    state.liveVisibleChannels = state.liveCategoryChannels.filter(function (item) {
      return !query || item.name.toLowerCase().indexOf(query) >= 0;
    });
    state.liveRenderedChannelCount = 0;
    var list = document.getElementById("channels");
    if (!list) return;
    list.innerHTML = "";
    renderLiveChannelBatch();
  }

  function firstKind(kind) {
    return state.entries.filter(function (item) { return item.kind === kind; });
  }

  function renderLive() {
    stopPreview();
    var channels = firstKind("live");
    var categories = categoryNames(channels);
    var categoryCounts = Object.create(null);
    channels.forEach(function (item) {
      var category = item.category || "Outros";
      categoryCounts[category] = (categoryCounts[category] || 0) + 1;
    });
    if (categories.indexOf(state.selectedCategory) < 0) state.selectedCategory = "Todas";
    var filtered = channels.filter(function (item) {
      return state.selectedCategory === "Todas" || item.category === state.selectedCategory;
    });
    state.liveCategoryChannels = filtered;
    state.liveSearchQuery = "";
    state.liveVisibleChannels = filtered;
    state.liveRenderedChannelCount = 0;
    if (!state.selectedChannel || filtered.indexOf(state.selectedChannel) < 0) {
      state.selectedChannel = filtered[0] || null;
    }
    var categoryRows = categories.map(function (category) {
      var count = category === "Todas" ? channels.length : categoryCounts[category] || 0;
      return '<button class="row ' + (category === state.selectedCategory ? "selected" : "")
        + '" data-action="category" data-category="' + escapeHtml(category) + '"><span class="row-name">'
        + escapeHtml(category) + '</span><span class="count">' + count + '</span></button>';
    }).join("");
    var channelRows = filtered.slice(0, LIVE_CHANNEL_BATCH_SIZE).map(liveChannelRow).join("");
    state.liveRenderedChannelCount = Math.min(LIVE_CHANNEL_BATCH_SIZE, filtered.length);
    if (state.liveRenderedChannelCount < filtered.length) {
      channelRows += '<button class="row load-more" data-action="load-more">Carregar mais canais ('
        + (filtered.length - state.liveRenderedChannelCount) + ' restantes)</button>';
    }
    var selected = state.selectedChannel;
    var preview = selected
      ? '<div class="preview-screen"><video id="preview-video" muted autoplay playsinline></video>'
        + '<div id="preview-message" class="preview-message">A preparar pré-visualização…</div></div>'
        + '<div class="preview-info"><strong>' + escapeHtml(selected.name)
        + '</strong><p>' + escapeHtml(selected.category) + '</p><button class="primary" data-action="play" data-id="'
        + escapeHtml(selected.id) + '">▶ &nbsp; Abrir em ecrã inteiro</button></div>'
      : '<div class="empty-state"><h2>Sem canais</h2><p>Adiciona uma lista M3U ou Xtream para começar.</p></div>';
    app.innerHTML = header("TV ao vivo", "home")
      + '<section class="page-body live-layout"><aside class="panel"><h2 class="panel-title">Categorias</h2>'
      + '<input class="search" data-search="categories" placeholder="Pesquisar categoria" aria-label="Pesquisar categoria">'
      + '<div class="scroll-list" id="categories">' + categoryRows + '</div></aside>'
      + '<aside class="panel"><h2 class="panel-title">Canais</h2>'
      + '<input class="search" data-search="channels" placeholder="Pesquisar canais" aria-label="Pesquisar canais">'
      + '<div class="scroll-list" id="channels">' + channelRows + '</div></aside>'
      + '<section class="live-preview">' + preview + '</section></section>';
    state.currentPage = "live";
    bindSearch();
    if (selected) startPreview(selected);
    focusFirst();
  }

  function setMediaSource(element, item, url, onError) {
    var target = url || item.url;
    var type = TugaPlaylist.videoMimeType(target);
    if (type === "application/vnd.apple.mpegurl") type = "application/x-mpegURL";
    TugaMedia.open(element, target, { type: type, live: item.kind === "live", onError: onError });
  }

  function startPlayback(element, onError) {
    var promise = element.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch(function (error) {
        // AbortError só indica que a fonte mudou; não é uma falha do canal.
        if (!error || error.name !== "AbortError") onError(TugaMedia.elementFailure(element));
      });
    }
  }

  function stopPreview() {
    window.clearTimeout(previewTimeout);
    previewTimeout = null;
    if (previewVideo) {
      TugaMedia.close(previewVideo);
    }
    previewVideo = null;
    previewItem = null;
    previewCandidates = [];
    previewCandidateIndex = 0;
  }

  function startPreview(item) {
    previewVideo = document.getElementById("preview-video");
    previewItem = item;
    previewCandidates = mediaCandidates(item);
    previewCandidateIndex = 0;
    previewFailure = null;
    startPreviewCandidate(item);
  }

  function startPreviewCandidate(item) {
    var currentVideo = previewVideo;
    var message = document.getElementById("preview-message");
    if (!currentVideo || !item || previewCandidateIndex >= previewCandidates.length) {
      showPreviewError();
      return;
    }
    var attempt = previewCandidateIndex;
    currentVideo.muted = true;
    currentVideo.playsInline = true;
    if (message) {
      message.textContent = attempt === 0
        ? "A ligar à transmissão…"
        : "A tentar outro endereço (" + (attempt + 1) + "/" + previewCandidates.length + ")…";
      message.hidden = false;
    }
    function advance(failure) {
      if (previewVideo !== currentVideo || previewItem !== item || previewCandidateIndex !== attempt) return;
      previewFailure = TugaMedia.moreUseful(previewFailure, failure);
      window.clearTimeout(previewTimeout);
      previewCandidateIndex += 1;
      var next = previewCandidateIndex;
      // Pequena pausa para não esgotar o limite de ligações do fornecedor.
      previewTimeout = window.setTimeout(function () {
        if (previewVideo !== currentVideo || previewItem !== item || previewCandidateIndex !== next) return;
        startPreviewCandidate(item);
      }, CANDIDATE_DELAY_MS);
    }
    currentVideo.addEventListener("playing", function () {
      if (previewVideo !== currentVideo || previewItem !== item || previewCandidateIndex !== attempt) return;
      window.clearTimeout(previewTimeout);
      if (message) message.hidden = true;
    }, { once: true });
    // Com <source>, o erro dispara no <source> e não borbulha: usar captura.
    currentVideo.addEventListener("error", function () {
      advance(TugaMedia.elementFailure(currentVideo));
    }, { once: true, capture: true });
    setMediaSource(currentVideo, item, previewCandidates[attempt], advance);
    previewTimeout = window.setTimeout(function () { advance({ kind: "timeout" }); }, 15000);
    startPlayback(currentVideo, advance);
  }

  function showPreviewError() {
    window.clearTimeout(previewTimeout);
    previewTimeout = null;
    var message = document.getElementById("preview-message");
    if (message) {
      message.textContent = TugaMedia.describeFailure(previewFailure);
      message.hidden = false;
    }
  }

  function mediaCandidates(item) {
    var sources = [item.url];
    if (Array.isArray(item.fallbackUrls)) sources = sources.concat(item.fallbackUrls);
    else if (item.fallbackUrl) sources.push(item.fallbackUrl);
    var candidates = [];
    sources.forEach(function (url) {
      var source = String(url || "");
      if (item.kind === "live" && /\.ts(?=([?#]|$))/i.test(source)) {
        var hlsUrl = source.replace(/\.ts(?=([?#]|$))/i, ".m3u8");
        if (candidates.indexOf(hlsUrl) < 0) candidates.push(hlsUrl);
      }
      candidates.push(url);
    });
    return candidates.filter(function (url, index) {
      return TugaPlaylist.isHttpUrl(url) && candidates.indexOf(url) === index;
    });
  }

  function renderCatalog(kind) {
    stopPreview();
    var favoriteOnly = kind === "favorites";
    var actualKind = favoriteOnly ? "" : kind === "movies" ? "movie" : "series";
    var heading = favoriteOnly ? "Favoritos" : kind === "movies" ? "Filmes" : "Séries";
    var items = state.entries.filter(function (item) {
      return (favoriteOnly ? state.favorites.indexOf(item.id) >= 0 : item.kind === actualKind);
    });
    var categories = categoryNames(items);
    if (categories.indexOf(state.selectedCategory) < 0) state.selectedCategory = "Todas";
    var categoryHtml = categories.map(function (category) {
      var count = category === "Todas" ? items.length : items.filter(function (item) {
        return item.category === category;
      }).length;
      return '<button class="row ' + (category === state.selectedCategory ? "selected" : "")
        + '" data-action="category" data-category="' + escapeHtml(category) + '"><span class="row-name">'
        + escapeHtml(category) + '</span><span class="count">' + count + '</span></button>';
    }).join("");
    var cards = items.filter(function (item) {
      return (state.selectedCategory === "Todas" || item.category === state.selectedCategory)
        && (!state.query || item.name.toLowerCase().indexOf(state.query) >= 0);
    }).map(function (item, index) {
      var color = (index * 47 + 183) % 360;
      var art = safeImageUrl(item.logo)
        ? '<img src="' + escapeHtml(item.logo) + '" alt="' + escapeHtml(item.name) + '" loading="eager">'
        : '<span>' + escapeHtml(item.name) + '</span>';
      return '<button class="poster-card" data-action="' + (item.kind === "series" ? "open-series" : "play")
        + '" data-id="' + escapeHtml(item.id) + '">'
        + '<span class="poster-art" style="background:linear-gradient(145deg,hsl(' + color
        + ' 42% 34%),#19182d)">' + art + '</span><span class="poster-name">'
        + escapeHtml(item.name) + '</span></button>';
    }).join("");
    app.innerHTML = header(heading, "home") + '<section class="page-body catalog-page">'
      + '<div class="catalog-tools"><input class="search" data-search="catalog" placeholder="Pesquisar ' + heading.toLowerCase()
      + '" aria-label="Pesquisar ' + heading.toLowerCase() + '"><span class="count">'
      + items.length + ' conteúdos</span></div><div class="catalog-layout"><aside class="panel">'
      + '<h2 class="panel-title">Categorias</h2><div class="scroll-list" id="categories">' + categoryHtml
      + '</div></aside><div class="panel"><div class="poster-grid">'
      + (cards || '<div class="empty-state">Não há conteúdos nesta categoria.</div>')
      + '</div></div></div></section>';
    state.currentPage = favoriteOnly ? "favorites" : kind;
    bindPosterFallbacks();
    bindSearch();
    focusFirst();
  }

  async function openSeries(item) {
    if (!item) return;
    var playlist = activePlaylist();
    if (!playlist || playlist.type !== "xtream") {
      play(item);
      return;
    }
    state.error = "";
    state.status = "A carregar episódios…";
    state.selectedSeason = "";
    state.currentPage = "series-detail";
    app.innerHTML = header(item.name, "series")
      + '<div class="empty-state"><p>A carregar temporadas e episódios…</p></div>';
    try {
      var details = await apiData(playlist, "get_series_info", { series_id: item.sourceId });
      if (!details || !details.episodes || typeof details.episodes !== "object") {
        throw new Error("O servidor não devolveu episódios para esta série.");
      }
      var episodeRows = [];
      Object.keys(details.episodes).sort(function (left, right) {
        return Number(left) - Number(right);
      }).forEach(function (season) {
        var episodes = details.episodes[season];
        if (!Array.isArray(episodes)) return;
        episodes.forEach(function (episode) {
          if (episode.id == null) return;
          var extension = /^[a-z0-9]{1,8}$/i.test(String(episode.container_extension || ""))
            ? episode.container_extension : "mp4";
          var url = "series/" + encodeURIComponent(playlist.username) + "/"
            + encodeURIComponent(playlist.password) + "/" + encodeURIComponent(String(episode.id))
            + "." + encodeURIComponent(extension);
          episodeRows.push({
            id: playlist.id + "-episode-" + item.sourceId + "-" + episode.id,
            name: episode.title || episode.name || ("Episódio " + (episode.episode_num || "")),
            category: item.category,
            logo: episode.info && episode.info.movie_image ? episode.info.movie_image : item.logo,
            url: new URL(url, playlist.server.replace(/\/+$/, "") + "/").toString(),
            kind: "episode",
            season: String(season),
            episodeNumber: episode.episode_num || ""
          });
        });
      });
      if (!episodeRows.length) throw new Error("Esta série não tem episódios disponíveis.");
      state.seriesEpisodes = episodeRows;
      renderSeriesDetail(item);
    } catch (error) {
      state.error = error.message || "Não foi possível carregar os episódios.";
      app.innerHTML = header(item.name, "series")
        + '<div class="empty-state"><h2>Não foi possível carregar a série</h2><p>'
        + escapeHtml(state.error) + '</p></div>';
    }
  }

  function renderSeriesDetail(series) {
    var seasons = [];
    state.seriesEpisodes.forEach(function (episode) {
      if (seasons.indexOf(episode.season) < 0) seasons.push(episode.season);
    });
    var selectedSeason = state.selectedSeason && seasons.indexOf(state.selectedSeason) >= 0
      ? state.selectedSeason : seasons[0];
    state.selectedSeason = selectedSeason;
    var seasonButtons = seasons.map(function (season) {
      return '<button class="secondary ' + (season === selectedSeason ? "selected" : "")
        + '" data-action="season" data-season="' + escapeHtml(season) + '">Temporada '
        + escapeHtml(season) + '</button>';
    }).join("");
    var episodes = state.seriesEpisodes.map(function (episode, index) {
      if (episode.season !== selectedSeason) return "";
      return '<button class="row episode-row" data-action="play-episode" data-index="' + index
        + '"><span class="row-name">' + escapeHtml(episode.episodeNumber
          ? episode.episodeNumber + ". " + episode.name : episode.name) + '</span><span>▶</span></button>';
    }).join("");
    app.innerHTML = header("Séries · " + series.name, "series")
      + '<section class="page-body series-detail"><div class="toolbar">' + seasonButtons
      + '</div><div class="panel scroll-list">' + episodes + '</div></section>';
    state.currentPage = "series-detail";
    focusFirst();
  }

  function safeImageUrl(value) {
    return TugaPlaylist.isHttpUrl(value);
  }

  function bindPosterFallbacks() {
    Array.prototype.forEach.call(app.querySelectorAll(".poster-art img"), function (image) {
      image.addEventListener("error", function () {
        var fallback = document.createElement("span");
        fallback.className = "poster-art-fallback";
        fallback.textContent = image.alt || "Sem imagem";
        image.parentNode.replaceChild(fallback, image);
      }, { once: true });
    });
  }

  function bindSearch() {
    Array.prototype.forEach.call(app.querySelectorAll("[data-search]"), function (input) {
      input.addEventListener("input", function () {
        var query = input.value.toLowerCase().trim();
        if (input.dataset.search === "categories") {
          var list = document.getElementById("categories");
          Array.prototype.forEach.call(list.children, function (row) {
            row.classList.toggle("hidden", row.dataset.category.toLowerCase().indexOf(query) < 0);
          });
        } else if (input.dataset.search === "channels") {
          state.liveSearchQuery = query;
          resetLiveChannelList();
        } else {
          state.query = query;
          renderCatalog(state.currentPage);
          var newSearch = app.querySelector('[data-search="catalog"]');
          newSearch.value = query;
          newSearch.focus();
        }
      });
    });
  }

  function itemById(id) {
    for (var i = 0; i < state.entries.length; i++) {
      if (state.entries[i].id === id) return state.entries[i];
    }
    return null;
  }

  function toggleFavorite(item) {
    var favorites = state.favorites.slice();
    var index = favorites.indexOf(item.id);
    if (index >= 0) favorites.splice(index, 1);
    else favorites.push(item.id);
    saveState(state.playlists, state.activeId, favorites);
    state.favorites = favorites;
    updatePlayerFavorite();
  }

  function updatePlayerFavorite() {
    var button = document.getElementById("player-favorite");
    if (!state.currentItem || !button) return;
    var saved = state.favorites.indexOf(state.currentItem.id) >= 0;
    button.textContent = saved ? "♥" : "♡";
    button.setAttribute("aria-label", saved ? "Remover dos favoritos" : "Adicionar aos favoritos");
  }

  function play(item) {
    if (!item || !safeImageUrl(item.url)) {
      setNotice("O endereço desta transmissão não é válido.");
      return;
    }
    stopPreview();
    state.currentItem = item;
    playerCandidates = mediaCandidates(item);
    playerCandidateIndex = 0;
    playerFailure = null;
    playerAttempt += 1;
    userPaused = false;
    document.getElementById("player-title").textContent = item.name;
    document.getElementById("player-status").textContent = "A ligar à transmissão…";
    player.classList.remove("hidden");
    video.muted = false;
    startPlayerCandidate();
    updatePlayerFavorite();
    document.getElementById("player-back").focus();
  }

  function closePlayer() {
    window.clearTimeout(playerTimeout);
    playerAttempt += 1;
    TugaMedia.close(video);
    player.classList.add("hidden");
    state.currentItem = null;
    if (state.currentPage === "live" && state.selectedChannel) startPreview(state.selectedChannel);
    focusFirst();
  }

  function startPlayerCandidate() {
    if (!state.currentItem || playerCandidateIndex >= playerCandidates.length) {
      playerAttempt += 1;
      showPlaybackError();
      return;
    }
    userPaused = false;
    var status = document.getElementById("player-status");
    var attempt = ++playerAttempt;
    var url = playerCandidates[playerCandidateIndex];
    status.textContent = playerCandidateIndex === 0
      ? "A ligar à transmissão…"
      : "A tentar outro endereço (" + (playerCandidateIndex + 1) + "/" + playerCandidates.length + ")…";
    var failed = false;
    function advance(failure) {
      // A mesma falha pode chegar pelo evento "error" e por play(): conta uma vez.
      if (failed || !state.currentItem || playerAttempt !== attempt) return;
      failed = true;
      playerFailure = TugaMedia.moreUseful(playerFailure, failure);
      window.clearTimeout(playerTimeout);
      playerCandidateIndex += 1;
      playerTimeout = window.setTimeout(function () {
        if (!state.currentItem || playerAttempt !== attempt) return;
        startPlayerCandidate();
      }, CANDIDATE_DELAY_MS);
    }
    video.addEventListener("error", function () {
      advance(TugaMedia.elementFailure(video));
    }, { once: true, capture: true });
    video.addEventListener("playing", function () {
      if (playerAttempt !== attempt) return;
      window.clearTimeout(playerTimeout);
      status.textContent = "A reproduzir";
    }, { once: true });
    setMediaSource(video, state.currentItem, url, advance);
    playerTimeout = window.setTimeout(function () { advance({ kind: "timeout" }); }, 15000);
    startPlayback(video, advance);
  }

  function showPlaybackError() {
    window.clearTimeout(playerTimeout);
    document.getElementById("player-status").textContent = TugaMedia.describeFailure(playerFailure);
  }

  function setNotice(message, error) {
    state.status = error ? "" : message;
    state.error = error ? message : "";
    var notices = [
      document.getElementById("playlist-notice"),
      document.getElementById("playlist-feedback")
    ].filter(Boolean);
    if (notices.length) {
      notices.forEach(function (notice) {
        notice.textContent = message;
        notice.classList.remove("hidden");
        notice.classList.toggle("error", !!error);
      });
    } else {
      renderHome();
    }
  }

  function updateNotice() {
    [document.getElementById("playlist-notice"), document.getElementById("playlist-feedback")]
      .filter(Boolean).forEach(function (notice) {
        notice.textContent = state.error || state.status || "";
        notice.classList.toggle("hidden", !state.error && !state.status);
        notice.classList.toggle("error", !!state.error);
      });
  }

  async function refreshActive() {
    var item = activePlaylist();
    if (!item) {
      state.error = "Ainda não tens uma lista ativa.";
      renderPlaylists();
      return;
    }
    try {
      state.status = "A atualizar a lista…";
      state.error = "";
      renderCurrentPage();
      startPlaylistLoading("A atualizar a lista…");
      var loaded = await loadPlaylistWithTimeout(item, updatePlaylistLoading);
      updatePlaylistLoading(98, "A guardar a lista atualizada…");
      var cacheWarning = "";
      try {
        await writeCatalogCache(item.id, loaded);
      } catch (cacheError) {
        cacheWarning = " Não foi possível guardar a cache local: "
          + (cacheError.message || "erro de armazenamento") + ".";
      }
      applyLoadedCatalog(item, loaded, loaded.entries.length + " conteúdos carregados." + cacheWarning);
      finishPlaylistLoading();
    } catch (error) {
      hidePlaylistLoading();
      state.error = (state.entries.length ? "A cache guardada continua disponível. " : "")
        + (error.message || "Não foi possível atualizar a lista.");
      state.status = "";
      renderCurrentPage();
    }
  }

  async function restoreActivePlaylist(item) {
    var hasCache = false;
    try {
      var cached = await readCatalogCache(item.id);
      if (state.activeId !== item.id) return;
      if (cached && Array.isArray(cached.entries)) {
        hasCache = true;
        applyLoadedCatalog(item, {
          entries: cached.entries,
          epgUrl: cached.epgUrl || ""
        }, cached.entries.length + " conteúdos guardados. Usa Atualizar para procurar alterações.");
        return;
      }
    } catch (cacheError) {
      state.error = "Não foi possível ler a cache local dos canais: "
        + (cacheError.message || "erro de armazenamento") + ".";
      state.status = "";
      renderCurrentPage();
    }

    if (state.activeId !== item.id) return;
    if (!hasCache) {
      state.status = "A carregar a lista guardada…";
      state.error = "";
      renderCurrentPage();
    }

    try {
      var loaded = await loadPlaylistWithTimeout(item);
      if (state.activeId !== item.id) return;
      var cacheWarning = "";
      try {
        await writeCatalogCache(item.id, loaded);
      } catch (cacheError) {
        cacheWarning = " Não foi possível guardar a cache local: "
          + (cacheError.message || "erro de armazenamento") + ".";
      }
      applyLoadedCatalog(item, loaded, loaded.entries.length + " conteúdos carregados." + cacheWarning);
    } catch (error) {
      if (state.activeId !== item.id) return;
      state.status = hasCache ? "A usar os últimos conteúdos guardados." : "";
      state.error = (hasCache ? "Não foi possível atualizar a lista. " : "")
        + (error.message || "Não foi possível carregar a lista guardada.");
      renderCurrentPage();
    }
  }

  async function activatePlaylist(id) {
    var item = state.playlists.filter(function (playlist) { return playlist.id === id; })[0];
    if (!item) return;
    state.status = "A carregar " + item.name + "…";
    state.error = "";
    renderPlaylists();
    startPlaylistLoading("A carregar " + item.name + "…");
    try {
      var loaded = await loadPlaylistWithTimeout(item, updatePlaylistLoading);
      saveState(state.playlists, item.id, state.favorites);
      state.activeId = item.id;
      state.entries = loaded.entries;
      state.epgUrl = loaded.epgUrl || "";
      state.selectedCategory = "Todas";
      state.selectedChannel = firstKind("live")[0] || null;
      state.status = loaded.entries.length + " conteúdos carregados.";
      updatePlaylistLoading(98, "A guardar a lista nesta TV…");
      try {
        await writeCatalogCache(item.id, loaded);
      } catch (cacheError) {
        state.status += " Não foi possível guardar a cache local: "
          + (cacheError.message || "erro de armazenamento") + ".";
      }
      renderHome();
      finishPlaylistLoading();
    } catch (error) {
      hidePlaylistLoading();
      state.error = error.message || "Não foi possível carregar a lista.";
      state.status = "";
      renderPlaylists();
    }
  }

  function removePlaylist(id) {
    var item = state.playlists.filter(function (playlist) { return playlist.id === id; })[0];
    if (!item || !window.confirm('Remover a lista "' + item.name + '" desta TV?')) return;
    var removedActive = state.activeId === id;
    var playlists = state.playlists.filter(function (playlist) { return playlist.id !== id; });
    var activeId = removedActive ? "" : state.activeId;
    try {
      saveState(playlists, activeId, state.favorites);
    } catch (error) {
      state.error = error.message || "Não foi possível remover a lista.";
      renderPlaylists();
      return;
    }
    state.playlists = playlists;
    deleteCatalogCache(id).catch(function (error) {
      state.error = error.message || "Não foi possível remover a cache da lista.";
      state.status = "";
      renderCurrentPage();
    });
    if (removedActive) {
      state.activeId = activeId;
      state.entries = [];
    }
    if (removedActive && state.playlists.length) activatePlaylist(state.playlists[0].id);
    else renderPlaylists();
  }

  function openPage(page) {
    state.error = "";
    state.status = "";
    if (page === "movies" || page === "series" || page === "favorites") {
      state.query = "";
      state.selectedCategory = "Todas";
    }
    if (page === "home") renderHome();
    else if (page === "playlists") renderPlaylists();
    else if (page === "live") renderLive();
    else if (page === "movies" || page === "series" || page === "favorites") renderCatalog(page);
  }

  function focusFirst() {
    window.setTimeout(function () {
      if (state.currentPage === "home") {
        focusHome();
        return;
      }
      var first = app.querySelector("button:not(:disabled), input:not(:disabled), select:not(:disabled)");
      if (first) first.focus();
    }, 0);
  }

  function back() {
    if (!player.classList.contains("hidden")) {
      closePlayer();
      return;
    }
    if (state.currentPage !== "home") {
      renderHome();
      return;
    }
    if (!closeHomeDialog()) askToExit();
  }

  app.addEventListener("click", function (event) {
    var target = event.target.closest("[data-action]");
    if (!target) return;
    var action = target.dataset.action;
    if (action === "open") openPage(target.dataset.page);
    else if (action === "back") openPage(target.dataset.target || "home");
    else if (action === "reload") window.location.reload();
    else if (action === "exit") askToExit();
    else if (action === "confirm-exit") window.close();
    else if (action === "close-dialog") closeHomeDialog();
    else if (action === "unavailable") {
      showHomeDialog(target.textContent + " ainda não está disponível na aplicação para TV LG.",
        '<button class="primary" data-action="close-dialog">OK</button>');
    }
    else if (action === "show-form") showPlaylistForm();
    else if (action === "edit") {
      var item = state.playlists.filter(function (playlist) {
        return playlist.id === target.dataset.id && playlist.id === state.activeId;
      })[0];
      if (item) showPlaylistForm(item);
    } else if (action === "cancel-form") {
      state.editingPlaylistId = "";
      document.getElementById("playlist-form").reset();
      document.getElementById("playlist-form").classList.add("hidden");
      state.error = "";
      state.status = "";
      updateNotice();
    } else if (action === "activate") activatePlaylist(target.dataset.id);
    else if (action === "remove") removePlaylist(target.dataset.id);
    else if (action === "refresh") refreshActive();
    else if (action === "category") {
      state.selectedCategory = target.dataset.category;
      if (state.currentPage === "live") renderLive();
      else renderCatalog(state.currentPage);
    } else if (action === "load-more") {
      renderLiveChannelBatch();
    } else if (action === "channel") {
      state.selectedChannel = itemById(target.dataset.id);
      renderLive();
    } else if (action === "open-series") openSeries(itemById(target.dataset.id));
    else if (action === "season") {
      state.selectedSeason = target.dataset.season;
      renderSeriesDetail({ name: document.querySelector(".page-head h1").textContent.replace(/^Séries · /, "") });
    } else if (action === "play-episode") {
      play(state.seriesEpisodes[Number(target.dataset.index)]);
    } else if (action === "play") play(itemById(target.dataset.id));
  });

  app.addEventListener("focusin", function (event) {
    if (event.target.dataset.home) homeFocus = event.target.dataset.home;
  });
  // O ponteiro do Magic Remote leva o foco consigo no menu principal.
  app.addEventListener("mouseover", function (event) {
    var button = state.currentPage === "home" && event.target.closest("button");
    if (!button) return;
    if (!app.querySelector(".home-dialog") || button.closest(".home-dialog")) button.focus();
  });
  window.setInterval(updateHomeClock, 10000);

  function moveHomeFocus(direction) {
    var scope = app.querySelector(".home-dialog") || app.querySelector(".home-page");
    var buttons = Array.prototype.slice.call(scope.querySelectorAll("button"));
    var current = buttons.indexOf(document.activeElement);
    if (current < 0) {
      focusHome();
      return;
    }
    var next = TugaNavigation.nextIndex(buttons.map(function (button) {
      return button.getBoundingClientRect();
    }), current, direction);
    if (next >= 0) buttons[next].focus();
  }

  document.getElementById("player-back").addEventListener("click", closePlayer);
  document.getElementById("player-favorite").addEventListener("click", function () {
    if (!state.currentItem) return;
    try {
      toggleFavorite(state.currentItem);
    } catch (error) {
      document.getElementById("player-status").textContent = error.message || "Não foi possível guardar o favorito.";
    }
  });
  document.getElementById("play-pause").addEventListener("click", togglePlayback);
  function togglePlayback() {
    if (video.paused) {
      userPaused = false;
      var promise = video.play();
      if (promise && typeof promise.catch === "function") promise.catch(showPlaybackError);
    } else {
      userPaused = true;
      video.pause();
      document.getElementById("player-status").textContent = "Em pausa";
    }
  }
  video.addEventListener("playing", function () {
    document.getElementById("player-status").textContent = "A reproduzir";
  });
  video.addEventListener("waiting", function () {
    if (state.currentItem) document.getElementById("player-status").textContent = "A carregar a transmissão…";
  });
  video.addEventListener("stalled", function () {
    if (state.currentItem) document.getElementById("player-status").textContent = "A transmissão está temporariamente sem dados.";
  });
  video.addEventListener("pause", function () {
    if (userPaused && !video.ended && state.currentItem) {
      document.getElementById("player-status").textContent = "Em pausa";
    }
  });

  document.addEventListener("keydown", function (event) {
    var keyCode = event.keyCode || event.which;
    var editingText = event.target.matches("input, textarea") || event.target.isContentEditable;
    if (event.key === "Escape" || keyCode === 461 || keyCode === 10009
        || (event.key === "Backspace" && !editingText)) {
      event.preventDefault();
      back();
      return;
    }
    if (!player.classList.contains("hidden")) {
      if (event.key === " " || event.key === "MediaPlayPause") {
        event.preventDefault();
        togglePlayback();
      }
      return;
    }
    if (event.target.matches("input, select, textarea")) return;
    if (event.key === "ArrowRight" || event.key === "ArrowDown"
        || event.key === "ArrowLeft" || event.key === "ArrowUp") {
      if (state.currentPage === "home") {
        event.preventDefault();
        moveHomeFocus(event.key.slice(5).toLowerCase());
        return;
      }
      var focusable = Array.prototype.slice.call(app.querySelectorAll(
        "button:not(:disabled):not(.hidden), input:not(:disabled):not(.hidden), select:not(:disabled):not(.hidden)"
      )).filter(function (element) { return element.offsetParent !== null; });
      if (!focusable.length) return;
      var index = focusable.indexOf(document.activeElement);
      var forward = event.key === "ArrowRight" || event.key === "ArrowDown";
      var next = (index + (forward ? 1 : -1) + focusable.length) % focusable.length;
      focusable[next].focus();
      event.preventDefault();
    }
  });

  try {
    readStoredState();
    var savedActive = activePlaylist();
    if (savedActive) state.status = "A carregar a lista guardada…";
    renderHome();
    if (savedActive) restoreActivePlaylist(savedActive);
  } catch (error) {
    app.innerHTML = '<section class="empty-state"><h1>Tuga IPTV</h1><p>'
      + escapeHtml(error.message) + '</p><button class="primary" data-action="reload">Reiniciar</button></section>';
  }
}());
