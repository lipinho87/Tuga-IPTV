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

const pay = (extra = {}, type = 'checkout.session.completed') =>
  webhook(type, { payment_intent: 'pi_1', payment_status: 'paid', ...extra });

test('one payment unlocks the app for good', async () => {
  const session = await login(11);
  assert.equal((await license()).status, 'inactive');

  const checkout = await post('/api/billing/checkout', {}, session);
  assert.equal(checkout.body.url, 'https://stripe.example/v1/checkout/sessions');
  const { form } = stripeCalls[0];
  assert.equal(form.mode, 'payment');
  assert.deepEqual([form['payment_method_types[0]'], form['payment_method_types[1]']], ['paypal', 'mb_way']);
  assert.equal(form['line_items[0][price_data][unit_amount]'], '499');
  assert.equal(form['metadata[mac]'], MAC);
  assert.ok(!Object.keys(form).some(name => /recurring|subscription/.test(name)));

  await pay();
  const { status, expires_at, trial } = await license();
  assert.deepEqual({ status, expires_at, trial }, { status: 'active', expires_at: null, trial: false });
});

test('a paid device cannot be charged again', async () => {
  const session = await login(2);
  await pay();
  assert.equal((await post('/api/billing/checkout', {}, session)).status, 409);
  assert.equal(stripeCalls.length, 0);
});

test('a slow payment method only unlocks the app when the money arrives', async () => {
  await login(11);
  await pay({ payment_status: 'unpaid' });
  assert.equal((await license()).status, 'inactive');
  await pay({}, 'checkout.session.async_payment_succeeded');
  assert.equal((await license()).status, 'active');
});

test('a full refund locks the app, and a repeated event does not unlock it', async () => {
  const session = await login(11);
  await pay();
  await webhook('charge.refunded', { payment_intent: 'pi_1', refunded: false });
  assert.equal((await license()).status, 'active');
  await webhook('charge.refunded', { payment_intent: 'pi_1', refunded: true });
  assert.equal((await license()).status, 'inactive');
  await pay();
  assert.equal((await license()).status, 'inactive');
  await post('/api/billing/checkout', {}, session);
  await pay({ payment_intent: 'pi_2' });
  assert.equal((await license()).status, 'active');
});

test('refunding a duplicate payment keeps the app unlocked', async () => {
  await login(11);
  await pay();
  await pay({ payment_intent: 'pi_2' });
  await webhook('charge.refunded', { payment_intent: 'pi_2', refunded: true });
  assert.equal((await license()).status, 'active');
});

test('only a lost dispute locks the app', async () => {
  await login(11);
  await pay();
  await webhook('charge.dispute.closed', { payment_intent: 'pi_1', status: 'won' });
  assert.equal((await license()).status, 'active');
  await webhook('charge.dispute.closed', { payment_intent: 'pi_1', status: 'lost' });
  assert.equal((await license()).status, 'inactive');
});

test('a webhook with the wrong signature changes nothing', async () => {
  await login(11);
  const { status } = await webhook('checkout.session.completed', { payment_intent: 'pi_1', payment_status: 'paid' }, 'outro');
  assert.equal(status, 400);
  assert.equal((await license()).status, 'inactive');
});
