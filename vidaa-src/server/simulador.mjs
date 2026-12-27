// Simulador da TV Hisense no PC: npm run simulador
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { MpegDecoder, TransportProbe } from './transport.mjs';
import { failure, fetchTarget, passHeaders, relay } from './relay.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, '..', 'vidaa');
const { TrackProbe } = createRequire(import.meta.url)('../../desktop/tracks.cjs');
const { DolbyDecoder } = createRequire(import.meta.url)('../../desktop/dolby.cjs');
const decoder = new DolbyDecoder();
let probe = null; // faixas e legendas do vídeo aberto, como no main.cjs do Windows
const mpegDecoder = new MpegDecoder();
let transports = []; // o som dos últimos canais abertos (a pré-visualização e o ecrã inteiro podem cruzar-se)
let handedState = null; // definições que passam do separador para a janela própria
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
async function media(request, address, video, transport) {
  const range = request.headers.get('range');
  try {
    const { response, url } = await fetchTarget(address, { headers: range ? { range } : {}, signal: request.signal });
    let content = response.body;
    if (video && content && response.ok) {
      if (probe?.id !== video) probe = Object.assign(new TrackProbe(), { id: video });
      const start = /bytes (\d+)-/.exec(response.headers.get('content-range') || '')?.[1];
      const read = probe.connection(Number(start) || 0);
      content = content.pipeThrough(new TransformStream({ transform(chunk, controller) { read(Buffer.from(chunk)); controller.enqueue(chunk); } }));
    }
    if (transport && content && response.ok) {
      let own = transports.find(item => item.id === transport);
      if (!own) transports = [own = new TransportProbe(transport), ...transports].slice(0, 3);
      const read = own.connection();
      content = content.pipeThrough(new TransformStream({ transform(chunk, controller) {
        const ready = read(Buffer.from(chunk));
        if (ready.length) controller.enqueue(ready);
      } }));
    }
    return new Response(content, { status: response.status, headers: passHeaders(response, url) });
  } catch {
    return failure(502, 'Não foi possível ligar ao servidor.');
  }
}

// O que a TV faz sozinha e o browser do PC não: ler as faixas do ficheiro e descodificar Dolby e DTS.
async function playerService(request, url) {
  const from = Number(url.searchParams.get('desde')) || 0;
  switch (url.pathname) {
    case '/simulador/faixas': return Response.json(probe?.read(from) || null);
    case '/simulador/som': {
      const own = transports.find(item => item.id === url.searchParams.get('canal'));
      const source = own ? own.frames : probe;
      const block = source && await (own?.codec === 'mpeg' ? mpegDecoder : decoder).read(source, Number(url.searchParams.get('faixa')), from);
      const { left, right, ...rest } = block || {};
      const samples = left ? Buffer.concat([left, right].map(part => Buffer.from(part.buffer, part.byteOffset, part.byteLength))) : null;
      return new Response(samples, { headers: { 'X-Tuga-Som': JSON.stringify(block ? rest : null) } });
    }
    case '/simulador/canal': return Response.json(transports.find(item => item.id === url.searchParams.get('canal'))?.read() || null);
    case '/simulador/estado': {
      const saved = handedState;
      handedState = null;
      return Response.json(saved);
    }
    default: // '/simulador/janela'
      if (request.method !== 'POST') return failure(405, 'Método não suportado.');
      handedState = await request.json();
      return Response.json({ opened: openWindow(`${url.origin}/simulador/`) });
  }
}
const SERVICES = ['/simulador/faixas', '/simulador/som', '/simulador/canal', '/simulador/estado', '/simulador/janela'];

async function answer(request, host) {
  const url = new URL(request.url);
  if (url.pathname !== '/relay' && !SERVICES.includes(url.pathname)) return file(decodeURIComponent(url.pathname));
  // Só a própria app: outra página aberta no PC não pode usar este endereço para chegar à rede de casa.
  const origin = request.headers.get('origin');
  if ((origin && origin !== `http://${host}`) || !['same-origin', null].includes(request.headers.get('sec-fetch-site'))) return failure(403, 'Origem não autorizada.');
  if (url.pathname !== '/relay') return playerService(request, url);
  if (request.method === 'GET') return media(request, url.searchParams.get('url') || '', url.searchParams.get('faixas'), url.searchParams.get('canal'));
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

// Uma janela só do simulador, com a escolha da faixa de áudio ligada, como na versão Windows.
function openWindow(address) {
  const folders = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const browser = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']
    .flatMap(name => folders.map(folder => join(folder, name))).find(existsSync);
  if (process.platform !== 'win32' || !browser) return false;
  spawn(browser, [`--app=${address}`, `--user-data-dir=${join(process.env.LOCALAPPDATA, 'TugaIPTV-Hisense-perfil')}`, '--enable-blink-features=AudioVideoTracks',
    '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', '--start-maximized'], { stdio: 'ignore', detached: true })
    .on('error', () => {}).unref();
  return true;
}

function openBrowser(address) {
  if (openWindow(address)) return;
  const [command, args] = { win32: ['cmd', ['/c', 'start', '', address]], darwin: ['open', [address]] }[process.platform] || ['xdg-open', [address]];
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const address = `http://localhost:${process.env.PORT || 8090}/simulador/`;
  try {
    await start(Number(process.env.PORT) || 8090);
    if (!existsSync(join(root, '../desktop/node_modules/@mediabunny'))) console.log('Sem som Dolby e DTS: executa "npm install" na pasta desktop.');
    console.log(`Simulador Hisense: ${address}\nDeixa esta janela aberta. Para terminar: Ctrl+C.`);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    console.log(`O simulador já está aberto: ${address}`);
  }
  openBrowser(address);
}
