const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');

const servers = [];
async function serve(handler) {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
test.after(() => servers.forEach(server => { server.closeAllConnections(); server.close(); }));
const load = () => import('../server/relay.mjs');
const ask = body => new Request('http://tv/relay', { method: 'POST', body: JSON.stringify(body) });
const problem = response => decodeURIComponent(response.headers.get('X-Tuga-Relay-Error') || '');

test('devolve o estado, o corpo e os cabeçalhos permitidos', async () => {
  const { relay } = await load();
  let seen;
  const base = await serve((request, response) => { seen = request.headers; response.writeHead(404, { 'Content-Type': 'application/json', 'Set-Cookie': 'a=1' }).end('{}'); });
  const response = await relay(ask({ url: `${base}/x`, headers: { 'User-Agent': 'Lista', Cookie: 'segredo' } }), { allow: () => true });
  assert.equal(response.status, 404);
  assert.equal(await response.text(), '{}');
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(seen['user-agent'], 'Lista');
  assert.equal(seen.cookie, undefined);
});

test('segue redirecionamentos sem levar as credenciais para outro servidor', async () => {
  const { relay } = await load();
  let first;
  let second;
  const other = await serve((request, response) => { second = request.headers.authorization; response.end('fim'); });
  const base = await serve((request, response) => { first = request.headers.authorization; response.writeHead(302, { Location: `${other}/b` }).end(); });
  const response = await relay(ask({ url: base.replace('//', '//ana:chave@') }), { allow: () => true });
  assert.equal(await response.text(), 'fim');
  assert.equal(response.headers.get('X-Tuga-Final-Url'), `${other}/b`);
  assert.equal(first, `Basic ${btoa('ana:chave')}`);
  assert.equal(second, undefined);
});

test('não transmite vídeos, mas lê o início para explicar uma falha', async () => {
  const { relay } = await load();
  const base = await serve((_request, response) => { response.writeHead(200, { 'Content-Type': 'video/mp4' }).end(Buffer.alloc(500000, 1)); });
  assert.equal((await relay(ask({ url: base }), { allow: () => true })).status, 415);
  const start = await relay(ask({ url: base, limit: 1000 }), { allow: () => true });
  assert.equal((await start.arrayBuffer()).byteLength, 1000);
});

test('recusa outros protocolos, servidores desligados e dispositivos sem licença', async () => {
  const { relay } = await load();
  assert.equal((await relay(ask({ url: 'file:///etc/passwd' }), { allow: () => true })).status, 400);
  assert.match(problem(await relay(ask({ url: 'http://127.0.0.1:1/' }), { allow: () => true })), /ligar ao servidor/);
  assert.equal((await relay(ask({ url: 'http://lista.pt/' }), { allow: () => false })).status, 403);
});

test('só aceita licenças assinadas, ativas e recentes', async () => {
  const { licensed } = await load();
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const header = license => {
    const payload = Buffer.from(JSON.stringify({ status: 'active', server_time: Date.now(), expires_at: Date.now() + 1000, ...license }));
    return `${payload.toString('base64url')}.${crypto.sign('sha256', payload, privateKey).toString('base64url')}`;
  };
  assert.equal(await licensed(header({}), key), true);
  assert.equal(await licensed(header({ status: 'inactive' }), key), false);
  assert.equal(await licensed(header({ expires_at: 1 }), key), false);
  assert.equal(await licensed(header({ server_time: Date.now() - 8 * 86400000 }), key), false);
  assert.equal(await licensed(header({}).replace(/^./, 'x'), key), false);
  assert.equal(await licensed('', key), false);
});

test('o simulador só atende páginas dele próprio', async () => {
  const { start } = await import('../server/simulador.mjs');
  const server = await start(0);
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/simulador/`)).status, 200);
  assert.equal((await fetch(`${base}/simulador/..%2f..%2fdesktop/main.cjs`)).status, 404);
  assert.equal((await fetch(`${base}/relay`, { method: 'POST', body: '{}', headers: { Origin: 'http://outro.pt' } })).status, 403);
  assert.equal((await fetch(`${base}/relay?url=${base}/`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal(await (await fetch(`${base}/relay?url=${encodeURIComponent(`${base}/index.html`)}`)).text(), await (await fetch(`${base}/`)).text());
});

test('o simulador lê as faixas de um filme à passagem', async () => {
  const { start } = await import('../server/simulador.mjs');
  const server = await start(0);
  servers.push(server);
  const element = (id, ...content) => { const data = Buffer.concat(content.map(part => Buffer.from(part))); return Buffer.concat([Buffer.from(id, 'hex'), Buffer.from([0x80 | data.length]), data]); };
  const track = element('ae', element('d7', [3]), element('83', [17]), element('86', 'S_TEXT/UTF8'), element('22b59c', 'por'));
  const film = Buffer.concat([element('1a45dfa3', element('4282', 'matroska')), Buffer.from('18538067ff', 'hex'), element('1654ae6b', track), Buffer.alloc(16)]);
  const list = await serve((_request, response) => { response.writeHead(200, { 'Content-Type': 'video/x-matroska' }).end(film); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const passed = await fetch(`${base}/relay?url=${encodeURIComponent(list)}&faixas=1`);
  assert.deepEqual(Buffer.from(await passed.arrayBuffer()), film);
  const { ready, subtitles } = await (await fetch(`${base}/simulador/faixas?desde=0`)).json();
  assert.equal(ready, true);
  assert.deepEqual(subtitles, [{ id: 3, language: 'por', label: '', supported: true }]);
});

test('as definições passam uma só vez para a janela própria', async () => {
  const { start } = await import('../server/simulador.mjs');
  const server = await start(0);
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}/simulador`;
  const window = headers => fetch(`${base}/janela`, { method: 'POST', body: '{"a":"b"}', headers });
  assert.equal((await window({ Origin: 'http://outro.pt' })).status, 403);
  assert.equal(await (await fetch(`${base}/estado`)).json(), null);
  if (process.platform === 'win32') return; // no Windows abriria mesmo a janela
  await window({});
  assert.deepEqual(await (await fetch(`${base}/estado`)).json(), { a: 'b' });
  assert.equal(await (await fetch(`${base}/estado`)).json(), null);
});
