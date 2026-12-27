const test = require('node:test');
const assert = require('node:assert/strict');
const { createHost } = require('../host.js');

function host(address, answer) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith('/relay')) return new Response('pelo relay');
    return answer(url);
  };
  return { calls, tv: createHost({ location: new URL(address), fetch, licence: () => 'a.b' }) };
}
const refused = () => { throw new TypeError('Failed to fetch'); };

test('usa o pedido direto quando o servidor autoriza', async () => {
  const { calls, tv } = host('http://tv.exemplo.pt/', () => new Response('direto'));
  assert.equal(await (await tv.fetch('http://lista.pt/a')).text(), 'direto');
  assert.equal(calls.length, 1);
});

test('passa para o relay cifrado e não volta a insistir com o mesmo servidor', async () => {
  const { calls, tv } = host('http://tv.exemplo.pt/', refused);
  await tv.fetch('http://lista.pt/a');
  await tv.fetch('http://lista.pt/b');
  assert.deepEqual(calls.map(call => call.url), ['http://lista.pt/a', 'https://tv.exemplo.pt/relay', 'https://tv.exemplo.pt/relay']);
  assert.equal(JSON.parse(calls[2].options.body).url, 'http://lista.pt/b');
  assert.equal(calls[1].options.headers['X-Tuga-License'], 'a.b');
});

test('um POST e um servidor HTTP numa página HTTPS vão só pelo relay', async () => {
  const { calls, tv } = host('https://tv.exemplo.pt/', refused);
  await tv.fetch('https://portal.pt/x', { method: 'POST', body: '{}' });
  await tv.fetch('http://lista.pt/a');
  assert.deepEqual(calls.map(call => call.url), ['https://tv.exemplo.pt/relay', 'https://tv.exemplo.pt/relay']);
});

test('um pedido cancelado não é repetido', async () => {
  const { calls, tv } = host('http://tv.exemplo.pt/', refused);
  await assert.rejects(tv.fetch('http://lista.pt/a', { signal: AbortSignal.abort() }));
  assert.equal(calls.length, 1);
});

test('na TV o vídeo abre no endereço original; no simulador passa pelo relay', () => {
  assert.equal(host('http://tv.exemplo.pt/', refused).tv.media('http://a/1.ts'), 'http://a/1.ts');
  assert.equal(host('http://localhost:8090/?simulador', refused).tv.media('http://a/1.ts?x=1&y'), 'http://localhost:8090/relay?url=http%3A%2F%2Fa%2F1.ts%3Fx%3D1%26y');
});
