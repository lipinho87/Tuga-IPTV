// Percurso de pagamento com uma base local e o PayPal simulado: não usa rede nem dinheiro.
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
let calls;
let orders;
let signatureValid;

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
  calls = [];
  orders = {};
  signatureValid = true;
  env = {
    DB: database(),
    TUGA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    LICENSE_SIGNING_PRIVATE_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    PAYPAL_CLIENT_ID: 'cliente',
    PAYPAL_CLIENT_SECRET: 'segredo',
    PAYPAL_WEBHOOK_ID: 'aviso',
    PAYPAL_MBWAY: 'on',
  };
  globalThis.fetch = async (url, { method = 'GET', headers, body }) => {
    const path = new URL(url).pathname;
    if (path === '/v1/oauth2/token') return Response.json({ access_token: 'acesso' });
    calls.push({ method, path, requestId: headers['PayPal-Request-Id'], body: body && JSON.parse(body) });
    if (path === '/v1/notifications/verify-webhook-signature') {
      return Response.json({ verification_status: signatureValid ? 'SUCCESS' : 'FAILURE' });
    }
    if (path === '/v2/checkout/orders') {
      const id = `ORDER000${Object.keys(orders).length + 1}`;
      orders[id] = { id, status: 'PAYER_ACTION_REQUIRED', purchase_units: JSON.parse(body).purchase_units };
      return Response.json({ ...orders[id], links: [{ rel: 'payer-action', href: `https://paypal.example/${id}` }] });
    }
    const [, id, capture] = path.match(/^\/v2\/checkout\/orders\/(\w+)(\/capture)?$/) || [];
    if (id && !orders[id]) return Response.json({ name: 'RESOURCE_NOT_FOUND' }, { status: 404 });
    if (capture) complete(id);
    if (id) return Response.json(orders[id]);
    const paymentId = path.match(/^\/v2\/payments\/captures\/(\w+)$/)[1];
    return Response.json(Object.values(orders).map(paid).find(payment => payment?.id === paymentId));
  };
});

const paid = order => order.purchase_units[0].payments?.captures[0];

function complete(id) {
  const [unit] = orders[id].purchase_units;
  orders[id].status = 'COMPLETED';
  unit.payments = { captures: [{ id: `PAY${id}`, status: 'COMPLETED', amount: unit.amount }] };
}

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

const webhook = (type, resource) => post('/api/billing/webhook', { event_type: type, resource }, {
  'paypal-auth-algo': 'a', 'paypal-cert-url': 'b', 'paypal-transmission-id': 'c',
  'paypal-transmission-sig': 'd', 'paypal-transmission-time': 'e',
});
const captured = id => webhook('PAYMENT.CAPTURE.COMPLETED', { supplementary_data: { related_ids: { order_id: id } } });
const returned = (id, type = 'PAYMENT.CAPTURE.REFUNDED') => webhook(type, {
  links: [{ rel: 'self', href: 'https://api/v2/payments/refunds/R1' }, { rel: 'up', href: `https://api/v2/payments/captures/PAY${id}` }],
});
const checkout = (session, details = { method: 'paypal' }) => post('/api/billing/checkout', { consent: true, ...details }, session);
const confirm = (session, id) => post('/api/billing/confirm', { order_id: id }, session);
const MBWAY = { method: 'mbway', name: 'Ana Silva', phone: '+351 912 345 678' };
const captures = () => calls.filter(call => call.path.endsWith('/capture'));

async function buy(session) {
  const { body } = await checkout(session);
  orders[body.order_id].status = 'APPROVED';
  await confirm(session, body.order_id);
  return body.order_id;
}

test('a PayPal payment unlocks the app for good', async () => {
  const session = await login(11);
  assert.equal((await license()).status, 'inactive');

  const { body } = await checkout(session);
  assert.equal(body.url, `https://paypal.example/${body.order_id}`);
  const order = calls[0].body;
  assert.equal(order.intent, 'CAPTURE');
  assert.deepEqual(order.purchase_units[0].amount, { currency_code: 'EUR', value: '4.99' });
  assert.equal(order.purchase_units[0].custom_id, MAC);
  assert.equal(order.payment_source.paypal.experience_context.return_url, `${ORIGIN}/?billing=success`);

  assert.equal((await confirm(session, body.order_id)).body.status, 'expired');
  assert.equal(captures().length, 0);
  orders[body.order_id].status = 'APPROVED';
  assert.equal((await confirm(session, body.order_id)).body.status, 'subscribed');
  const { status, expires_at, trial } = await license();
  assert.deepEqual({ status, expires_at, trial }, { status: 'active', expires_at: null, trial: false });
});

test('an MB WAY payment unlocks the app when the customer approves it', async () => {
  const session = await login(11);
  const { body } = await checkout(session, MBWAY);
  assert.equal(body.url, undefined);
  const order = calls[0].body;
  assert.equal(order.processing_instruction, 'ORDER_COMPLETE_ON_PAYMENT_APPROVAL');
  assert.deepEqual(order.payment_source.mbway.phone, { country_code: '351', national_number: '912345678' });
  assert.ok(calls[0].requestId);
  assert.equal((await confirm(session, body.order_id)).body.status, 'expired');
  complete(body.order_id);
  assert.equal((await confirm(session, body.order_id)).body.status, 'subscribed');
  assert.equal(captures().length, 0);
});

test('MB WAY needs a name and a Portuguese mobile number', async () => {
  const session = await login(11);
  assert.equal((await checkout(session, { ...MBWAY, name: '' })).status, 400);
  assert.equal((await checkout(session, { ...MBWAY, phone: '212345678' })).status, 400);
  assert.equal(calls.length, 0);
});

test('the webhook unlocks the app when the customer closed the page', async () => {
  const session = await login(11);
  const { body: { order_id: id } } = await checkout(session);
  orders[id].status = 'APPROVED';
  await webhook('CHECKOUT.ORDER.APPROVED', { id });
  assert.equal(captures().length, 1);
  assert.equal((await license()).status, 'active');
});

test('a paid device cannot be charged again', async () => {
  const session = await login(2);
  const { body: { order_id: second } } = await checkout(session);
  await buy(session);
  assert.equal((await checkout(session)).status, 409);
  orders[second].status = 'APPROVED';
  await webhook('CHECKOUT.ORDER.APPROVED', { id: second });
  assert.equal(captures().length, 1);
});

test('a payment of another amount, or still pending, does not unlock the app', async () => {
  const session = await login(11);
  const { body: { order_id: id } } = await checkout(session, MBWAY);
  complete(id);
  paid(orders[id]).status = 'PENDING';
  await captured(id);
  Object.assign(paid(orders[id]), { status: 'COMPLETED', amount: { currency_code: 'EUR', value: '0.01' } });
  await captured(id);
  assert.equal((await license()).status, 'inactive');
});

test('a full refund locks the app, and a repeated event does not unlock it', async () => {
  const session = await login(11);
  const id = await buy(session);
  paid(orders[id]).status = 'PARTIALLY_REFUNDED';
  await returned(id);
  assert.equal((await license()).status, 'active');
  paid(orders[id]).status = 'REFUNDED';
  await returned(id);
  assert.equal((await license()).status, 'inactive');
  await captured(id);
  assert.equal((await license()).status, 'inactive');
  await buy(session);
  assert.equal((await license()).status, 'active');
});

test('a payment reversed by PayPal locks the app for good', async () => {
  const session = await login(11);
  const id = await buy(session);
  await returned(id, 'PAYMENT.CAPTURE.REVERSED');
  await captured(id);
  assert.equal((await license()).status, 'inactive');
});

test('a webhook with the wrong signature changes nothing', async () => {
  const session = await login(11);
  const { body: { order_id: id } } = await checkout(session, MBWAY);
  complete(id);
  signatureValid = false;
  assert.equal((await captured(id)).status, 400);
  assert.equal((await post('/api/billing/webhook', { event_type: 'PAYMENT.CAPTURE.COMPLETED' })).status, 400);
  assert.equal((await license()).status, 'inactive');
});

test('without approval from PayPal, MB WAY is neither offered nor used', async () => {
  env.PAYPAL_MBWAY = undefined;
  const session = await login(11);
  const response = await worker.fetch(new Request(`${ORIGIN}/api/app/access`, { headers: session }), env);
  assert.equal((await response.json()).mbway, false);
  await checkout(session, MBWAY);
  assert.equal(calls[0].body.payment_source.mbway, undefined);
});

test('no payment starts until the customer accepts immediate activation', async () => {
  const session = await login(11);
  assert.equal((await checkout(session, { method: 'paypal', consent: false })).status, 400);
  assert.equal(calls.length, 0);
  await checkout(session);
  const { description } = calls[0].body.purchase_units[0];
  assert.match(description, /perder o direito de desistir/);
  assert.ok(description.length <= 127);
});

test('until the PayPal keys are set, the portal offers no payment', async () => {
  env.PAYPAL_WEBHOOK_ID = undefined;
  const session = await login(11);
  const response = await worker.fetch(new Request(`${ORIGIN}/api/app/access`, { headers: session }), env);
  assert.equal((await response.json()).payments, false);
  assert.equal((await checkout(session)).status, 503);
});
