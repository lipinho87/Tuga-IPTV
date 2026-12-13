import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import {
  createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'tugaiptv.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS devices (
    mac TEXT PRIMARY KEY,
    key_salt BLOB NOT NULL,
    key_hash BLOB NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    mac TEXT NOT NULL REFERENCES devices(mac) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS playlists (
    id TEXT PRIMARY KEY,
    mac TEXT NOT NULL REFERENCES devices(mac) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('m3u', 'xtream')),
    secret TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS playlists_device ON playlists(mac);
`);

const keyPath = path.join(dataDir, 'encryption.key');
let encryptionKey;
if (process.env.TUGA_ENCRYPTION_KEY) {
  encryptionKey = Buffer.from(process.env.TUGA_ENCRYPTION_KEY, 'base64');
  if (encryptionKey.length !== 32) throw new Error('TUGA_ENCRYPTION_KEY must be 32 bytes encoded as base64.');
} else {
  try {
    encryptionKey = readFileSync(keyPath);
    if (encryptionKey.length !== 32) throw new Error('Invalid local encryption key.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    encryptionKey = randomBytes(32);
    writeFileSync(keyPath, encryptionKey, { mode: 0o600, flag: 'wx' });
  }
}

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '127.0.0.1';
const sessionLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const loginAttempts = new Map();
const loginWindowMs = 15 * 60 * 1000;
const maxLoginAttempts = 8;

function send(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...headers,
  });
  res.end(payload);
}

function jsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 256_000) {
        reject(Object.assign(new Error('Request too large'), { status: 413 }));
        req.destroy();
      }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function encrypt(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64') });
}

function decrypt(value) {
  const box = JSON.parse(value);
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(box.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(box.data, 'base64')), decipher.final(),
  ]).toString('utf8'));
}

function normalizeMac(value) {
  const mac = String(value || '').trim().toUpperCase().replace(/-/g, ':');
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac) ? mac : null;
}

function hashKey(key, salt) {
  return scryptSync(key, salt, 64);
}

function isRateLimited(ip) {
  const now = Date.now();
  let state = loginAttempts.get(ip);
  if (!state || now - state.startedAt > loginWindowMs) {
    state = { startedAt: now, count: 0 };
    loginAttempts.set(ip, state);
  }
  state.count += 1;
  return state.count > maxLoginAttempts;
}

function bearer(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

function authenticatedMac(req) {
  const token = bearer(req);
  if (!token) return null;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const row = db.prepare('SELECT mac, expires_at FROM sessions WHERE token_hash = ?').get(tokenHash);
  if (!row || row.expires_at <= Date.now()) {
    if (row) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return row.mac;
}

function publicPlaylists(mac) {
  return db.prepare('SELECT id, name, type, active, created_at FROM playlists WHERE mac = ? ORDER BY created_at DESC')
    .all(mac).map(row => ({ ...row, active: Boolean(row.active) }));
}

function validatePlaylist(data) {
  const name = String(data.name || '').trim();
  if (!name || name.length > 80) return 'O nome da lista é obrigatório (máximo 80 caracteres).';
  if (data.type === 'm3u') {
    if (!/^https?:\/\//i.test(String(data.url || ''))) return 'Indica uma URL M3U HTTP ou HTTPS válida.';
    return null;
  }
  if (data.type === 'xtream') {
    if (!/^https?:\/\//i.test(String(data.server || ''))) return 'Indica um servidor Xtream HTTP ou HTTPS válido.';
    if (!String(data.username || '').trim() || !String(data.password || '')) return 'Preenche o utilizador e a palavra-passe Xtream.';
    return null;
  }
  return 'Formato de lista não suportado.';
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const origin = req.headers.origin;
  const allowed = (process.env.ALLOWED_ORIGINS || `http://127.0.0.1:${port},http://localhost:${port}`)
    .split(',').map(value => value.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (url.pathname === '/api/health' && req.method === 'GET') {
    send(res, 200, { ok: true, service: 'TugaIPTV' });
    return;
  }

  if (url.pathname === '/' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(readFileSync(path.join(root, 'site', 'index.html')));
    return;
  }
  if (url.pathname === '/app.js' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(readFileSync(path.join(root, 'site', 'app.js')));
    return;
  }

  if (url.pathname === '/api/auth/login' && req.method === 'POST') {
    const ip = req.socket.remoteAddress || 'unknown';
    if (isRateLimited(ip)) { send(res, 429, { error: 'Demasiadas tentativas. Tenta novamente mais tarde.' }); return; }
    const data = await jsonBody(req);
    const mac = normalizeMac(data.mac);
    const key = String(data.key || '').trim();
    if (!mac || !/^\d{6}$/.test(key)) {
      send(res, 400, { error: 'Confirma o MAC e a chave de seis dígitos mostrados na app.' });
      return;
    }
    let device = db.prepare('SELECT key_salt, key_hash FROM devices WHERE mac = ?').get(mac);
    if (!device) {
      const salt = randomBytes(16);
      db.prepare('INSERT INTO devices(mac, key_salt, key_hash, created_at) VALUES (?, ?, ?, ?)')
        .run(mac, salt, hashKey(key, salt), Date.now());
    } else {
      const expected = Buffer.from(device.key_hash);
      const actual = hashKey(key, Buffer.from(device.key_salt));
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        send(res, 401, { error: 'MAC ou chave incorretos.' });
        return;
      }
    }
    loginAttempts.delete(ip);
    const token = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions(token_hash, mac, expires_at) VALUES (?, ?, ?)')
      .run(createHash('sha256').update(token).digest('hex'), mac, Date.now() + sessionLifetimeMs);
    send(res, 200, { token, mac, playlists: publicPlaylists(mac) });
    return;
  }

  const mac = authenticatedMac(req);
  if (!mac) { send(res, 401, { error: 'Sessão inválida ou expirada. Inicia sessão novamente.' }); return; }

  if (url.pathname === '/api/auth/session' && req.method === 'DELETE') {
    const token = bearer(req);
    db.prepare('DELETE FROM sessions WHERE token_hash = ?')
      .run(createHash('sha256').update(token).digest('hex'));
    send(res, 200, { ok: true });
    return;
  }

  if (url.pathname === '/api/playlists' && req.method === 'GET') {
    send(res, 200, { playlists: publicPlaylists(mac) });
    return;
  }

  if (url.pathname === '/api/app/playlists' && req.method === 'GET') {
    const rows = db.prepare('SELECT id, name, type, secret, active, created_at FROM playlists WHERE mac = ? ORDER BY created_at DESC')
      .all(mac);
    const playlists = rows.map(row => ({
      id: row.id,
      name: row.name,
      type: row.type,
      active: Boolean(row.active),
      created_at: row.created_at,
      ...decrypt(row.secret),
    }));
    send(res, 200, { playlists });
    return;
  }

  if (url.pathname === '/api/playlists' && req.method === 'POST') {
    const data = await jsonBody(req);
    const issue = validatePlaylist(data);
    if (issue) { send(res, 400, { error: issue }); return; }
    const existing = db.prepare('SELECT COUNT(*) AS count FROM playlists WHERE mac = ?').get(mac).count;
    const id = randomBytes(16).toString('hex');
    db.prepare('INSERT INTO playlists(id, mac, name, type, secret, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, mac, String(data.name).trim(), data.type, encrypt(data), existing === 0 ? 1 : 0, Date.now());
    send(res, 201, { playlists: publicPlaylists(mac) });
    return;
  }

  const activate = url.pathname.match(/^\/api\/playlists\/([a-f0-9]{32})\/active$/);
  if (activate && req.method === 'PUT') {
    const item = db.prepare('SELECT id FROM playlists WHERE id = ? AND mac = ?').get(activate[1], mac);
    if (!item) { send(res, 404, { error: 'Lista não encontrada.' }); return; }
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE playlists SET active = 0 WHERE mac = ?').run(mac);
      db.prepare('UPDATE playlists SET active = 1 WHERE id = ? AND mac = ?').run(activate[1], mac);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    send(res, 200, { playlists: publicPlaylists(mac) });
    return;
  }

  const remove = url.pathname.match(/^\/api\/playlists\/([a-f0-9]{32})$/);
  if (remove && req.method === 'DELETE') {
    const item = db.prepare('SELECT active FROM playlists WHERE id = ? AND mac = ?').get(remove[1], mac);
    if (!item) { send(res, 404, { error: 'Lista não encontrada.' }); return; }
    db.prepare('DELETE FROM playlists WHERE id = ? AND mac = ?').run(remove[1], mac);
    if (item.active) {
      const next = db.prepare('SELECT id FROM playlists WHERE mac = ? ORDER BY created_at DESC LIMIT 1').get(mac);
      if (next) db.prepare('UPDATE playlists SET active = 1 WHERE id = ?').run(next.id);
    }
    send(res, 200, { playlists: publicPlaylists(mac) });
    return;
  }

  send(res, 404, { error: 'Rota não encontrada.' });
}

const server = createServer((req, res) => {
  handle(req, res).catch(error => {
    if (!res.headersSent) send(res, error.status || 500,
      { error: error.status ? error.message : 'Erro interno do serviço.' });
    else res.destroy();
    if (!error.status) console.error(error);
  });
});

server.listen(port, host, () => {
  console.log(`TugaIPTV service at http://${host}:${port}`);
  console.log('First login for a MAC enrolls that device and binds its six-digit key.');
});

function shutdown() {
  server.close(() => { db.close(); process.exit(0); });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
