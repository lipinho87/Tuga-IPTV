// Checks a running Windows app through its debugging port: version, first screen and page errors.
const { writeFileSync } = require('node:fs');
const [port, expected, picture] = process.argv.slice(2);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function findPage() {
  for (let i = 0; i < 60; i++) {
    const pages = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()).catch(() => []);
    const page = pages.find(item => item.type === 'page' && item.url.endsWith('index.html'));
    if (page) return page;
    await sleep(1000);
  }
  throw new Error('a janela não abriu');
}

(async () => {
  const socket = new WebSocket((await findPage()).webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const pending = new Map();
  const errors = [];
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    pending.get(message.id)?.(message.result);
  };
  const send = (method, params = {}) => new Promise(resolve => { pending.set(++id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  await send('Runtime.enable');
  await sleep(5000); // ecrã de arranque
  const version = await evaluate('window.tuga.version()');
  const text = await evaluate('document.body.innerText');
  await evaluate('showHome()');
  await sleep(1000);
  const home = await evaluate('document.querySelector(".home-footer")?.innerText');
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(picture, Buffer.from(shot.data, 'base64'));
  console.log(JSON.stringify({ version, text: String(text).slice(0, 200), home, errors }, null, 1));
  if (version !== expected) throw new Error(`versão ${version} em vez de ${expected}`);
  if (!home?.includes('Lista de reprodução atual')) throw new Error('o ecrã principal não apareceu');
  if (errors.length) throw new Error('a página deu erros');
  process.exit(0);
})().catch(error => { console.error(`::error::${error.message || 'falha na ligação à aplicação'}`); process.exit(1); });
