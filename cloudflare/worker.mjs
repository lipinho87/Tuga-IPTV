const encoder = new TextEncoder();
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 8;
const MAX_BODY_BYTES = 256_000;
const TRIAL_LENGTH_MS = 10 * 24 * 60 * 60 * 1000;
const PRICE = '4.99';

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const localDevelopment = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
      if (url.protocol !== 'https:' && !localDevelopment) {
        return jsonResponse(request, 426, { error: 'Esta API só aceita ligações HTTPS.' });
      }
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
  if (url.pathname === '/api/app/latest' && request.method === 'GET') {
    return latestAppRelease(request);
  }
  if (url.pathname === '/api/app/windows' && request.method === 'GET') {
    return latestWindowsRelease(request);
  }

  if (url.pathname === '/api/auth/login' && request.method === 'POST') {
    return login(request, env);
  }
  if (url.pathname === '/api/device/check' && request.method === 'POST') {
    return deviceCheck(request, env);
  }
  if (url.pathname === '/api/device/activate' && request.method === 'POST') {
    return deviceActivate(request, env);
  }
  if (url.pathname === '/api/admin/login' && request.method === 'POST') {
    return adminLogin(request, env);
  }
  if (url.pathname.startsWith('/api/admin/')) {
    return adminApi(request, env, url);
  }
  if (url.pathname === '/api/billing/webhook' && request.method === 'POST') {
    return paypalWebhook(request, env);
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
    return jsonResponse(request, 200, {
      ...await accessForMac(env.DB, mac),
      payments: paymentsReady(env),
      // PayPal has to approve MB WAY for the account first.
      mbway: env.PAYPAL_MBWAY === 'on',
    });
  }

  if (url.pathname === '/api/billing/checkout' && request.method === 'POST') {
    return createCheckout(request, env, mac);
  }

  if (url.pathname === '/api/billing/confirm' && request.method === 'POST') {
    return confirmCheckout(request, env, mac);
  }

  if (url.pathname === '/api/playlists' && request.method === 'GET') {
    return jsonResponse(request, 200, { playlists: await publicPlaylists(env.DB, mac) });
  }

  if (url.pathname === '/api/app/playlists' && request.method === 'GET') {
    const access = await accessForMac(env.DB, mac);
    if (!access.allowed) return jsonResponse(request, 402, {
      error: 'O período de teste terminou. Ativa a aplicação no portal para sincronizar as listas.',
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
  if (remove && request.method === 'PUT') {
    const existing = await env.DB.prepare('SELECT id FROM playlists WHERE id = ? AND mac = ?')
      .bind(remove[1], mac).first();
    if (!existing) return jsonResponse(request, 404, { error: 'Lista não encontrada.' });
    const data = await jsonBody(request);
    const validationError = validatePlaylist(data);
    if (validationError) return jsonResponse(request, 400, { error: validationError });
    const secret = await encryptObject(env.TUGA_ENCRYPTION_KEY, data);
    await env.DB.prepare('UPDATE playlists SET name = ?, type = ?, secret = ? WHERE id = ? AND mac = ?')
      .bind(String(data.name).trim(), data.type, secret, remove[1], mac).run();
    return jsonResponse(request, 200, { playlists: await publicPlaylists(env.DB, mac) });
  }
  if (remove && request.method === 'DELETE') {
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

async function latestAppRelease(request) {
  const response = await fetch('https://api.github.com/repos/lipinho87/Tuga-IPTV/releases/latest', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TugaIPTV-Portal' },
    cf: { cacheTtl: 300, cacheEverything: true },
  });
  if (!response.ok) return jsonResponse(request, 502, {
    error: 'Não foi possível consultar a versão mais recente da app.',
  });
  const release = await response.json();
  const apk = Array.isArray(release.assets)
    ? release.assets.find(asset => asset.name === 'TugaIPTV.apk') : null;
  if (!apk?.browser_download_url) return jsonResponse(request, 404, {
    error: 'Ainda não existe um APK publicado para download.',
  });
  return jsonResponse(request, 200, {
    version: String(release.tag_name || '').replace(/^[vV]/, ''),
    title: release.name || 'TugaIPTV',
    notes: release.body || '',
    published_at: release.published_at || '',
    download_url: apk.browser_download_url,
  });
}

// As versões Windows têm etiquetas próprias (windows-v1.2.3) e nunca são a "latest" do GitHub.
async function latestWindowsRelease(request) {
  const response = await fetch('https://api.github.com/repos/lipinho87/Tuga-IPTV/releases?per_page=100', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TugaIPTV-Portal' },
    cf: { cacheTtl: 300, cacheEverything: true },
  });
  if (!response.ok) return jsonResponse(request, 502, {
    error: 'Não foi possível consultar a versão mais recente da app.',
  });
  const [latest] = (await response.json())
    .filter(release => !release.draft && !release.prerelease)
    .map(release => ({
      release,
      version: /^windows-v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1],
      installer: release.assets.find(asset => asset.name === 'TugaIPTV-Setup.exe'),
    }))
    .filter(item => item.version && item.installer)
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  if (!latest) return jsonResponse(request, 404, {
    error: 'Ainda não existe um instalador para Windows publicado.',
  });
  return jsonResponse(request, 200, {
    version: latest.version,
    published_at: latest.release.published_at || '',
    download_url: latest.installer.browser_download_url,
  });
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
  const previous = await env.DB.prepare('SELECT key_salt, key_hash FROM portal_devices WHERE mac = ?')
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
      'INSERT INTO portal_devices(mac, key_salt, key_hash, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(mac) DO NOTHING',
    ).bind(mac, salt, keyHash, now).run();
  }

  const device = await env.DB.prepare('SELECT key_salt, key_hash FROM portal_devices WHERE mac = ?')
    .bind(mac).first();
  const suppliedHash = await hashDeviceKey(env.TUGA_ENCRYPTION_KEY, mac, key, toBytes(device.key_salt));
  if (!constantTimeEqual(toBytes(device.key_hash), suppliedHash)) {
    return jsonResponse(request, 401, { error: 'MAC ou chave incorretos.' });
  }

  const trialStartedAt = hasAppInstallTimestamp ? Math.min(requestedTrialStart, now) : now;
  await env.DB.prepare('UPDATE portal_devices SET trial_started_at = COALESCE(trial_started_at, ?) WHERE mac = ?')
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

async function deviceCheck(request, env) {
  const data = await jsonBody(request);
  const deviceId = normalizeDeviceId(data.device_id);
  if (!deviceId) return jsonResponse(request, 400, { error: 'O ID do dispositivo não é um UUID válido.' });
  const limited = await rateLimit(env.DB, request, 'device-check', 120, 15 * 60 * 1000);
  if (!limited.allowed) return jsonResponse(request, 429, { error: 'Demasiadas verificações. Tenta novamente mais tarde.' });

  const now = Date.now();
  const portal = await verifiedPortalDevice(env, data);
  const portalTrialStart = Number(portal?.trial_started_at);
  const legacyTrialStartedAt = portalTrialStart > 0 && portalTrialStart <= now ? portalTrialStart : 0;
  let device = await env.DB.prepare('SELECT * FROM devices WHERE device_id = ?').bind(deviceId).first();
  if (!device) {
    const id = bytesToHex(randomBytes(16));
    const trialStartedAt = legacyTrialStartedAt || now;
    await env.DB.prepare(`INSERT INTO devices(id, device_id, created_at, last_seen, license_id, status, trial_started_at)
      VALUES (?, ?, ?, ?, NULL, 'active', ?)`)
      .bind(id, deviceId, now, now, trialStartedAt).run();
    device = await env.DB.prepare('SELECT * FROM devices WHERE device_id = ?').bind(deviceId).first();
  } else {
    await env.DB.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').bind(now, device.id).run();
    if (!device.license_id && legacyTrialStartedAt
        && legacyTrialStartedAt < Number(device.trial_started_at || now)) {
      await env.DB.prepare('UPDATE devices SET trial_started_at = ? WHERE id = ?')
        .bind(legacyTrialStartedAt, device.id).run();
      device.trial_started_at = legacyTrialStartedAt;
    }
  }

  // Older installs keep a random ID. Record their trial under the ID the same device will use after
  // a reinstall, so that reinstalling does not start a new trial.
  const stableId = normalizeDeviceId(data.stable_device_id);
  if (stableId && stableId !== deviceId) {
    const stable = await env.DB.prepare(`INSERT INTO devices(id, device_id, created_at, last_seen, license_id, status, trial_started_at)
      VALUES (?, ?, ?, ?, NULL, 'active', ?)
      ON CONFLICT(device_id) DO UPDATE SET trial_started_at = MIN(devices.trial_started_at, excluded.trial_started_at)
      RETURNING trial_started_at`)
      .bind(bytesToHex(randomBytes(16)), stableId, now, now, device.trial_started_at).first();
    if (Number(stable.trial_started_at) < Number(device.trial_started_at)) {
      await env.DB.prepare('UPDATE devices SET trial_started_at = ? WHERE id = ?')
        .bind(stable.trial_started_at, device.id).run();
      device.trial_started_at = stable.trial_started_at;
    }
  }

  // Checkout grants the trial days the portal still shows, so it must not show more than the device has.
  if (portal) {
    await env.DB.prepare('UPDATE portal_devices SET trial_started_at = ? WHERE mac = ? AND trial_started_at > ?')
      .bind(device.trial_started_at, portal.mac, device.trial_started_at).run();
    if (device.mac !== portal.mac) {
      await env.DB.prepare('UPDATE devices SET mac = ? WHERE id = ?').bind(portal.mac, device.id).run();
    }
  }

  let license = null;
  if (device.license_id) {
    license = await env.DB.prepare('SELECT id, status, expires_at FROM licenses WHERE id = ?')
      .bind(device.license_id).first();
  }
  const trialExpiresAt = Number(device.trial_started_at) + TRIAL_LENGTH_MS;
  const licenseActive = license && license.status === 'active'
    && (!license.expires_at || Number(license.expires_at) > now);
  const paid = !licenseActive && Boolean(portal?.paid_at);
  const trialActive = !license && !paid && device.status === 'active' && now < trialExpiresAt;
  const active = device.status === 'active' && (Boolean(licenseActive) || paid || trialActive);
  const payload = {
    device_id: deviceId,
    status: active ? 'active' : 'inactive',
    expires_at: licenseActive ? (license.expires_at || null) : paid ? null : trialExpiresAt,
    trial: Boolean(trialActive),
    server_time: now,
  };
  return signedLicenseResponse(request, env, payload);
}

async function verifiedPortalDevice(env, data) {
  const mac = normalizeMac(data.legacy_mac);
  const key = String(data.legacy_key || '').trim();
  if (!mac || !/^\d{6}$/.test(key)) return null;
  const portal = await env.DB.prepare(`SELECT mac, key_salt, key_hash, trial_started_at,
    paid_at FROM portal_devices WHERE mac = ?`).bind(mac).first();
  if (!portal) return null;
  const suppliedHash = await hashDeviceKey(env.TUGA_ENCRYPTION_KEY, mac, key, toBytes(portal.key_salt));
  return constantTimeEqual(toBytes(portal.key_hash), suppliedHash) ? portal : null;
}

async function deviceActivate(request, env) {
  const data = await jsonBody(request);
  const deviceId = normalizeDeviceId(data.device_id);
  const activationCode = normalizeActivationCode(data.activation_code);
  if (!deviceId || !activationCode) return jsonResponse(request, 400, {
    error: 'Indica um UUID válido e um código de ativação válido.',
  });
  const limited = await rateLimit(env.DB, request, 'device-activate', 8, 15 * 60 * 1000);
  if (!limited.allowed) return jsonResponse(request, 429, { error: 'Demasiadas tentativas. Tenta novamente mais tarde.' });

  const device = await env.DB.prepare('SELECT id, status FROM devices WHERE device_id = ?')
    .bind(deviceId).first();
  if (!device) return jsonResponse(request, 404, { error: 'Dispositivo não registado. Fecha e volta a abrir a app.' });
  if (device.status !== 'active') return jsonResponse(request, 403, { error: 'Este dispositivo está desativado.' });
  const codeHash = await sha256Hex(activationCode);
  const license = await env.DB.prepare('SELECT id, status, expires_at FROM licenses WHERE activation_code = ?')
    .bind(codeHash).first();
  if (!license || license.status !== 'active') {
    return jsonResponse(request, 401, { error: 'Código inválido ou revogado.' });
  }
  if (license.expires_at && Number(license.expires_at) <= Date.now()) {
    return jsonResponse(request, 410, { error: 'Esta licença expirou.' });
  }

  await env.DB.batch([
    env.DB.prepare(`UPDATE devices SET license_id = NULL,
      status = CASE WHEN device_id = ? THEN status ELSE 'blocked' END WHERE license_id = ?`)
      .bind(deviceId, license.id),
    env.DB.prepare('UPDATE devices SET license_id = ?, last_seen = ? WHERE id = ?')
      .bind(license.id, Date.now(), device.id),
  ]);
  return signedLicenseResponse(request, env, {
    device_id: deviceId,
    status: 'active',
    expires_at: license.expires_at || null,
    trial: false,
    server_time: Date.now(),
  });
}

async function signedLicenseResponse(request, env, payload) {
  if (!env.LICENSE_SIGNING_PRIVATE_KEY) {
    return jsonResponse(request, 503, { error: 'A assinatura do sistema de licenças ainda não está configurada.' });
  }
  const payloadBytes = encoder.encode(JSON.stringify(payload));
  const privateKey = await crypto.subtle.importKey('pkcs8', bytesFromBase64(env.LICENSE_SIGNING_PRIVATE_KEY),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, payloadBytes));
  return jsonResponse(request, 200, {
    payload: bytesToBase64Url(payloadBytes),
    signature: bytesToBase64Url(signature),
  });
}

async function adminLogin(request, env) {
  const limited = await rateLimit(env.DB, request, 'admin-login', 8, 15 * 60 * 1000);
  if (!limited.allowed) return jsonResponse(request, 429, { error: 'Demasiadas tentativas. Tenta novamente mais tarde.' });
  if (!env.LICENSE_ADMIN_PASSWORD || !env.LICENSE_ADMIN_SECRET) {
    return jsonResponse(request, 503, { error: 'Acesso administrativo ainda não configurado.' });
  }
  const data = await jsonBody(request);
  const supplied = encoder.encode(String(data.password || ''));
  const expected = encoder.encode(env.LICENSE_ADMIN_PASSWORD);
  if (!constantTimeEqual(supplied, expected)) {
    return jsonResponse(request, 401, { error: 'Palavra-passe administrativa incorreta.' });
  }
  await clearRateLimit(env.DB, limited.key);
  const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
  const payload = bytesToBase64Url(encoder.encode(JSON.stringify({ role: 'admin', exp: expiresAt })));
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.LICENSE_ADMIN_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
  return jsonResponse(request, 200, { token: `${payload}.${bytesToBase64Url(signature)}`, expires_at: expiresAt });
}

async function adminApi(request, env, url) {
  if (!env.LICENSE_ADMIN_SECRET) return jsonResponse(request, 503, { error: 'Acesso administrativo ainda não configurado.' });
  if (!await verifyAdminToken(request, env)) return jsonResponse(request, 401, { error: 'Sessão administrativa expirada.' });

  if (url.pathname === '/api/admin/licenses' && request.method === 'GET') {
    const { results = [] } = await env.DB.prepare(`SELECT l.id, l.status, l.expires_at, l.created_at,
      d.device_id FROM licenses l LEFT JOIN devices d ON d.license_id = l.id ORDER BY l.created_at DESC LIMIT 500`).all();
    return jsonResponse(request, 200, { licenses: results });
  }
  if (url.pathname === '/api/admin/devices' && request.method === 'GET') {
    const { results = [] } = await env.DB.prepare(`SELECT d.id, d.device_id, d.created_at, d.last_seen,
      d.status, d.license_id, d.mac, p.paid_at, l.status AS license_status, l.expires_at
      FROM devices d LEFT JOIN licenses l ON l.id = d.license_id
      LEFT JOIN portal_devices p ON p.mac = d.mac ORDER BY d.last_seen DESC LIMIT 500`).all();
    return jsonResponse(request, 200, { devices: results });
  }
  if (url.pathname === '/api/admin/licenses' && request.method === 'POST') return createLicenses(request, env);

  if (url.pathname === '/api/admin/activations' && request.method === 'GET') {
    const { results = [] } = await env.DB.prepare(`SELECT mac, paid_at FROM portal_devices
      WHERE paid_at IS NOT NULL ORDER BY paid_at DESC LIMIT 500`).all();
    return jsonResponse(request, 200, { activations: results });
  }
  if (url.pathname === '/api/admin/activations' && request.method === 'PUT') {
    const data = await jsonBody(request);
    const mac = normalizeMac(data.mac);
    if (!mac || typeof data.active !== 'boolean') return jsonResponse(request, 400, {
      error: 'Indica o MAC completo, como AA:BB:CC:DD:EE:FF.',
    });
    const result = await env.DB.prepare(
      'UPDATE portal_devices SET paid_at = CASE WHEN ? THEN COALESCE(paid_at, ?) END WHERE mac = ?',
    ).bind(data.active ? 1 : 0, Date.now(), mac).run();
    if (!result.meta.changes) return jsonResponse(request, 404, {
      error: 'Este MAC ainda não entrou no portal. Confirma o MAC ou inicia sessão no portal uma vez com esse aparelho.',
    });
    return jsonResponse(request, 200, { ok: true, mac });
  }

  const licenseStatus = url.pathname.match(/^\/api\/admin\/licenses\/([a-f0-9]{32})\/status$/);
  if (licenseStatus && request.method === 'PUT') {
    const data = await jsonBody(request);
    if (!['active', 'revoked', 'expired'].includes(data.status)) return jsonResponse(request, 400, { error: 'Estado de licença inválido.' });
    await env.DB.prepare('UPDATE licenses SET status = ? WHERE id = ?').bind(data.status, licenseStatus[1]).run();
    return jsonResponse(request, 200, { ok: true });
  }

  const deviceStatus = url.pathname.match(/^\/api\/admin\/devices\/([a-f0-9-]{36})\/status$/);
  if (deviceStatus && request.method === 'PUT') {
    const data = await jsonBody(request);
    if (!['active', 'blocked'].includes(data.status)) return jsonResponse(request, 400, { error: 'Estado do dispositivo inválido.' });
    const result = await env.DB.prepare('UPDATE devices SET status = ? WHERE device_id = ?')
      .bind(data.status, deviceStatus[1]).run();
    if (!result.meta.changes) return jsonResponse(request, 404, { error: 'Dispositivo não encontrado.' });
    return jsonResponse(request, 200, { ok: true });
  }

  const transfer = url.pathname.match(/^\/api\/admin\/licenses\/([a-f0-9]{32})\/transfer$/);
  if (transfer && request.method === 'POST') {
    const data = await jsonBody(request);
    const targetId = normalizeDeviceId(data.device_id);
    if (!targetId) return jsonResponse(request, 400, { error: 'Indica um UUID de dispositivo válido.' });
    const license = await env.DB.prepare('SELECT id, status, expires_at FROM licenses WHERE id = ?')
      .bind(transfer[1]).first();
    const target = await env.DB.prepare('SELECT id, status FROM devices WHERE device_id = ?')
      .bind(targetId).first();
    if (!license || !target) return jsonResponse(request, 404, { error: 'Licença ou dispositivo não encontrado.' });
    if (license.status !== 'active' || (license.expires_at && Number(license.expires_at) <= Date.now())) {
      return jsonResponse(request, 409, { error: 'Não é possível transferir uma licença revogada ou expirada.' });
    }
    if (target.status !== 'active') return jsonResponse(request, 409, { error: 'O dispositivo de destino está desativado.' });
    await env.DB.batch([
      env.DB.prepare(`UPDATE devices SET license_id = NULL,
        status = CASE WHEN device_id = ? THEN status ELSE 'blocked' END WHERE license_id = ?`)
        .bind(targetId, license.id),
      env.DB.prepare('UPDATE devices SET license_id = ?, last_seen = ? WHERE id = ?')
        .bind(license.id, Date.now(), target.id),
    ]);
    return jsonResponse(request, 200, { ok: true, device_id: targetId });
  }
  return jsonResponse(request, 404, { error: 'Rota administrativa não encontrada.' });
}

async function createLicenses(request, env) {
  const data = await jsonBody(request);
  const count = Math.max(1, Math.min(100, Number.parseInt(data.count || '1', 10) || 1));
  const expiresAt = data.expires_at ? Date.parse(data.expires_at) : null;
  if (expiresAt && (!Number.isFinite(expiresAt) || expiresAt <= Date.now())) {
    return jsonResponse(request, 400, { error: 'A data de validade tem de ser futura.' });
  }
  const licenses = [];
  for (let i = 0; i < count; i++) {
    const id = bytesToHex(randomBytes(16));
    const code = `TUGA-${randomCode(4)}-${randomCode(4)}-${randomCode(4)}-${randomCode(4)}`;
    await env.DB.prepare('INSERT INTO licenses(id, activation_code, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, await sha256Hex(code), 'active', expiresAt, Date.now()).run();
    licenses.push({ id, activation_code: code, expires_at: expiresAt });
  }
  return jsonResponse(request, 201, { licenses });
}

async function verifyAdminToken(request, env) {
  const token = bearerToken(request);
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return false;
  try {
    const key = await crypto.subtle.importKey('raw', encoder.encode(env.LICENSE_ADMIN_SECRET),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('HMAC', key, bytesFromBase64Url(signature), encoder.encode(payload));
    if (!valid) return false;
    const claims = JSON.parse(new TextDecoder().decode(bytesFromBase64Url(payload)));
    return claims.role === 'admin' && Number(claims.exp) > Date.now();
  } catch { return false; }
}

async function rateLimit(db, request, scope, limit, windowMs) {
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = `${scope}:${await sha256Hex(address)}`;
  const now = Date.now();
  const row = await db.prepare(`INSERT INTO device_rate_limits(key, window_started, count)
    VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET
    count = CASE WHEN device_rate_limits.window_started <= ? THEN 1 ELSE device_rate_limits.count + 1 END,
    window_started = CASE WHEN device_rate_limits.window_started <= ? THEN ? ELSE device_rate_limits.window_started END
    RETURNING count`).bind(key, now, now - windowMs, now - windowMs, now).first();
  return { allowed: Number(row.count) <= limit, key };
}

async function clearRateLimit(db, key) {
  await db.prepare('DELETE FROM device_rate_limits WHERE key = ?').bind(key).run();
}

function normalizeDeviceId(value) {
  const id = String(value || '').trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ? id : null;
}

function normalizeActivationCode(value) {
  const code = String(value || '').trim().toUpperCase().replace(/\s+/g, '');
  return /^TUGA-(?:[A-Z2-9]{4}-){3}[A-Z2-9]{4}$/.test(code) ? code : null;
}

function randomCode(length) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(length);
  return Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('');
}

async function accessForMac(db, mac) {
  const now = Date.now();
  await db.prepare('UPDATE portal_devices SET trial_started_at = ? WHERE mac = ? AND trial_started_at IS NULL')
    .bind(now, mac).run();
  const device = await db.prepare(
    'SELECT trial_started_at, paid_at FROM portal_devices WHERE mac = ?',
  ).bind(mac).first();
  const trialStartedAt = Number(device.trial_started_at || now);
  const trialEndsAt = trialStartedAt + TRIAL_LENGTH_MS;
  const paid = Boolean(device.paid_at);
  const trialActive = now < trialEndsAt;
  return {
    allowed: paid || trialActive,
    // Installed apps already know a paid device as "subscribed".
    status: paid ? 'subscribed' : trialActive ? 'trial' : 'expired',
    trial_started_at: trialStartedAt,
    trial_ends_at: trialEndsAt,
    days_remaining: Math.max(0, Math.ceil((trialEndsAt - now) / (24 * 60 * 60 * 1000))),
  };
}

// Until every key is set, the portal shows no payment buttons.
function paymentsReady(env) {
  return Boolean(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID);
}

async function createCheckout(request, env, mac) {
  if (!paymentsReady(env)) return jsonResponse(request, 503, {
    error: 'O pagamento ainda não está configurado. Tenta novamente mais tarde.',
  });
  const data = await jsonBody(request);
  // Without this consent, the law gives the customer 14 days to give up the purchase.
  if (data.consent !== true) return jsonResponse(request, 400, {
    error: 'Para pagar, aceita primeiro a ativação imediata.',
  });
  const mbway = data.method === 'mbway' && env.PAYPAL_MBWAY === 'on';
  const name = String(data.name || '').trim();
  const phone = String(data.phone || '').replace(/[\s-]/g, '').replace(/^(\+|00)351/, '');
  if (mbway && (name.length < 3 || name.length > 100)) return jsonResponse(request, 400, {
    error: 'Indica o teu nome completo.',
  });
  if (mbway && !/^9\d{8}$/.test(phone)) return jsonResponse(request, 400, {
    error: 'Indica o número de telemóvel português que usas no MB WAY.',
  });
  const current = await accessForMac(env.DB, mac);
  if (current.status === 'subscribed') return jsonResponse(request, 409, {
    error: 'Este dispositivo já está pago. Volta a abrir a aplicação.',
  });
  // Each MB WAY request makes somebody's phone ring.
  const limited = await rateLimit(env.DB, request, 'billing-checkout', 8, 15 * 60 * 1000);
  if (!limited.allowed) return jsonResponse(request, 429, { error: 'Demasiadas tentativas. Tenta novamente mais tarde.' });

  const origin = new URL(request.url).origin;
  const order = {
    intent: 'CAPTURE',
    purchase_units: [{
      reference_id: 'default',
      custom_id: mac,
      // PayPal shows this on the receipt, which is the customer's copy of what they accepted. At most 127 characters.
      description: 'Tuga IPTV, 1 dispositivo. O cliente pediu ativação imediata e aceitou perder o direito de desistir em 14 dias.',
      amount: { currency_code: 'EUR', value: PRICE },
    }],
    ...(mbway ? {
      processing_instruction: 'ORDER_COMPLETE_ON_PAYMENT_APPROVAL',
      payment_source: { mbway: {
        country_code: 'PT', name, phone: { country_code: '351', national_number: phone },
        experience_context: { brand_name: 'Tuga IPTV' },
      } },
    } : {
      payment_source: { paypal: { experience_context: {
        brand_name: 'Tuga IPTV',
        locale: 'pt-PT',
        shipping_preference: 'NO_SHIPPING',
        user_action: 'PAY_NOW',
        return_url: `${origin}/?billing=success`,
        cancel_url: `${origin}/?billing=cancelled`,
      } } },
    }),
  };
  try {
    const created = await paypalRequest(env, 'POST', '/v2/checkout/orders', order, crypto.randomUUID());
    if (mbway) return jsonResponse(request, 200, { order_id: created.id });
    const url = created.links?.find(link => link.rel === 'payer-action')?.href;
    if (!url) throw new Error('no payer-action link');
    return jsonResponse(request, 200, { order_id: created.id, url });
  } catch (error) {
    console.error('PayPal checkout failed:', error.message);
    return jsonResponse(request, 502, { error: mbway
      ? 'Não foi possível enviar o pedido MB WAY. Confirma o número ou paga com PayPal.'
      : 'Não foi possível iniciar o pagamento. Tenta novamente.' });
  }
}

// The website asks for this while the customer waits; the webhook covers customers who close the page.
async function confirmCheckout(request, env, mac) {
  const orderId = String((await jsonBody(request)).order_id || '');
  if (!/^[A-Z0-9]{8,36}$/.test(orderId)) return jsonResponse(request, 400, { error: 'Pagamento inválido.' });
  try {
    await settleOrder(env, orderId);
  } catch (error) {
    console.error('PayPal confirmation failed:', error.message);
    return jsonResponse(request, 502, { error: 'Ainda não foi possível confirmar o pagamento.' });
  }
  return jsonResponse(request, 200, await accessForMac(env.DB, mac));
}

// Charges an approved order and unlocks its device. PayPal's own answer decides, never the caller's.
async function settleOrder(env, orderId) {
  const path = `/v2/checkout/orders/${orderId}`;
  let order = await paypalRequest(env, 'GET', path);
  const mac = normalizeMac(order.purchase_units?.[0]?.custom_id);
  if (!mac) return;
  if (order.status === 'APPROVED') {
    const device = await env.DB.prepare('SELECT paid_at FROM portal_devices WHERE mac = ?').bind(mac).first();
    // An approval that is never captured costs the customer nothing, so a paid device is not charged twice.
    if (!device || device.paid_at) return;
    let failure;
    // The website and the webhook can get here together: the same ID makes PayPal charge once.
    try { await paypalRequest(env, 'POST', `${path}/capture`, {}, `capture-${orderId}`); }
    catch (error) { failure = error; }
    order = await paypalRequest(env, 'GET', path);
    if (failure && order.status !== 'COMPLETED') throw failure;
  }
  const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
  if (capture?.status !== 'COMPLETED' || capture.amount?.currency_code !== 'EUR' || capture.amount.value !== PRICE) return;
  // A payment that was already returned must not unlock the device again.
  await env.DB.prepare(`UPDATE portal_devices SET payment_id = ?, paid_at = ?
    WHERE mac = ? AND paid_at IS NULL AND payment_id IS NOT ?`)
    .bind(capture.id, Date.now(), mac, capture.id).run();
}

async function paypalRequest(env, method, path, body, requestId) {
  const base = env.PAYPAL_API || 'https://api-m.paypal.com';
  const login = await fetch(`${base}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!login.ok) throw new Error(`PayPal login HTTP ${login.status}`);
  const { access_token: token } = await login.json();
  const response = await fetch(base + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(requestId ? { 'PayPal-Request-Id': requestId } : {}),
    },
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`PayPal HTTP ${response.status} ${data.details?.[0]?.issue || data.name || ''}`);
  return data;
}

async function paypalWebhook(request, env) {
  if (!paymentsReady(env)) {
    return jsonResponse(request, 503, { error: 'Webhook não configurado.' });
  }
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) return jsonResponse(request, 413, { error: 'Evento demasiado grande.' });
  let event;
  try { event = JSON.parse(rawBody); }
  catch { return jsonResponse(request, 400, { error: 'Evento inválido.' }); }
  const signature = Object.fromEntries(['auth-algo', 'cert-url', 'transmission-id', 'transmission-sig', 'transmission-time']
    .map(name => [name.replace('-', '_'), request.headers.get(`paypal-${name}`)]));
  if (Object.values(signature).some(value => !value)) {
    return jsonResponse(request, 400, { error: 'Assinatura PayPal inválida.' });
  }
  try {
    // PayPal checks the exact text it sent, so the event goes back untouched.
    const fields = JSON.stringify({ ...signature, webhook_id: env.PAYPAL_WEBHOOK_ID });
    const check = await paypalRequest(env, 'POST', '/v1/notifications/verify-webhook-signature',
      `${fields.slice(0, -1)},"webhook_event":${rawBody}}`);
    if (check.verification_status !== 'SUCCESS') {
      return jsonResponse(request, 400, { error: 'Assinatura PayPal inválida.' });
    }
    const resource = event.resource || {};
    if (event.event_type === 'CHECKOUT.ORDER.APPROVED') await settleOrder(env, resource.id);
    if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      const orderId = resource.supplementary_data?.related_ids?.order_id;
      if (orderId) await settleOrder(env, orderId);
    }
    if (['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED'].includes(event.event_type)) {
      const paymentId = resource.links?.map(link => link.href?.match(/\/payments\/captures\/([A-Z0-9]+)$/)?.[1]).find(Boolean);
      // A partial refund keeps the device unlocked.
      const returned = paymentId && (event.event_type === 'PAYMENT.CAPTURE.REVERSED'
        || (await paypalRequest(env, 'GET', `/v2/payments/captures/${paymentId}`)).status === 'REFUNDED');
      if (returned) await env.DB.prepare('UPDATE portal_devices SET paid_at = NULL WHERE payment_id = ?')
        .bind(paymentId).run();
    }
  } catch (error) {
    // PayPal sends the event again after an error.
    console.error('PayPal webhook failed:', error.message);
    return jsonResponse(request, 502, { error: 'Não foi possível tratar o evento.' });
  }
  return jsonResponse(request, 200, { received: true });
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

function bytesFromBase64Url(value) {
  return bytesFromBase64(String(value).replace(/-/g, '+').replace(/_/g, '/'));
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
