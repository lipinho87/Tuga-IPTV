const PUBLIC_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsPfgUyyad8D5fUEMQmAJFr93MEVgQqknjkNX7aEExZDW5zP/KfzuMmtXy7gwrHwlVGTpMUtO3Gr2EyuCGYgh40SuepeqI+wx7w+nQmV4j4F7CxbGHHRBQg05p5dhefkCiHJ3kZxCgKZikmYRPo3vi1bSQW6WROYR31mFH+FjUkvX3HCBCS0qYPfuodp3xyzm6cRNDK+ojWZ2fvTmtXQrkDP2AngMgHmn9auHm/oYrTpcpBjbVObR/sR9kPMdGrMqY28+8RPejQn8/aaOwr0Eb29xE+W9bYMbLxr+rzDaZfOvdBNkhJ2fGl/qm3NOx16qSHQ03c8ECcy7+SNPw06r5wIDAQAB';
const { createHash, createPublicKey, randomUUID, verify } = require('node:crypto');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');

const OFFLINE_GRACE_MS = 72 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function machineGuid() {
  return new Promise(resolve => {
    const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    execFile(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
      { windowsHide: true, timeout: 5000 },
      (error, stdout) => resolve(error ? '' : (/MachineGuid\s+REG_SZ\s+(\S+)/i.exec(stdout)?.[1] || '')));
  });
}

// UUID v4 derivado do MachineGuid, para reinstalar a app não iniciar outro período de teste.
function stableDeviceId(guid) {
  const hash = createHash('sha256').update(`tugaiptv-device-id-v1:${guid.toLowerCase()}`).digest().subarray(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x40;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return hash.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

// Só aceita respostas assinadas pelo servidor e destinadas a este dispositivo.
function readEnvelope(envelope, deviceId, publicKey) {
  if (!envelope?.payload || !envelope?.signature) throw new Error('A resposta de licença não tem assinatura.');
  const payload = Buffer.from(envelope.payload, 'base64url');
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  if (!verify('sha256', payload, key, Buffer.from(envelope.signature, 'base64url'))) {
    throw new Error('A assinatura da resposta de licença não é válida.');
  }
  const license = JSON.parse(payload.toString('utf8'));
  if (String(license.device_id).toLowerCase() !== deviceId) throw new Error('A resposta de licença pertence a outro dispositivo.');
  if (license.status !== 'active' && license.status !== 'inactive') throw new Error('O servidor devolveu um estado de licença inválido.');
  return license;
}

function createLicenseClient({ file, publicKey = PUBLIC_KEY }) {
  let deviceIdPromise;

  const readStore = async () => {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return {}; }
  };
  const writeStore = async changes => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ ...await readStore(), ...changes }), 'utf8');
  };

  async function loadDeviceId() {
    const guid = await machineGuid();
    if (guid) return stableDeviceId(guid);
    const saved = (await readStore()).deviceId;
    if (saved) return saved;
    const deviceId = randomUUID();
    await writeStore({ deviceId });
    return deviceId;
  }
  const getDeviceId = () => (deviceIdPromise ||= loadDeviceId());

  async function post(base, route, body) {
    const url = new URL(base + route);
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      throw new Error('A verificação da licença exige uma ligação HTTPS.');
    }
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'TugaIPTV-Windows' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new Error('Não foi possível contactar o serviço para verificar a licença. Confirma a ligação à Internet.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `O servidor recusou a verificação (HTTP ${response.status}).`);
    return data;
  }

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
    const deviceId = await getDeviceId();
    const envelope = await post(base, route, { device_id: deviceId, ...body });
    const license = readEnvelope(envelope, deviceId, publicKey);
    await writeStore({ envelope });
    return result(deviceId, license, false);
  }

  async function check({ base, mac, key }) {
    try {
      return await request('/api/device/check', base, { legacy_mac: mac, legacy_key: key });
    } catch (error) {
      const deviceId = await getDeviceId();
      try {
        const license = readEnvelope((await readStore()).envelope, deviceId, publicKey);
        // server_time vem assinado, por isso o prazo sem rede não depende de um valor editável.
        const age = Date.now() - Number(license.server_time);
        if (age <= OFFLINE_GRACE_MS && age >= -CLOCK_SKEW_MS) return result(deviceId, license, true);
      } catch { /* sem resposta guardada válida */ }
      return result(deviceId, null, false, error.message);
    }
  }

  async function activate({ base, code }) {
    try {
      return await request('/api/device/activate', base, { activation_code: String(code || '').trim() });
    } catch (error) {
      return result(await getDeviceId(), null, false, error.message);
    }
  }

  return { check, activate };
}

module.exports = { createLicenseClient };
