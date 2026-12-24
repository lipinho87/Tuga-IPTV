const { app, BrowserWindow, ipcMain, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { createHash, randomUUID } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { createLicenseClient } = require('./license.cjs');
const { TrackProbe } = require('./tracks.cjs');
const { DolbyDecoder } = require('./dolby.cjs');
const { createUpdater } = require('./updates.cjs');
const { updateFeed } = require('./package.json');

const DEFAULT_SERVICE_URL = 'https://tugaiptv-portal.tugaiptv.workers.dev';
let mainWindow;
let streamProxy;
let streamProxyPort = 0;
const dolbyDecoder = new DolbyDecoder();
let trackProbe = null; // faixas e legendas do vídeo aberto no leitor

function safeWebUrl(value) {
  const parsed = new URL(value);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Só são aceites endereços HTTP ou HTTPS.');
  }
  return parsed;
}

function makeProxyServer() {
  return http.createServer((request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Origin, Accept');
    response.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405);
      response.end();
      return;
    }
    try {
      const requestUrl = new URL(request.url, 'http://127.0.0.1');
      const initialUrl = safeWebUrl(requestUrl.searchParams.get('url') || '');
      let customHeaders = {};
      try { customHeaders = JSON.parse(requestUrl.searchParams.get('headers') || '{}'); } catch { }
      const headers = {
        'user-agent': customHeaders['User-Agent'] || 'TugaIPTV/1.0 Windows',
        accept: customHeaders.Accept || '*/*',
      };
      if (customHeaders.Referer) headers.referer = customHeaders.Referer;
      if (customHeaders.Origin) headers.origin = customHeaders.Origin;
      if (request.headers.range) headers.range = request.headers.range;
      let upstream;
      const connect = (remote, redirectsLeft) => {
        const transport = remote.protocol === 'https:' ? https : http;
        upstream = transport.request(remote, { method: request.method, headers }, upstreamResponse => {
          const location = upstreamResponse.headers.location;
          if (location && [301, 302, 303, 307, 308].includes(upstreamResponse.statusCode)) {
            upstreamResponse.resume();
            try {
              if (!redirectsLeft) throw new Error('Demasiados redirecionamentos.');
              connect(safeWebUrl(new URL(location, remote)), redirectsLeft - 1);
            } catch {
              response.writeHead(502);
              response.end();
            }
            return;
          }
          const isPlaylist = /\.m3u8?$/i.test(remote.pathname)
            || String(upstreamResponse.headers['content-type'] || '').toLowerCase().includes('mpegurl');
          const forwarded = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control'];
          for (const header of forwarded) {
            if (header === 'content-length' && isPlaylist) continue;
            if (upstreamResponse.headers[header]) response.setHeader(header, upstreamResponse.headers[header]);
          }
          // O som e as legendas são lidos à passagem: a cache do disco não os pode saltar.
          if (requestUrl.searchParams.has('tracks')) response.setHeader('cache-control', 'no-store');
          response.writeHead(upstreamResponse.statusCode || 502);
          if (!isPlaylist || request.method === 'HEAD') {
            const status = upstreamResponse.statusCode;
            if (trackProbe && requestUrl.searchParams.get('tracks') === trackProbe.id && (status === 200 || status === 206)) {
              const range = /bytes (\d+)-/.exec(upstreamResponse.headers['content-range'] || '');
              upstreamResponse.on('data', trackProbe.connection(status === 206 && range ? Number(range[1]) : 0));
            }
            upstreamResponse.pipe(response);
            return;
          }
          const chunks = [];
          upstreamResponse.on('data', chunk => chunks.push(chunk));
          upstreamResponse.on('end', () => {
            const wrap = address => {
              const target = new URL(address, remote).toString();
              const query = new URLSearchParams({ url: target, headers: JSON.stringify(customHeaders) });
              return `http://127.0.0.1:${streamProxyPort}/stream?${query}`;
            };
            const body = Buffer.concat(chunks).toString('utf8').split(/\r?\n/).map(line => {
              const trimmed = line.trim();
              if (!trimmed) return line;
              if (!trimmed.startsWith('#')) return wrap(trimmed);
              return line.replace(/URI="([^"]+)"/g, (_match, uri) => `URI="${wrap(uri)}"`);
            }).join('\n');
            response.end(body);
          });
        });
        upstream.on('error', () => {
          if (!response.headersSent) response.writeHead(502);
          response.end();
        });
        upstream.end();
      };
      response.on('close', () => upstream.destroy());
      connect(initialUrl, 5);
    } catch (error) {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(error.message || 'Endereço de transmissão inválido.');
    }
  });
}

async function preferencesPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

async function readPreferences() {
  let settings;
  try {
    settings = JSON.parse(await fs.readFile(await preferencesPath(), 'utf8'));
  } catch {
    return {};
  }
  // Versões antigas guardavam aqui o catálogo inteiro (centenas de MB); agora fica em ficheiros próprios.
  let migrated = false;
  for (const playlist of settings.playlists || []) {
    if (!Array.isArray(playlist.live)) continue;
    playlist.counts = { live: playlist.live.length, movies: playlist.movies?.length || 0, series: playlist.series?.length || 0 };
    for (const field of ['live', 'movies', 'series', '_loaded', '_loadedAt']) delete playlist[field];
    migrated = true;
  }
  if (migrated) await writePreferences(settings);
  return settings;
}

const CATALOG_KINDS = ['live', 'movies', 'series'];
const catalogDirectory = () => path.join(app.getPath('userData'), 'catalogs');
function catalogPath(source, kind) {
  if (!CATALOG_KINDS.includes(kind)) throw new Error('Tipo de catálogo inválido.');
  return path.join(catalogDirectory(), `${createHash('sha256').update(String(source)).digest('hex').slice(0, 32)}-${kind}.json`);
}

async function readCatalog(source, kind) {
  const file = catalogPath(source, kind);
  try {
    const [text, info] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)]);
    return { text, savedAt: info.mtimeMs };
  } catch {
    return null;
  }
}

async function writeCatalog(source, kind, text) {
  const file = catalogPath(source, kind);
  await fs.mkdir(catalogDirectory(), { recursive: true });
  await fs.writeFile(`${file}.tmp`, text, 'utf8');
  await fs.rename(`${file}.tmp`, file);
}

// Remove catálogos de listas que já não são usadas há um mês.
async function pruneCatalogs() {
  const limit = Date.now() - 30 * 24 * 60 * 60 * 1000;
  for (const name of await fs.readdir(catalogDirectory()).catch(() => [])) {
    const file = path.join(catalogDirectory(), name);
    if ((await fs.stat(file)).mtimeMs < limit) await fs.rm(file, { force: true });
  }
}

let preferencesQueue = Promise.resolve();
function writePreferences(value) {
  // Uma gravação de cada vez, para não disputarem o ficheiro temporário.
  const write = preferencesQueue.then(() => savePreferences(value));
  preferencesQueue = write.catch(() => {});
  return write;
}

async function savePreferences(value) {
  const file = await preferencesPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  await fs.writeFile(temp, JSON.stringify(value, null, 2), 'utf8');
  await fs.rename(temp, file);
  return true;
}

ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('settings:read', readPreferences);
ipcMain.handle('settings:write', (_event, value) => writePreferences(value));
ipcMain.handle('catalog:read', (_event, source, kind) => readCatalog(source, kind));
ipcMain.handle('catalog:write', (_event, source, kind, text) => writeCatalog(source, kind, text));
ipcMain.handle('stream:port', () => streamProxyPort);
ipcMain.handle('stream:tracks', (_event, from) => trackProbe?.read(from) || null);
ipcMain.handle('stream:audio', (_event, track, from) => (trackProbe ? dolbyDecoder.read(trackProbe, track, from) : null));
ipcMain.handle('stream:proxy-url', (_event, url, headers, tracks) => {
  const safeUrl = safeWebUrl(url).toString();
  const query = new URLSearchParams({ url: safeUrl, headers: JSON.stringify(headers || {}) });
  if (tracks) {
    trackProbe = Object.assign(new TrackProbe(), { id: randomUUID() });
    query.set('tracks', trackProbe.id);
  }
  return `http://127.0.0.1:${streamProxyPort}/stream?${query}`;
});
// Lê a resposta e vai dizendo quanto já chegou, para o ecrã de carregamento.
async function readBody(response, report) {
  // Com compressão, Content-Length não corresponde aos bytes que se leem.
  const total = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length')) || 0;
  const chunks = [];
  let received = 0;
  let last = 0;
  for await (const chunk of response.body || []) {
    chunks.push(chunk);
    received += chunk.length;
    if (Date.now() - last < 150) continue;
    last = Date.now();
    report({ received, total });
  }
  return Buffer.concat(chunks);
}

ipcMain.handle('network:request', async (event, address, options = {}) => {
  const url = safeWebUrl(address);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(options.timeout || 45000, 180000));
  try {
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers: { 'User-Agent': 'TugaIPTV/1.0 Windows', ...(options.headers || {}) },
      body: options.body,
      signal: controller.signal,
      redirect: 'follow',
    });
    let body = options.progressId
      ? await readBody(response, progress => { if (!event.sender.isDestroyed()) event.sender.send('network:download', { id: options.progressId, ...progress }); })
      : Buffer.from(await response.arrayBuffer());
    if (body[0] === 0x1f && body[1] === 0x8b) body = gunzipSync(body); // EPG em .gz
    const text = new TextDecoder().decode(body);
    return { status: response.status, ok: response.ok, text };
  } finally {
    clearTimeout(timer);
  }
});
ipcMain.handle('external:open', async (_event, address) => {
  const url = safeWebUrl(address);
  await shell.openExternal(url.toString());
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1050,
    minHeight: 680,
    backgroundColor: '#0f1122',
    title: 'Tuga IPTV',
    autoHideMenuBar: true,
    show: false, // não mostrar até estar pronto
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      enableBlinkFeatures: 'AudioVideoTracks', // permite escolher a faixa de áudio
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
    mainWindow.maximize(); // abre maximizada
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try { shell.openExternal(safeWebUrl(url).toString()); } catch { }
    return { action: 'deny' };
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

// Uma só janela: duas cópias a gravar as mesmas definições apagavam alterações uma da outra.
const onlyInstance = app.requestSingleInstanceLock();
if (!onlyInstance) app.quit();
app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(() => {
  if (!onlyInstance) return;
  const updater = createUpdater({ version: app.getVersion(), directory: path.join(app.getPath('userData'), 'updates'), feed: (!app.isPackaged && process.env.TUGA_UPDATE_FEED) || updateFeed });
  updater.clean(); // instalador da atualização anterior
  ipcMain.handle('update:check', () => updater.check().then(update => ({ update }), error => ({ error: error.message })));
  ipcMain.handle('update:install', async event => {
    try {
      await updater.download(progress => { if (!event.sender.isDestroyed()) event.sender.send('update:progress', progress); });
      await updater.install();
    } catch (error) {
      return { error: error.message };
    }
    setTimeout(() => app.quit(), 300);
    return {};
  });
  const license = createLicenseClient({
    file: path.join(app.getPath('userData'), 'license.json'),
    // Chave de teste: só é aceite em desenvolvimento, nunca no executável distribuído.
    publicKey: (!app.isPackaged && process.env.TUGA_LICENSE_PUBLIC_KEY) || undefined,
  });
  ipcMain.handle('license:check', (_event, options) => license.check(options));
  ipcMain.handle('license:activate', (_event, options) => license.activate(options));
  pruneCatalogs().catch(() => {});
  streamProxy = makeProxyServer();
  streamProxy.listen(0, '127.0.0.1', () => {
    streamProxyPort = streamProxy.address().port;
    createWindow();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (streamProxy) streamProxy.close();
});
