// Gera as apps das TVs a partir dos ecrãs da versão Windows e dos ficheiros desta pasta:
// webos/ (LG), tizen/ (Samsung, com as diferenças que estão em tizen-src/) e vidaa/ (Hisense, com as de vidaa-src/).
// Uso: npm run build
import { transform } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as samsung from '../tizen-src/build.config.mjs';
import * as hisense from '../vidaa-src/build.config.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, '..', 'desktop');
const tizenSource = join(here, '..', 'tizen-src');
const vidaaSource = join(here, '..', 'vidaa-src');
const TARGET = 'chrome68'; // webOS TV 5.0 (2020); o Tizen 5.5 (2020) tem o Chromium 69
const read = async (...path) => (await readFile(join(...path), 'utf8')).replace(/\r\n/g, '\n');

// Troca um texto que tem de existir uma única vez: se o Windows mudar, a geração falha em vez de perder a adaptação.
function replaceOnce(source, name, changes) {
  for (const [from, to] of changes) {
    if (source.split(from).length !== 2) throw new Error(`${name}: esperava encontrar uma vez: ${from}`);
    source = source.replace(from, () => to);
  }
  return source;
}

const desktopChanges = {
  'renderer.js': [
    ["if (confirm('Desejas sair da aplicação?')) window.close();", 'showExit();'],
    ['O Windows não disponibiliza o MAC físico', 'A TV não disponibiliza o MAC físico'],
    ['O código QR será apresentado<br>quando o website estiver disponível.',
      '<span>Abre no telemóvel ou no computador:</span><b translate="no">${esc(serviceBase().replace(/^https?:\\/\\//, \'\'))}</b>'],
    ['aria-label="Código QR"', 'aria-label="Endereço do portal"'],
    ['Copia o ID ou introduz um código de ativação.', 'Assina no portal com o MAC e a chave, ou introduz um código de ativação.'],
    ["channel.headers, () => {\n    status.textContent = 'Não foi possível reproduzir este canal.';",
      "channel.headers, failure => {\n    status.textContent = playbackError('Não foi possível reproduzir este canal.', failure);"],
  ],
  'player.js': [
    ["playback.headers, () => {\n    if (state.playback === playback) $('#player-error').textContent = playErrorMessage(video);",
      "playback.headers, failure => {\n    if (state.playback === playback) $('#player-error').textContent = playbackError(PLAY_ERROR, failure, Boolean(playback.isLive));"],
    ["  if (!options.length) {\n    showToast(playback.embedded", "  if (!options.length) options = nativeSubtitleOptions(playerVideo());\n  if (!options.length) {\n    showToast(playback.embedded"],
    ['e este computador não o conseguiu abrir', 'e esta TV não o conseguiu abrir'],
    ['não é suportado no Windows', 'não é suportado nesta TV'],
    [': não suportado no Windows', ': não suportado nesta TV'],
    [': não suportada no Windows', ': não suportada nesta TV'],
  ],
  'updates.js': [
    ["${notes}`,\n    [['Mais tarde'], ['Transferir e instalar', () => downloadUpdate(update)]]);",
      "${notes}\\n\\nInstala o novo ficheiro .ipk a partir do computador.`, [['OK']]);"],
  ],
};

const lgChanges = {
  'player.js': [
    // O leitor nativo da TV pode parar se o <video> mudar de sítio: aí volta a abrir o canal.
    ['preview.readyState < 2 || !state.previewPlayer)', 'preview.readyState < 2 || !state.previewPlayer || state.previewPlayer.direct)'],
  ],
};

function replaceFunction(source, file, name, replacement) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf('\n}\n', start) + 3;
  if (start < 0 || end < 3) throw new Error(`${file}: não encontrei ${name}()`);
  return source.slice(0, start) + replacement + source.slice(end);
}

// Troca tudo o que está entre dois textos do bridge.js; o segundo fica.
function replaceSection(source, from, to, replacement) {
  const [start, end] = [source.indexOf(from), source.indexOf(to)];
  if (start < 0 || end < start) throw new Error(`bridge.js: não encontrei a secção ${from.trim()}`);
  return source.slice(0, start) + replacement + source.slice(end);
}

async function desktopScript(name, tv) {
  let source = replaceOnce(await read(desktop, name), name, desktopChanges[name] || []);
  source = replaceOnce(source, name, tv.screens[name] || []);
  if (name === 'player.js') source = replaceFunction(source, name, 'attachStream', ''); // substituído por stream.js
  for (const [method, code] of Object.entries(tv.functions[name] || {})) source = replaceFunction(source, name, method, code);
  if (name === 'i18n.js') source = replaceOnce(source, name, [['const ENGLISH_PREFIXES', `${await read(here, 'texts.js')}\nconst ENGLISH_PREFIXES`]]);
  return source;
}

// Nome da pasta gerada e o que cada marca tem de próprio.
const lg = {
  name: 'webos',
  version: async () => JSON.parse(await read(here, '..', 'webos', 'appinfo.json')).version,
  screens: lgChanges, functions: {}, libraries: {}, stream: [], remote: [], page: [],
  scripts: ['vendor/mpegts.js', 'vendor/hls.min.js'],
  csp: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: http: https:; media-src 'self' blob: http: https:; connect-src http: https:; object-src 'none'",
  bridge: async () => read(here, 'bridge.js'),
  before: async () => [], after: async () => [], css: async css => css,
};
const tizen = {
  name: 'tizen',
  version: async () => /<widget[^>]*\sversion="([\d.]+)"/.exec(await read(here, '..', 'tizen', 'config.xml'))[1],
  screens: samsung.screenChanges, functions: samsung.functions,
  libraries: { 'media.js': samsung.mediaChanges }, stream: samsung.streamChanges, remote: samsung.remoteChanges, page: samsung.pageChanges,
  scripts: ['$WEBAPIS/webapis/webapis.js'], // fornecido pela própria TV
  csp: "default-src 'self'; script-src 'self' file:; style-src 'self' 'unsafe-inline'; img-src 'self' data: http: https:; connect-src http: https:; object-src 'self'",
  async bridge() {
    const source = replaceOnce(await read(here, 'bridge.js'), 'bridge.js', samsung.bridgeChanges);
    return replaceSection(source, '  // ----- Serviços da TV -----', '  const license = ', await read(tizenSource, 'services.js'));
  },
  before: async () => [await read(tizenSource, 'avplay.js')],
  // platform.js e video.js usam funções dos ecrãs, mas o player.js já precisa do <tuga-video> ao carregar.
  after: async () => Promise.all(['platform.js', 'video.js'].map(name => read(tizenSource, name))),
  async css(css) {
    return `${css.replace(/([\s(])video(?=[{):])/g, '$1tuga-video').replace(/;filter:brightness\(1\)/, '')}\n${await read(tizenSource, 'tizen.css')}`;
  },
};
const vidaa = {
  name: 'vidaa',
  version: async () => JSON.parse(await read(vidaaSource, 'package.json')).version,
  screens: hisense.screenChanges, functions: hisense.functions, libraries: hisense.libraryChanges,
  stream: hisense.streamChanges, remote: hisense.remoteChanges, page: [],
  scripts: lg.scripts, csp: lg.csp,
  async bridge() {
    let source = replaceOnce(await read(here, 'bridge.js'), 'bridge.js', hisense.bridgeChanges);
    source = replaceSection(source, '  // ----- Serviços da TV -----', '  const license = ', await read(vidaaSource, 'services.js'));
    // A TV abre sempre a versão que está publicada no site.
    return replaceSection(source, '  // ----- Atualizações', '  window.tuga = {', '  const checkUpdate = async () => ({ update: null });\n\n');
  },
  before: async () => Promise.all(['host.js', 'crypto.js'].map(name => read(vidaaSource, name))),
  after: async () => [await read(desktop, 'dolby.js'), await read(vidaaSource, 'platform.js')],
  // Medidas fixas de um ecrã 1920x1080, que o platform.js ajusta como um todo.
  css: async css => css.replace(/(\d*\.?\d+)(vh|vw)\b/g, (_match, value, unit) => `${Number((value * (unit === 'vh' ? 10.8 : 19.2)).toFixed(2))}px`),
};

async function script(tv) {
  const [, publicKey] = /PUBLIC_KEY = '([^']+)'/.exec(await read(desktop, 'license.cjs'));
  const bridge = replaceOnce(await tv.bridge(), 'bridge.js', [['__VERSION__', await tv.version()], ['__LICENSE_PUBLIC_KEY__', publicKey]]);
  const files = ['media.js', 'navigation.js', 'license.js', 'compat.js'];
  const libraries = await Promise.all(files.map(async name => replaceOnce(await read(here, name), name, tv.libraries[name] || [])));
  const screens = await Promise.all(['i18n.js', 'renderer.js', 'player.js', 'library.js', 'playlists.js', 'updates.js'].map(name => desktopScript(name, tv)));
  // As bibliotecas usam "this" como objeto global; os ecrãs precisam de window.tuga ao carregar.
  const stream = replaceOnce(await read(here, 'stream.js'), 'stream.js', tv.stream);
  const remote = replaceOnce(await read(here, 'remote.js'), 'remote.js', tv.remote);
  const source = [...libraries, ...await tv.before(), bridge, ...screens, stream, ...await tv.after(), remote].join('\n;\n');
  const { code } = await transform(source, { target: TARGET, charset: 'utf8', legalComments: 'none' });
  return code;
}

const mix = (first, share, second) => {
  const parse = color => { const hex = color.slice(1); return [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16)); };
  const [a, b] = [parse(first), parse(second)];
  return `#${a.map((value, index) => Math.round(value * share + b[index] * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
};

// O color-mix() só existe a partir do Chromium 111: as cores dos três cartões são calculadas aqui.
function cardColours(css) {
  const TONES = { '.home-card': '#ff4b55', '.home-card.movies': '#8b6cff', '.home-card.series': '#28d7a0' };
  const names = new Map();
  css = css.replace(/color-mix\(in srgb,var\(--tone\) (\d+)%,(#[0-9a-f]{6}|transparent)\)/g, (_match, share, other) => {
    const name = `--tone-${share}${other === 'transparent' ? 'a' : ''}`;
    names.set(name, tone => (other === 'transparent' ? tone + Math.round(share * 2.55).toString(16).padStart(2, '0') : mix(tone, share / 100, other)));
    return `var(${name})`;
  });
  if (/color-mix/.test(css)) throw new Error('styles.css: color-mix() por converter');
  return css + Object.entries(TONES).map(([selector, tone]) =>
    `\n${selector}{${[...names].map(([name, value]) => `${name}:${value(tone)}`).join(';')}}`).join('');
}

// Margens equivalentes ao "gap" para os contentores flexíveis, só usadas nas TVs que não o têm.
function flexGapFallback(css) {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  return rules.map(([, selector, body]) => {
    const gap = /(?:^|;)gap:([^;]+)/.exec(body)?.[1];
    if (!gap || !/display:(inline-)?flex/.test(body)) return '';
    const side = /flex-direction:column/.test(body) ? 'margin-top' : 'margin-left';
    return selector.replace(/\/\*[\s\S]*?\*\//g, '').split(',').map(item => `.no-flex-gap ${item.trim()}>*+*`).join(',') + `{${side}:${gap}}`;
  }).filter(Boolean).join('\n');
}

async function styles(tv) {
  let css = cardColours(await read(desktop, 'styles.css'));
  css = css.replace(/:focus-visible/g, ':focus')
    .replace(/width:min\(([^,()]+),([^()]+)\)/g, 'width:$2;max-width:$1')
    .replace(/([;{])inset:([^;}]+)/g, "$1top:$2;right:$2;bottom:$2;left:$2")
    // O Windows desenha a 1280x720; a TV tem 1920x1080.
    .replace(/(\d*\.?\d+)px\b/g, (_match, value) => `${Number(value) <= 1 ? value : Number(value) * 1.5}px`)
    .replace('--dp:1px', '--dp:1.5px');
  if (/\b(min|max|clamp)\([^)]*,/.test(css.replace(/minmax\(/g, ''))) throw new Error('styles.css: min()/max() por converter');
  css = await tv.css(`${css}\n${await read(here, 'tv.css')}${flexGapFallback(css)}\n`);
  return (await transform(css, { loader: 'css', target: TARGET, charset: 'utf8' })).code;
}

async function page(tv) {
  const html = await read(desktop, 'index.html');
  return replaceOnce(html, 'index.html', [
    [/<meta http-equiv="Content-Security-Policy"[^>]*>/.exec(html)[0], `<meta http-equiv="Content-Security-Policy" content="${tv.csp}">`],
    ['width=device-width, initial-scale=1', 'width=1920'],
    [/  <script src="node_modules[\s\S]*<script src="updates\.js"><\/script>\n/.exec(html)[0],
      [...tv.scripts, 'app.js'].map(file => `  <script src="${file}"></script>\n`).join('')],
    ...tv.page,
  ]);
}

for (const tv of [lg, tizen, vidaa]) {
  const output = join(here, '..', tv.name);
  const [code, css, html] = await Promise.all([script(tv), styles(tv), page(tv)]);
  await Promise.all([
    writeFile(join(output, 'app.js'), code), writeFile(join(output, 'styles.css'), css), writeFile(join(output, 'index.html'), html),
  ]);
  console.log(`${tv.name}/ gerado: app.js ${(code.length / 1024).toFixed(0)} KB, styles.css ${(css.length / 1024).toFixed(0)} KB`);
}
