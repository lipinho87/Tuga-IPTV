// Licença: mesmas regras do desktop/license.cjs, com a criptografia do browser da TV.
(root => {
  const OFFLINE_GRACE_MS = 72 * 60 * 60 * 1000;
  const CLOCK_SKEW_MS = 5 * 60 * 1000;
  const bytesFrom = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));

  // UUID v4 derivado do identificador da TV, para reinstalar a app não iniciar outro período de teste.
  async function stableDeviceId(tvId) {
    const text = new TextEncoder().encode(`tugaiptv-device-id-v1:${tvId.toLowerCase()}`);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', text)).slice(0, 16);
    hash[6] = (hash[6] & 0x0f) | 0x40;
    hash[8] = (hash[8] & 0x3f) | 0x80;
    return [...hash].map(value => value.toString(16).padStart(2, '0')).join('')
      .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  }

  // Só aceita respostas assinadas pelo servidor e destinadas a este dispositivo.
  async function readEnvelope(envelope, deviceId, publicKey) {
    if (!envelope || !envelope.payload || !envelope.signature) throw new Error('A resposta de licença não tem assinatura.');
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('spki', bytesFrom(publicKey), algorithm, false, ['verify']);
    const payload = bytesFrom(envelope.payload);
    if (!await crypto.subtle.verify(algorithm, key, bytesFrom(envelope.signature), payload)) {
      throw new Error('A assinatura da resposta de licença não é válida.');
    }
    const license = JSON.parse(new TextDecoder().decode(payload));
    if (String(license.device_id).toLowerCase() !== deviceId) throw new Error('A resposta de licença pertence a outro dispositivo.');
    if (license.status !== 'active' && license.status !== 'inactive') throw new Error('O servidor devolveu um estado de licença inválido.');
    return license;
  }

  // store: { read(), write(changes) }; tvId(): identificador da TV ou ''; post(url, body): resposta JSON.
  function createLicenseClient({ publicKey, store, tvId, post }) {
    let deviceIdPromise;
    async function loadDeviceId() {
      const saved = store.read().deviceId;
      if (saved) return saved;
      const id = await tvId().catch(() => '');
      const deviceId = id ? await stableDeviceId(id) : crypto.randomUUID();
      store.write({ deviceId });
      return deviceId;
    }
    const getDeviceId = () => (deviceIdPromise ||= loadDeviceId());

    const result = (deviceId, license, offline, error = '') => {
      const expiresAt = Number(license?.expires_at) || 0;
      const expired = expiresAt > 0 && expiresAt <= Date.now();
      return {
        deviceId, offline, error, expiresAt,
        status: !license ? '' : expired ? 'inactive' : license.status,
        trial: Boolean(license?.trial),
      };
    };

    async function request(route, base, body) {
      const url = new URL(base + route);
      if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
        throw new Error('A verificação da licença exige uma ligação HTTPS.');
      }
      const deviceId = await getDeviceId();
      const envelope = await post(url.href, { device_id: deviceId, ...body });
      const license = await readEnvelope(envelope, deviceId, publicKey);
      store.write({ envelope });
      return result(deviceId, license, false);
    }

    return {
      async check({ base, mac, key }) {
        try {
          return await request('/api/device/check', base, { legacy_mac: mac, legacy_key: key });
        } catch (error) {
          const deviceId = await getDeviceId();
          try {
            const license = await readEnvelope(store.read().envelope, deviceId, publicKey);
            // server_time vem assinado, por isso o prazo sem rede não depende de um valor editável.
            const age = Date.now() - Number(license.server_time);
            if (age <= OFFLINE_GRACE_MS && age >= -CLOCK_SKEW_MS) return result(deviceId, license, true);
          } catch { /* sem resposta guardada válida */ }
          return result(deviceId, null, false, error.message);
        }
      },
      async activate({ base, code }) {
        try {
          return await request('/api/device/activate', base, { activation_code: String(code || '').trim() });
        } catch (error) {
          return result(await getDeviceId(), null, false, error.message);
        }
      },
    };
  }

  const api = { createLicenseClient, readEnvelope, stableDeviceId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TugaLicense = api;
})(this);
