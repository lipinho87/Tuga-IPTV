const encoder = new TextEncoder();
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 8;
const MAX_BODY_BYTES = 256_000;
const TRIAL_LENGTH_MS = 10 * 24 * 60 * 60 * 1000;
const SUBSCRIPTION_PRICE_CENTS = 499;

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
      return await handleApi(request, env, url);
    } catch (error) {
      console.error('TugaIPTV request failed:', error);
      return jsonResponse(request, error.status || 500, {
        error: error.status ? error.message : 'Erro interno do serviço.',
      });
    }
  },
};

async function handleApi(request, env, url) {
  if (request.method === 'OPTIONS') return corsResponse(request, new Response(null, { status: 204 }));

  if (url.pathname === '/api/health' && request.method === 'GET') {
    return jsonResponse(request, 200, { ok: true, service: 'TugaIPTV' });
  }

  if (url.pathname === '/api/auth/login' && request.method === 'POST') {
    return login(request, env);
  }
  if (url.pathname === '/api/billing/webhook' && request.method === 'POST') {
    return stripeWebhook(request, env);
  }

  const mac = await authenticatedMac(request, env);
  if (!mac) {
    return jsonResponse(request, 401, {
      error: 'Sessão inválida ou expirada. Inicia sessão novamente.',
    });
  }

  if (url.pathname === '/api/auth/session' && request.method === 'DELETE') {
    const token = bearerToken(request);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?')
      .bind(await sha256Hex(token)).run();
    return jsonResponse(request, 200, { ok: true });
  }

  if (url.pathname === '/api/app/access' && request.method === 'GET') {
    return jsonResponse(request, 200, await accessForMac(env.DB, mac));
  }

  if (url.pathname === '/api/billing/checkout' && request.method === 'POST') {
    return createCheckout(request, env, mac);
  }

  if (url.pathname === '/api/billing/portal' && request.method === 'POST') {
    return createCustomerPortal(request, env, mac);
  }

  if (url.pathname === '/api/playlists' && request.method === 'GET') {
    return jsonResponse(request, 200, { playlists: await publicPlaylists(env.DB, mac) });
  }

  if (url.pathname === '/api/app/playlists' && request.method === 'GET') {
    const access = await accessForMac(env.DB, mac);
    if (!access.allowed) return jsonResponse(request, 402, {
      error: 'O período de teste terminou. Ativa a assinatura para sincronizar as listas.',
      access,
    });
    const { results = [] } = await env.DB.prepare(
      'SELECT id, name, type, secret, active, created_at FROM playlists WHERE mac = ? ORDER BY created_at DESC',
    ).bind(mac).all();
    const playlists = await Promise.all(results.map(async row => ({
      id: row.id,
      name: row.name,
      type: row.type,
      active: Boolean(row.active),
      created_at: row.created_at,
      ...await decryptObject(env.TUGA_ENCRYPTION_KEY, row.secret),
    })));
    return jsonResponse(request, 200, { playlists });
  }

  if (url.pathname === '/api/playlists' && request.method === 'POST') {
    const access = await accessForMac(env.DB, mac);
    if (!access.allowed) return jsonResponse(request, 402, {
      error: 'O período de teste terminou. Ativa a assinatura para gerir as listas.',
      access,
    });
    const data = await jsonBody(request);
    const validationError = validatePlaylist(data);
    if (validationError) return jsonResponse(request, 400, { error: validationError });

    const countRow = await env.DB.prepare('SELECT COUNT(*) AS count FROM playlists WHERE mac = ?')
      .bind(mac).first();
    const id = bytesToHex(randomBytes(16));
    const secret = await encryptObject(env.TUGA_ENCRYPTION_KEY, data);
    await env.DB.prepare(
      'INSERT INTO playlists(id, mac, name, type, secret, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(id, mac, String(data.name).trim(), data.type, secret, countRow.count === 0 ? 1 : 0,
      Date.now()).run();
    return jsonResponse(request, 201, { playlists: await publicPlaylists(env.DB, mac) });
  }

  const activate = url.pathname.match(/^\/api\/playlists\/([a-f0-9]{32})\/active$/);
  if (activate && request.method === 'PUT') {
    const access = await accessForMac(env.DB, mac);
    if (!access.allowed) return jsonResponse(request, 402, {
      error: 'O período de teste terminou. Ativa a assinatura para gerir as listas.',
      access,
    });
    const item = await env.DB.prepare('SELECT id FROM playlists WHERE id = ? AND mac = ?')
      .bind(activate[1], mac).first();
    if (!item) return jsonResponse(request, 404, { error: 'Lista não encontrada.' });
    await env.DB.batch([
      env.DB.prepare('UPDATE playlists SET active = 0 WHERE mac = ?').bind(mac),
      env.DB.prepare('UPDATE playlists SET active = 1 WHERE id = ? AND mac = ?')
        .bind(activate[1], mac),
    ]);
    return jsonResponse(request, 200, { playlists: await publicPlaylists(env.DB, mac) });
  }

  const remove = url.pathname.match(/^\/api\/playlists\/([a-f0-9]{32})$/);
  if (remove && request.method === 'DELETE') {
    const access = await accessForMac(env.DB, mac);
    if (!access.allowed) return jsonResponse(request, 402, {
      error: 'O período de teste terminou. Ativa a assinatura para gerir as listas.',
      access,
    });
    const item = await env.DB.prepare('SELECT active FROM playlists WHERE id = ? AND mac = ?')
      .bind(remove[1], mac).first();
    if (!item) return jsonResponse(request, 404, { error: 'Lista não encontrada.' });
    await env.DB.prepare('DELETE FROM playlists WHERE id = ? AND mac = ?')
      .bind(remove[1], mac).run();
    if (item.active) {
      const next = await env.DB.prepare(
        'SELECT id FROM playlists WHERE mac = ? ORDER BY created_at DESC LIMIT 1',
      ).bind(mac).first();
      if (next) {
        await env.DB.prepare('UPDATE playlists SET active = 1 WHERE id = ?').bind(next.id).run();
      }
    }
    return jsonResponse(request, 200, { playlists: await publicPlaylists(env.DB, mac) });
  }

  return jsonResponse(request, 404, { error: 'Rota não encontrada.' });
}

async function login(request, env) {
  const data = await jsonBody(request);
  const mac = normalizeMac(data.mac);
  const key = String(data.key || '').trim();
  if (!mac || !/^\d{6}$/.test(key)) {
    return jsonResponse(request, 400, {
      error: 'Confirma o MAC e a chave de seis dígitos mostrados na app.',
    });
  }

  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipHash = await sha256Hex(address);
  const now = Date.now();
  const attempt = await env.DB.prepare(`
    INSERT INTO login_attempts(ip_hash, window_started, count)
    VALUES (?, ?, 1)
    ON CONFLICT(ip_hash) DO UPDATE SET
      count = CASE WHEN login_attempts.window_started <= ? THEN 1 ELSE login_attempts.count + 1 END,
      window_started = CASE WHEN login_attempts.window_started <= ? THEN ? ELSE login_attempts.window_started END
    RETURNING count
  `).bind(ipHash, now, now - LOGIN_WINDOW_MS, now - LOGIN_WINDOW_MS, now).first();
  if (attempt.count > MAX_LOGIN_ATTEMPTS) {
    return jsonResponse(request, 429, {
      error: 'Demasiadas tentativas. Tenta novamente mais tarde.',
    });
  }

  const requestedTrialStart = Number(data.trial_started_at);
  const hasAppInstallTimestamp = Number.isFinite(requestedTrialStart)
    && requestedTrialStart > 0 && requestedTrialStart <= now + 5 * 60 * 1000;
  const previous = await env.DB.prepare('SELECT key_salt, key_hash FROM devices WHERE mac = ?')
    .bind(mac).first();
  if (!previous) {
    if (!hasAppInstallTimestamp) {
      return jsonResponse(request, 409, {
        error: 'Abre a aplicação para iniciar o período de teste antes de ativares o dispositivo no portal.',
      });
    }
    const salt = randomBytes(16);
    const keyHash = await hashDeviceKey(env.TUGA_ENCRYPTION_KEY, mac, key, salt);
    await env.DB.prepare(
      'INSERT INTO devices(mac, key_salt, key_hash, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(mac) DO NOTHING',
    ).bind(mac, salt, keyHash, now).run();
  }

  const device = await env.DB.prepare('SELECT key_salt, key_hash FROM devices WHERE mac = ?')
    .bind(mac).first();
  const suppliedHash = await hashDeviceKey(env.TUGA_ENCRYPTION_KEY, mac, key, toBytes(device.key_salt));
  if (!constantTimeEqual(toBytes(device.key_hash), suppliedHash)) {
    return jsonResponse(request, 401, { error: 'MAC ou chave incorretos.' });
  }

  const trialStartedAt = hasAppInstallTimestamp ? Math.min(requestedTrialStart, now) : now;
  await env.DB.prepare('UPDATE devices SET trial_started_at = COALESCE(trial_started_at, ?) WHERE mac = ?')
    .bind(trialStartedAt, mac).run();

  await env.DB.prepare('DELETE FROM login_attempts WHERE ip_hash = ?').bind(ipHash).run();
  const token = bytesToBase64Url(randomBytes(32));
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare('INSERT INTO sessions(token_hash, mac, expires_at) VALUES (?, ?, ?)')
    .bind(tokenHash, mac, now + SESSION_LIFETIME_MS).run();
  return jsonResponse(request, 200, {
    token,
    mac,
    playlists: await publicPlaylists(env.DB, mac),
  });
}

async function accessForMac(db, mac) {
  const now = Date.now();
  await db.prepare('UPDATE devices SET trial_started_at = ? WHERE mac = ? AND trial_started_at IS NULL')
    .bind(now, mac).run();
  const device = await db.prepare(
    'SELECT trial_started_at, stripe_customer_id, subscription_status, subscription_period_end FROM devices WHERE mac = ?',
  ).bind(mac).first();
  const trialStartedAt = Number(device.trial_started_at || now);
  const trialEndsAt = trialStartedAt + TRIAL_LENGTH_MS;
  const subscriptionStatus = String(device.subscription_status || '').toLowerCase();
  const subscribed = ['active', 'trialing'].includes(subscriptionStatus)
    || (subscriptionStatus === 'canceled' && Number(device.subscription_period_end || 0) > now);
  const trialActive = now < trialEndsAt;
  return {
    allowed: subscribed || trialActive,
    status: subscribed ? 'subscribed' : trialActive ? 'trial' : 'expired',
    trial_started_at: trialStartedAt,
    trial_ends_at: trialEndsAt,
    days_remaining: Math.max(0, Math.ceil((trialEndsAt - now) / (24 * 60 * 60 * 1000))),
    subscription_status: subscriptionStatus,
    subscription_period_end: device.subscription_period_end || 0,
    can_manage_subscription: Boolean(device.stripe_customer_id),
  };
}

async function createCheckout(request, env, mac) {
  if (!env.STRIPE_SECRET_KEY) return jsonResponse(request, 503, {
    error: 'O pagamento ainda não está configurado. Tenta novamente mais tarde.',
  });
  const current = await accessForMac(env.DB, mac);
  if (['active', 'trialing'].includes(String(current.subscription_status).toLowerCase())) {
    return createCustomerPortal(request, env, mac);
  }
  const device = await env.DB.prepare('SELECT stripe_customer_id FROM devices WHERE mac = ?')
    .bind(mac).first();
  const origin = new URL(request.url).origin;
  const form = new URLSearchParams({
    mode: 'subscription',
    success_url: `${origin}/?billing=success`,
    cancel_url: `${origin}/?billing=cancelled`,
    'line_items[0][price_data][currency]': 'eur',
    'line_items[0][price_data][unit_amount]': String(SUBSCRIPTION_PRICE_CENTS),
    'line_items[0][price_data][recurring][interval]': 'month',
    'line_items[0][price_data][product_data][name]': 'Tuga IPTV',
    'line_items[0][quantity]': '1',
    'metadata[mac]': mac,
    'subscription_data[metadata][mac]': mac,
    'payment_method_collection': 'always',
  });
  if (device.stripe_customer_id) form.set('customer', device.stripe_customer_id);
  const remainingMs = current.trial_ends_at - Date.now();
  if (remainingMs >= 48 * 60 * 60 * 1000) {
    form.set('subscription_data[trial_end]', String(Math.floor(current.trial_ends_at / 1000)));
  }
  try {
    const checkout = await stripeRequest(env.STRIPE_SECRET_KEY, '/v1/checkout/sessions', form);
    return jsonResponse(request, 200, { url: checkout.url });
  } catch (error) {
    console.error('Stripe checkout failed:', error.message);
    return jsonResponse(request, 502, { error: 'Não foi possível iniciar o pagamento. Tenta novamente.' });
  }
}

async function createCustomerPortal(request, env, mac) {
  if (!env.STRIPE_SECRET_KEY) return jsonResponse(request, 503, {
    error: 'O pagamento ainda não está configurado. Tenta novamente mais tarde.',
  });
  const device = await env.DB.prepare('SELECT stripe_customer_id FROM devices WHERE mac = ?')
    .bind(mac).first();
  if (!device?.stripe_customer_id) return jsonResponse(request, 404, {
    error: 'Ainda não existe uma assinatura para este dispositivo.',
  });
  try {
    const form = new URLSearchParams({
      customer: device.stripe_customer_id,
      return_url: new URL(request.url).origin,
    });
    const portal = await stripeRequest(env.STRIPE_SECRET_KEY, '/v1/billing_portal/sessions', form);
    return jsonResponse(request, 200, { url: portal.url });
  } catch (error) {
    console.error('Stripe customer portal failed:', error.message);
    return jsonResponse(request, 502, { error: 'Não foi possível abrir a gestão da assinatura.' });
  }
}

async function stripeRequest(secret, path, form) {
  const response = await fetch(`https://api.stripe.com${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${secret}:`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `Stripe HTTP ${response.status}`);
  return data;
}

async function stripeWebhook(request, env) {
  if (!env.STRIPE_WEBHOOK_SECRET) return jsonResponse(request, 503, { error: 'Webhook não configurado.' });
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) return jsonResponse(request, 413, { error: 'Evento demasiado grande.' });
  const signature = request.headers.get('Stripe-Signature') || '';
  if (!await verifyStripeSignature(rawBody, signature, env.STRIPE_WEBHOOK_SECRET)) {
    return jsonResponse(request, 400, { error: 'Assinatura Stripe inválida.' });
  }
  let event;
  try { event = JSON.parse(rawBody); }
  catch { return jsonResponse(request, 400, { error: 'Evento inválido.' }); }

  const object = event.data?.object || {};
  const subscription = event.type.startsWith('customer.subscription.');
  const checkout = event.type === 'checkout.session.completed';
  if (!subscription && !checkout) return jsonResponse(request, 200, { received: true });
  const mac = normalizeMac(object.metadata?.mac || object.subscription_details?.metadata?.mac);
  if (!mac) return jsonResponse(request, 200, { received: true, ignored: true });

  const customerId = typeof object.customer === 'string' ? object.customer : object.customer?.id || '';
  const subscriptionId = subscription ? object.id : (typeof object.subscription === 'string' ? object.subscription : object.subscription?.id || '');
  const status = checkout ? 'trialing' : (event.type === 'customer.subscription.deleted' ? 'canceled' : String(object.status || ''));
  const periodEnd = Number(object.current_period_end || 0) * 1000;
  await env.DB.prepare(`UPDATE devices SET
      stripe_customer_id = COALESCE(NULLIF(?, ''), stripe_customer_id),
      stripe_subscription_id = COALESCE(NULLIF(?, ''), stripe_subscription_id),
      subscription_status = ?,
      subscription_period_end = ?
    WHERE mac = ?`)
    .bind(customerId, subscriptionId, status, periodEnd, mac).run();
  return jsonResponse(request, 200, { received: true });
}

async function verifyStripeSignature(body, header, secret) {
  const values = Object.fromEntries(header.split(',').map(part => part.split('=')));
  const timestamp = Number(values.t);
  if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > 300 || !values.v1) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key,
    encoder.encode(`${timestamp}.${body}`)));
  const expected = bytesToHex(digest);
  return values.v1.split(' ').some(candidate => constantTimeEqual(encoder.encode(candidate), encoder.encode(expected)));
}

async function authenticatedMac(request, env) {
  const token = bearerToken(request);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const session = await env.DB.prepare('SELECT mac, expires_at FROM sessions WHERE token_hash = ?')
    .bind(tokenHash).first();
  if (!session) return null;
  if (session.expires_at <= Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  return session.mac;
}

async function publicPlaylists(db, mac) {
  const { results = [] } = await db.prepare(
    'SELECT id, name, type, active, created_at FROM playlists WHERE mac = ? ORDER BY created_at DESC',
  ).bind(mac).all();
  return results.map(row => ({ ...row, active: Boolean(row.active) }));
}

function validatePlaylist(data) {
  const name = String(data.name || '').trim();
  if (!name || name.length > 80) return 'O nome da lista é obrigatório (máximo 80 caracteres).';
  if (data.type === 'm3u') {
    if (!/^https?:\/\//i.test(String(data.url || ''))) {
      return 'Indica uma URL M3U HTTP ou HTTPS válida.';
    }
    return null;
  }
  if (data.type === 'xtream') {
    if (!/^https?:\/\//i.test(String(data.server || ''))) {
      return 'Indica um servidor Xtream HTTP ou HTTPS válido.';
    }
    if (!String(data.username || '').trim() || !String(data.password || '')) {
      return 'Preenche o utilizador e a palavra-passe Xtream.';
    }
    return null;
  }
  return 'Formato de lista não suportado.';
}

function normalizeMac(value) {
  const mac = String(value || '').trim().toUpperCase().replace(/-/g, ':');
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac) ? mac : null;
}

async function hashDeviceKey(secret, mac, key, salt) {
  const hmacKey = await importHmacKey(secret);
  const message = encoder.encode(`tugaiptv-device-key-v1\0${mac}\0${bytesToBase64(salt)}\0${key}`);
  return new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, message));
}

async function encryptObject(secret, value) {
  const key = await importAesKey(secret);
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 }, key, encoder.encode(JSON.stringify(value)),
  ));
  const tagStart = sealed.length - 16;
  return JSON.stringify({
    iv: bytesToBase64(iv),
    tag: bytesToBase64(sealed.slice(tagStart)),
    data: bytesToBase64(sealed.slice(0, tagStart)),
  });
}

async function decryptObject(secret, boxValue) {
  const box = JSON.parse(boxValue);
  const key = await importAesKey(secret);
  const sealed = concatBytes(bytesFromBase64(box.data), bytesFromBase64(box.tag));
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytesFromBase64(box.iv), tagLength: 128 }, key, sealed,
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

async function importAesKey(secret) {
  return crypto.subtle.importKey('raw', decodeSecret(secret), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey('raw', decodeSecret(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

function decodeSecret(secret) {
  const bytes = bytesFromBase64(secret || '');
  if (bytes.length !== 32) throw new Error('TUGA_ENCRYPTION_KEY must be 32 bytes encoded as base64.');
  return bytes;
}

async function sha256Hex(value) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

async function jsonBody(request) {
  const declaredLength = Number(request.headers.get('Content-Length') || 0);
  if (declaredLength > MAX_BODY_BYTES) throw httpError(413, 'Pedido demasiado grande.');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_BODY_BYTES) throw httpError(413, 'Pedido demasiado grande.');
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid JSON body');
    return value;
  } catch {
    throw httpError(400, 'JSON inválido.');
  }
}

function bearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

function jsonResponse(request, status, body) {
  return corsResponse(request, new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  }));
}

function corsResponse(request, response) {
  const origin = request.headers.get('Origin');
  if (!origin) return response;
  const requestOrigin = new URL(request.url).origin;
  if (origin === requestOrigin) {
    const headers = new Headers(response.headers);
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    return new Response(response.body, { status: response.status, headers });
  }
  return response;
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function randomBytes(length) {
  return crypto.getRandomValues(new Uint8Array(length));
}

function bytesToHex(bytes) {
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function bytesFromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array(value || []);
}

function concatBytes(left, right) {
  const result = new Uint8Array(left.length + right.length);
  result.set(left, 0);
  result.set(right, left.length);
  return result;
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}
