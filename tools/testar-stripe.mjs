// Experimenta um pagamento com dinheiro fictício, sem tocar no portal publicado:
//   node tools/testar-stripe.mjs
// Corre o portal neste computador com uma base temporária e a área de testes da Stripe.
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const STRIPE = process.env.STRIPE_TEST_API || 'https://api.stripe.com';
const PORT = 8799;
const PORTAL = `http://127.0.0.1:${PORT}`;
const cloudflare = fileURLToPath(new URL('../cloudflare/', import.meta.url));
const wrangler = path.join(cloudflare, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const webhookSecret = `whsec_${randomBytes(24).toString('hex')}`;
const temporary = mkdtempSync(path.join(tmpdir(), 'tugaiptv-stripe-'));
const envFile = path.join(temporary, 'teste.env');
const state = path.join(temporary, 'base');
const MAC = Array.from(randomBytes(6), byte => byte.toString(16).padStart(2, '0')).join(':').toUpperCase();
const KEY = String(randomBytes(4).readUInt32BE() % 1_000_000).padStart(6, '0');
const deviceId = randomUUID();
let server;

function cleanUp() {
  // O Wrangler abre outros processos, que no Windows não terminam com ele.
  if (server && process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' });
  else server?.kill();
  // No Windows os ficheiros da base só ficam livres pouco depois de o servidor parar.
  try { rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
  catch { console.error(`Apaga esta pasta à mão, porque tem a chave de teste: ${temporary}`); }
}
process.on('exit', cleanUp);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));

// Lê a chave sem a mostrar no ecrã.
function askKey() {
  if (!process.stdin.isTTY) throw new Error('Abre este teste numa janela de terminal, para poderes colar a chave.');
  process.stdout.write('Cola a chave secreta de TESTE (começa por sk_test_) e carrega em Enter: ');
  return new Promise(resolve => {
    let value = '';
    process.stdin.setRawMode(true).setEncoding('utf8').resume();
    process.stdin.on('data', function read(text) {
      for (const char of text) {
        if (char === '\u0003') process.exit(1);
        if (char === '\r' || char === '\n') {
          process.stdin.off('data', read).setRawMode(false).pause();
          process.stdout.write('\n');
          resolve(value.trim());
          return;
        }
        value = char === '\u007f' || char === '\b' ? value.slice(0, -1) : value + char;
      }
    });
  });
}

const run = args => spawn(process.execPath, [wrangler, ...args], {
  cwd: cloudflare, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'],
});

async function finish(child) {
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', text => { output += text; });
  const code = await new Promise(resolve => child.on('close', resolve));
  if (code !== 0) throw new Error(`O Wrangler falhou:\n${output}`);
}

async function portal(route, body, headers = {}) {
  const response = await fetch(PORTAL + route, {
    method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${route}: ${data.error}`);
  return data;
}

async function stripeEvents(key, since) {
  const response = await fetch(`${STRIPE}/v1/events?limit=100&created[gte]=${since}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`A Stripe recusou o pedido: ${data.error?.message || response.status}`);
  return data.data.reverse();
}

async function appUnlocked() {
  const { payload } = await portal('/api/device/check', { device_id: deviceId, legacy_mac: MAC, legacy_key: KEY });
  return JSON.parse(Buffer.from(payload, 'base64url')).status === 'active';
}

async function main() {
  if (!existsSync(wrangler)) throw new Error('Falta instalar o Wrangler: corre "npm ci" na pasta cloudflare.');
  const key = process.env.STRIPE_TEST_KEY || await askKey();
  if (!/^(sk|rk)_test_\w+$/.test(key)) throw new Error('Essa chave não é de teste. Usa só uma que comece por sk_test_.');
  const since = Math.floor(Date.now() / 1000) - 5;
  await stripeEvents(key, since);

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync(envFile, [
    `STRIPE_SECRET_KEY=${key}`,
    `STRIPE_WEBHOOK_SECRET=${webhookSecret}`,
    `TUGA_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`,
    `LICENSE_SIGNING_PRIVATE_KEY=${privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')}`,
  ].join('\n'), { mode: 0o600 });

  console.log('A preparar o portal de teste…');
  await finish(run(['d1', 'migrations', 'apply', 'tugaiptv', '--local', '--persist-to', state]));
  server = run(['dev', '--local', '--ip', '127.0.0.1', '--port', String(PORT), '--persist-to', state, '--env-file', envFile]);
  let log = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', text => { log = (log + text).slice(-4000); });
  for (let attempt = 0; ; attempt += 1) {
    if (server.exitCode !== null || attempt > 60) throw new Error(`O portal de teste não arrancou:\n${log}`);
    if (await fetch(`${PORTAL}/api/health`).then(response => response.ok, () => false)) break;
    await sleep(1000);
  }

  // Um aparelho inventado, com o período de teste já terminado.
  await portal('/api/auth/login', { mac: MAC, key: KEY, trial_started_at: Date.now() - 11 * 24 * 60 * 60 * 1000 });
  if (await appUnlocked()) throw new Error('A app devia estar bloqueada antes de pagar.');
  console.log(`
Portal de teste pronto. A app está bloqueada, como depois do período de teste.

  1. Abre ${PORTAL}/#activation
  2. Entra com o MAC ${MAC} e o código ${KEY}
  3. Escolhe MB WAY e paga com o telefone fictício +351 911 111 117 (não chega nada a ninguém)

Deixa esta janela aberta. Ctrl+C termina e apaga tudo o que o teste guardou.
`);

  // A Stripe não consegue contactar este computador, por isso o teste vai buscar os avisos e entrega-os.
  const seen = new Set();
  let unlocked = false;
  for (;;) {
    for (const event of await stripeEvents(key, since)) {
      if (seen.has(event.id)) continue;
      const body = JSON.stringify(event);
      const time = Math.floor(Date.now() / 1000);
      const signature = createHmac('sha256', webhookSecret).update(`${time}.${body}`).digest('hex');
      await portal('/api/billing/webhook', body, { 'Stripe-Signature': `t=${time},v1=${signature}` });
      seen.add(event.id);
      if (/^(checkout\.session\.|charge\.refunded|charge\.dispute\.closed)/.test(event.type)) console.log(`Aviso da Stripe: ${event.type}`);
    }
    const now = await appUnlocked();
    if (now !== unlocked) console.log(now ? '✓ PAGAMENTO CONFIRMADO: a app ficou desbloqueada.' : '✗ A app voltou a ficar bloqueada.');
    unlocked = now;
    await sleep(3000);
  }
}

main().catch(error => {
  console.error(`\n${error.message}`);
  process.exit(1);
});
