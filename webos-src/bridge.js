// window.tuga para a TV LG: o que no Windows é feito pelo main.cjs e pelo preload.cjs.
const TUGA_VERSION = '__VERSION__';
const LICENSE_PUBLIC_KEY = '__LICENSE_PUBLIC_KEY__';

(() => {
  const SETTINGS_KEY = 'tugaiptv.webos.v2';
  const OLD_SETTINGS_KEY = 'tugaiptv.webos.v1';
  const LICENSE_KEY = 'tugaiptv.webos.license';
  const CATALOG_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  const downloadListeners = [];

  const readJson = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };

  // ----- Definições -----
  async function readSettings() {
    const saved = readJson(SETTINGS_KEY);
    if (saved) {
      const settings = await vault.openSettings(saved).catch(() => {
        throw new Error('Não foi possível abrir os dados guardados. Fecha a aplicação e volta a abri-la.');
      });
      if (!saved.sealed) await writeSettings(settings); // cifra o que as versões anteriores guardaram
      return settings;
    }
    const old = readJson(OLD_SETTINGS_KEY);
    if (!old || !Array.isArray(old.playlists)) return {};
    const settings = migrateSettings(old);
    await writeSettings(settings);
    localStorage.removeItem(OLD_SETTINGS_KEY);
    indexedDB.deleteDatabase('tugaiptv-webos'); // catálogos no formato antigo
    return settings;
  }

  // Grava pela ordem dos pedidos: cifrar é assíncrono e uma gravação antiga não pode ficar por cima de uma nova.
  let lastWrite = Promise.resolve();
  function writeSettings(value) {
    const settings = JSON.parse(JSON.stringify(value));
    const write = lastWrite.then(async () => {
      // Sem cofre (base de dados da TV indisponível), a app continua a guardar como antes em vez de perder as listas.
      const saved = await vault.sealSettings(settings).catch(() => settings);
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved));
      return true;
    });
    lastWrite = write.catch(() => {});
    return write;
  }

  // Até à versão 0.1 da app LG os favoritos eram "<lista>-<tipo>-<id>"; só os das listas Xtream têm id próprio.
  function migrateSettings(old) {
    const playlists = old.playlists.map(({ id, name, type, url, server, username, password }) =>
      ({ id, name, type, url, server, username, password, source: 'local' }));
    const favorites = [];
    for (const favorite of old.favorites || []) {
      const playlist = playlists.find(item => item.type === 'xtream' && String(favorite).startsWith(`${item.id}-`));
      const match = playlist && /^(live|movie|series)-(.+)$/.exec(favorite.slice(playlist.id.length + 1));
      if (match) favorites.push(match[1] === 'live' ? match[2] : `${match[1]}:${match[2]}`);
    }
    return { playlists, activeId: old.activeId || playlists[0]?.id || '', favorites };
  }

  // ----- Catálogos -----
  let database;
  const openDatabase = () => (database ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('tugaiptv-catalogs', 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      // Os catálogos da versão 1 não estavam cifrados; voltam a ser descarregados.
      if (db.objectStoreNames.contains('catalogs')) db.deleteObjectStore('catalogs');
      db.createObjectStore('catalogs');
      db.createObjectStore('keys');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
  async function inStore(name, mode, action) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(name, mode);
      const request = action(transaction.objectStore(name));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }
  const catalogStore = (mode, action) => inStore('catalogs', mode, action);

  const vault = TugaVault.createVault(async () => {
    const saved = await inStore('keys', 'readonly', store => store.get('vault'));
    if (saved) return saved;
    const keys = await TugaVault.createKeys();
    await inStore('keys', 'readwrite', store => store.put(keys, 'vault'));
    return keys;
  });
  // Pede à TV para não apagar a base de dados, onde estão as chaves, quando faltar espaço.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  const catalogKeyFor = (source, kind) => vault.nameFor(`${source}\n${kind}`);
  async function readCatalog(source, kind) {
    try {
      const key = await catalogKeyFor(source, kind);
      const saved = await catalogStore('readonly', store => store.get(key));
      const text = saved && await vault.open(saved.sealed);
      return text ? { text, savedAt: saved.savedAt } : null;
    } catch {
      return null;
    }
  }
  async function writeCatalog(source, kind, text) {
    const key = await catalogKeyFor(source, kind);
    const sealed = await vault.seal(text);
    return catalogStore('readwrite', store => store.put({ sealed, savedAt: Date.now() }, key));
  }

  // Remove catálogos que não são atualizados há um mês.
  const pruneCatalogs = () => catalogStore('readwrite', store => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (Date.now() - cursor.value.savedAt > CATALOG_MAX_AGE_MS) cursor.delete();
      cursor.continue();
    };
    return request;
  });

  // ----- Rede -----
  async function readBody(response, progressId) {
    if (!progressId || !response.body) return new Uint8Array(await response.arrayBuffer());
    // Com compressão, Content-Length não corresponde aos bytes que se leem.
    const total = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length')) || 0;
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    let last = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (Date.now() - last < 150) continue;
      last = Date.now();
      downloadListeners.forEach(listener => listener({ id: progressId, received, total }));
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }

  async function gunzip(body) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Esta TV não consegue abrir ficheiros EPG comprimidos (.gz).');
    const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function request(address, { method = 'GET', headers = {}, body, timeout = 45000, progressId = '' } = {}) {
    if (!/^https?:\/\//i.test(address)) throw new Error('Só são aceites endereços HTTP ou HTTPS.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeout, 180000));
    try {
      const response = await fetch(address, { method, headers, body, signal: controller.signal, redirect: 'follow' });
      let data = await readBody(response, progressId);
      if (data[0] === 0x1f && data[1] === 0x8b) data = await gunzip(data); // EPG em .gz
      return { status: response.status, ok: response.ok, text: new TextDecoder().decode(data) };
    } finally {
      clearTimeout(timer);
    }
  }

  // ----- Serviços da TV -----
  function callTv(uri, parameters) {
    return new Promise((resolve, reject) => {
      const Bridge = window.PalmServiceBridge || window.WebOSServiceBridge;
      if (!Bridge) { reject(new Error('Serviço da TV indisponível.')); return; }
      const bridge = new Bridge();
      const timer = setTimeout(() => reject(new Error('A TV não respondeu.')), 3000);
      bridge.onservicecallback = text => {
        clearTimeout(timer);
        let answer;
        try { answer = JSON.parse(text); } catch { answer = {}; }
        if (answer.returnValue === false) reject(new Error(answer.errorText || 'A TV recusou o pedido.'));
        else resolve(answer);
      };
      bridge.call(uri, JSON.stringify(parameters));
    });
  }

  async function tvId() {
    const { idList = [] } = await callTv('luna://com.webos.service.sm/deviceid/getIDs', { idType: ['LGUDID'] });
    return idList.find(item => item.idType === 'LGUDID')?.idValue || '';
  }

  async function openExternal(address) {
    if (!/^https?:\/\//i.test(address)) return;
    try {
      await callTv('luna://com.webos.applicationManager/launch', { id: 'com.webos.app.browser', params: { target: address } });
    } catch {
      showMessage('Abrir no browser', `Abre este endereço no telemóvel ou no computador:\n\n${address}`);
    }
  }

  const license = TugaLicense.createLicenseClient({
    publicKey: LICENSE_PUBLIC_KEY,
    store: {
      read: () => readJson(LICENSE_KEY) || {},
      write: changes => localStorage.setItem(LICENSE_KEY, JSON.stringify({ ...readJson(LICENSE_KEY), ...changes })),
    },
    tvId,
    async post(url, body) {
      let response;
      try {
        response = await request(url, { method: 'POST', timeout: 20000, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      } catch {
        throw new Error('Não foi possível contactar o serviço para verificar a licença. Confirma a ligação à Internet.');
      }
      let data = {};
      try { data = JSON.parse(response.text); } catch { /* resposta sem JSON */ }
      if (!response.ok) throw new Error(data.error || `O servidor recusou a verificação (HTTP ${response.status}).`);
      return data;
    },
  });

  window.tuga = {
    readSettings,
    writeSettings,
    request,
    onDownload: listener => downloadListeners.push(listener),
    readTracks: async () => null, // as faixas são lidas pelo próprio leitor da TV
    openExternal,
    checkLicense: options => license.check(options),
    activateLicense: options => license.activate(options),
    version: async () => TUGA_VERSION,
    readCatalog,
    writeCatalog,
  };
  pruneCatalogs().catch(() => {});
})();
