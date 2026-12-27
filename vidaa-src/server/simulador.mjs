// Simulador da TV Hisense no PC: npm run simulador
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { spawn } from 'node:child_process';
import { failure, fetchTarget, passHeaders, relay } from './relay.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, '..', 'vidaa');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain' };

async function file(pathname) {
  const simulator = /^\/simulador(\/|$)/.test(pathname);
  const folder = simulator ? join(root, 'simulador') : app;
  const name = (simulator ? pathname.slice('/simulador'.length) : pathname).replace(/\/$/, '') || '/index.html';
  const path = normalize(join(folder, name));
  if (!path.startsWith(folder + sep)) return new Response('', { status: 404 });
  try {
    return new Response(await readFile(path), { headers: { 'Content-Type': `${TYPES[extname(path)] || 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-store' } });
  } catch {
    return new Response('Não encontrado', { status: 404 });
  }
}

// O leitor da TV abre vídeos de qualquer servidor; no PC é este pedido que faz esse papel.
async function media(request, address) {
  const range = request.headers.get('range');
  try {
    const { response, url } = await fetchTarget(address, { headers: range ? { range } : {}, signal: request.signal });
    return new Response(response.body, { status: response.status, headers: passHeaders(response, url) });
  } catch {
    return failure(502, 'Não foi possível ligar ao servidor.');
  }
}

async function answer(request, host) {
  const url = new URL(request.url);
  if (url.pathname !== '/relay') return file(decodeURIComponent(url.pathname));
  // Só a própria app: outra página aberta no PC não pode usar este endereço para chegar à rede de casa.
  const origin = request.headers.get('origin');
  if ((origin && origin !== `http://${host}`) || !['same-origin', null].includes(request.headers.get('sec-fetch-site'))) return failure(403, 'Origem não autorizada.');
  if (request.method === 'GET') return media(request, url.searchParams.get('url') || '');
  if (request.method === 'POST') return relay(request, { allow: () => true });
  return failure(405, 'Método não suportado.');
}

export function start(port = 8090) {
  const server = createServer(async (incoming, outgoing) => {
    const address = server.address();
    const { host = '' } = incoming.headers;
    if (![`localhost:${address.port}`, `127.0.0.1:${address.port}`].includes(host)) { outgoing.writeHead(403).end(); return; }
    const controller = new AbortController();
    outgoing.on('close', () => controller.abort());
    try {
      const body = incoming.method === 'POST' ? Readable.toWeb(incoming) : undefined;
      const request = new Request(`http://${host}${incoming.url}`, { method: incoming.method, headers: incoming.headers, body, duplex: 'half', signal: controller.signal });
      const response = await answer(request, host);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body).on('error', () => outgoing.destroy()).pipe(outgoing);
      else outgoing.end();
    } catch {
      if (!outgoing.headersSent) outgoing.writeHead(500);
      outgoing.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server)); // só acessível neste PC
  });
}

function openBrowser(address) {
  const [command, args] = { win32: ['cmd', ['/c', 'start', '', address]], darwin: ['open', [address]] }[process.platform] || ['xdg-open', [address]];
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const address = `http://localhost:${process.env.PORT || 8090}/simulador/`;
  try {
    await start(Number(process.env.PORT) || 8090);
    console.log(`Simulador Hisense: ${address}\nDeixa esta janela aberta. Para terminar: Ctrl+C.`);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    console.log(`O simulador já está aberto: ${address}`);
  }
  openBrowser(address);
}
