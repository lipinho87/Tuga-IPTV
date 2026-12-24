const { app, BrowserWindow, ipcMain, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { randomBytes } = require('node:crypto');

const DEFAULT_SERVICE_URL = 'https://tugaiptv-portal.tugaiptv.workers.dev';
let mainWindow;
let streamProxy;
let streamProxyPort = 0;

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
      const remote = safeWebUrl(requestUrl.searchParams.get('url') || '');
      let customHeaders = {};
      try { customHeaders = JSON.parse(requestUrl.searchParams.get('headers') || '{}'); } catch { }
      const headers = {
        'user-agent': customHeaders['User-Agent'] || 'TugaIPTV/1.0 Windows',
        accept: customHeaders.Accept || '*/*',
      };
      if (customHeaders.Referer) headers.referer = customHeaders.Referer;
      if (customHeaders.Origin) headers.origin = customHeaders.Origin;
      if (request.headers.range) headers.range = request.headers.range;
      const transport = remote.protocol === 'https:' ? https : http;
      const upstream = transport.request(remote, { method: request.method, headers }, upstreamResponse => {
        const forwarded = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control'];
        for (const header of forwarded) {
          if (header === 'content-length' && /\.m3u8?$/i.test(remote.pathname)) continue;
          if (upstreamResponse.headers[header]) response.setHeader(header, upstreamResponse.headers[header]);
        }
        response.writeHead(upstreamResponse.statusCode || 502);
        const isPlaylist = /\.m3u8?$/i.test(remote.pathname)
          || String(upstreamResponse.headers['content-type'] || '').toLowerCase().includes('mpegurl');
        if (!isPlaylist || request.method === 'HEAD') {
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
      response.on('close', () => upstream.destroy());
      upstream.end();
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
  try {
    return JSON.parse(await fs.readFile(await preferencesPath(), 'utf8'));
  } catch {
    return {};
  }
}

async function writePreferences(value) {
  const file = await preferencesPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  await fs.writeFile(temp, JSON.stringify(value, null, 2), 'utf8');
  await fs.rename(temp, file);
  return true;
}

ipcMain.handle('settings:read', readPreferences);
ipcMain.handle('settings:write', (_event, value) => writePreferences(value));
ipcMain.handle('stream:port', () => streamProxyPort);
ipcMain.handle('stream:proxy-url', (_event, url, headers) => {
  const safeUrl = safeWebUrl(url).toString();
  const query = new URLSearchParams({ url: safeUrl, headers: JSON.stringify(headers || {}) });
  return `http://127.0.0.1:${streamProxyPort}/stream?${query}`;
});
ipcMain.handle('network:request', async (_event, address, options = {}) => {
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
    const text = await response.text();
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

app.whenReady().then(() => {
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
