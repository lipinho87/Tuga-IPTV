// Ativação de um dispositivo pelo administrador, com uma base local.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, test } from 'node:test';
import worker from '../worker.mjs';

const ORIGIN = 'https://portal.example';
const DAY = 24 * 60 * 60 * 1000;
const MAC = 'AA:BB:CC:DD:EE:FF';
const KEY = '123456';
const migrations = new URL('../migrations/', import.meta.url);
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

let env;

function database() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(migrations).sort()) db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  const statement = (sql, values = []) => ({
    bind: (...next) => statement(sql, next),
    first: async () => db.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
  });
  return { prepare: sql => statement(sql), batch: async items => { for (const item of items) await item.run(); } };
}

beforeEach(() => {
  env = {
    DB: database(),
    TUGA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    LICENSE_SIGNING_PRIVATE_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    LICENSE_ADMIN_PASSWORD: 'palavra-passe',
    LICENSE_ADMIN_SECRET: 'segredo',
  };
});

async function call(method, path, body, headers = {}) {
  const response = await worker.fetch(new Request(ORIGIN + path, {
    method, headers, body: body && JSON.stringify(body),
  }), env);
  return { status: response.status, body: await response.json() };
}

const post = (...args) => call('POST', ...args);

async function login(daysUsed) {
  const { body } = await post('/api/auth/login', { mac: MAC, key: KEY, trial_started_at: Date.now() - daysUsed * DAY });
  return { Authorization: `Bearer ${body.token}` };
}

async function license() {
  const { body } = await post('/api/device/check', { device_id: randomUUID(), legacy_mac: MAC, legacy_key: KEY });
  return JSON.parse(Buffer.from(body.payload, 'base64url'));
}

async function activate(active, mac = MAC) {
  const { body } = await post('/api/admin/login', { password: env.LICENSE_ADMIN_PASSWORD });
  return call('PUT', '/api/admin/activations', { mac, active }, { Authorization: `Bearer ${body.token}` });
}

test('the administrator unlocks a device for good, and can lock it again', async () => {
  const session = await login(11);
  assert.equal((await license()).status, 'inactive');
  assert.equal((await call('GET', '/api/app/playlists', undefined, session)).status, 402);

  assert.equal((await activate(true, MAC.toLowerCase())).status, 200);
  const { status, expires_at, trial } = await license();
  assert.deepEqual({ status, expires_at, trial }, { status: 'active', expires_at: null, trial: false });
  assert.equal((await call('GET', '/api/app/access', undefined, session)).body.status, 'subscribed');
  assert.equal((await call('GET', '/api/app/playlists', undefined, session)).status, 200);

  await activate(false);
  assert.equal((await license()).status, 'inactive');
});

test('an unknown or incomplete MAC is refused', async () => {
  assert.equal((await activate(true)).status, 404);
  assert.equal((await activate(true, 'AA:BB')).status, 400);
});

test('only the administrator can unlock a device', async () => {
  const session = await login(11);
  assert.equal((await call('PUT', '/api/admin/activations', { mac: MAC, active: true }, session)).status, 401);
  assert.equal((await license()).status, 'inactive');
});

test('the administrator sees the MAC of each device', async () => {
  await login(2);
  await license();
  await post('/api/device/check', { device_id: randomUUID() });
  const { body: { token } } = await post('/api/admin/login', { password: env.LICENSE_ADMIN_PASSWORD });
  const devices = async () => (await call('GET', '/api/admin/devices', undefined, { Authorization: `Bearer ${token}` })).body.devices;
  assert.deepEqual((await devices()).map(device => device.mac).sort(), [MAC, null]);
  await activate(true);
  assert.ok((await devices()).find(device => device.mac === MAC).paid_at);
});
