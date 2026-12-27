const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { sha256, verify } = require('../crypto.js');

test('SHA-256 dá o mesmo resultado que o Node, à volta dos limites de cada bloco', () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const bytes = crypto.randomBytes(size);
    assert.equal(Buffer.from(sha256(bytes)).toString('hex'), crypto.createHash('sha256').update(bytes).digest('hex'), `${size} bytes`);
  }
});

test('aceita só a assinatura certa', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }));
  const message = Buffer.from('{"status":"active"}');
  const signature = crypto.sign('sha256', message, privateKey);
  assert.equal(verify(spki, signature, message), true);
  assert.equal(verify(spki, signature, Buffer.from('{"status":"ACTIVE"}')), false);
  assert.equal(verify(spki, crypto.sign('sha256', message, other.privateKey), message), false);
  assert.equal(verify(spki, crypto.sign('sha1', message, privateKey), message), false);
  assert.equal(verify(spki, new Uint8Array(256), message), false);
  assert.equal(verify(spki, new Uint8Array(0), message), false);
});

test('a chave do serviço publicado é a mesma da versão Windows e consegue ser lida', () => {
  const [, key] = /PUBLIC_KEY = '([^']+)'/.exec(readFileSync(join(__dirname, '../../desktop/license.cjs'), 'utf8'));
  assert.ok(readFileSync(join(__dirname, '../wrangler.jsonc'), 'utf8').includes(`"${key}"`));
  assert.equal(verify(Buffer.from(key, 'base64url'), new Uint8Array(256), Buffer.from('x')), false);
});
