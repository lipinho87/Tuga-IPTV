// Percurso de pagamento com uma base local e a Stripe simulada: não usa rede nem dinheiro.
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, randomUUID } from 'node:crypto';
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
let stripeCalls;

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
  stripeCalls = [];
  env = {
    DB: database(),
    TUGA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    LICENSE_SIGNING_PRIVATE_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    STRIPE_SECRET_KEY: 'chave-simulada',
    STRIPE_WEBHOOK_SECRET: 'segredo-simulado',
  };
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    stripeCalls.push({ path, form: Object.fromEntries(options.body) });
    return Response.json({ url: `https://stripe.example${path}` });
  };
});

async function post(path, body, headers = {}) {
  const response = await worker.fetch(new Request(ORIGIN + path, {
    method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body),
  }), env);
  return { status: response.status, body: await response.json() };
}

async function login(daysUsed) {
  const { body } = await post('/api/auth/login', { mac: MAC, key: KEY, trial_started_at: Date.now() - daysUsed * DAY });
  return { Authorization: `Bearer ${body.token}` };
}

async function license() {
  const { body } = await post('/api/device/check', { device_id: randomUUID(), legacy_mac: MAC, legacy_key: KEY });
  return JSON.parse(Buffer.from(body.payload, 'base64url'));
}

function webhook(type, object, secret = env.STRIPE_WEBHOOK_SECRET) {
  const body = JSON.stringify({ type, data: { object: { customer: 'cus_1', metadata: { mac: MAC }, ...object } } });
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret).update(`${time}.${body}`).digest('hex');
  return post('/api/billing/webhook', body, { 'Stripe-Signature': `t=${time},v1=${signature}` });
}

const subscription = (status, extra = {}) => webhook('customer.subscription.updated', { id: 'sub_1', status, ...extra });

test('paying after the trial unlocks the app', async () => {
  const session = await login(11);
  assert.equal((await license()).status, 'inactive');

  const checkout = await post('/api/billing/checkout', {}, session);
  assert.equal(checkout.body.url, 'https://stripe.example/v1/checkout/sessions');
  const { form } = stripeCalls[0];
  assert.equal(form['line_items[0][price_data][unit_amount]'], '499');
  assert.equal(form['line_items[0][price_data][recurring][interval]'], 'month');
  assert.equal(form['subscription_data[metadata][mac]'], MAC);
  assert.equal(form['subscription_data[trial_end]'], undefined);

  await webhook('checkout.session.completed', { subscription: 'sub_1' });
  await subscription('active');
  assert.deepEqual({ ...await license(), device_id: 0, server_time: 0 },
    { device_id: 0, status: 'active', expires_at: null, trial: false, server_time: 0 });
});

test('subscribing during the trial only charges when it ends', async () => {
  await post('/api/billing/checkout', {}, await login(2));
  const trialEnd = Number(stripeCalls[0].form['subscription_data[trial_end]']) * 1000;
  assert.ok(Math.abs(trialEnd - (Date.now() + 8 * DAY)) < 60_000);
});

for (const status of ['past_due', 'unpaid', 'paused', 'active', 'trialing']) {
  test(`a ${status} subscription opens its management instead of a second checkout`, async () => {
    const session = await login(11);
    await subscription(status);
    await post('/api/billing/checkout', {}, session);
    assert.deepEqual(stripeCalls.map(call => call.path), ['/v1/billing_portal/sessions']);
    assert.equal(stripeCalls[0].form.customer, 'cus_1');
  });
}

test('a failed payment locks the app and paying it unlocks it again', async () => {
  await login(11);
  await subscription('active');
  await subscription('past_due');
  assert.equal((await license()).status, 'inactive');
  await subscription('active');
  assert.equal((await license()).status, 'active');
});

test('an ended subscription locks the app and allows subscribing again', async () => {
  const session = await login(11);
  await subscription('active');
  await webhook('customer.subscription.deleted', { id: 'sub_1', current_period_end: Math.floor(Date.now() / 1000) - 60 });
  assert.equal((await license()).status, 'inactive');
  await post('/api/billing/checkout', {}, session);
  assert.equal(stripeCalls[0].path, '/v1/checkout/sessions');
});

test('a webhook with the wrong signature changes nothing', async () => {
  await login(11);
  assert.equal((await webhook('customer.subscription.updated', { id: 'sub_1', status: 'active' }, 'outro')).status, 400);
  assert.equal((await license()).status, 'inactive');
});
