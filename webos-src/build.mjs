// Gera a pasta webos/ (a app da TV) a partir dos ecrãs da versão Windows e dos ficheiros desta pasta.
// Uso: npm run build
import { transform } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, '..', 'desktop');
const output = join(here, '..', 'webos');
const TARGET = 'chrome68'; // webOS TV 5.0 (2020)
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
    // Na TV, as atualizações são feitas pela loja da LG.
    ['<button data-open="update">Atualizar</button>', ''],
    ['    update: () => checkForUpdates(true),\n', ''],
    ['    confirmCompletedUpdate().then(() => checkForUpdates(false)).catch(() => {});\n', ''],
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
    // O leitor nativo da TV pode parar se o <video> mudar de sítio: aí volta a abrir o canal.
    ['preview.readyState < 2 || !state.previewPlayer)', 'preview.readyState < 2 || !state.previewPlayer || state.previewPlayer.direct)'],
    ["  if (!options.length) {\n    showToast(playback.embedded", "  if (!options.length) options = nativeSubtitleOptions(playerVideo());\n  if (!options.length) {\n    showToast(playback.embedded"],
    ['e este computador não o conseguiu abrir', 'e esta TV não o conseguiu abrir'],
    ['não é suportado no Windows', 'não é suportado nesta TV'],
    [': não suportado no Windows', ': não suportado nesta TV'],
    [': não suportada no Windows', ': não suportada nesta TV'],
  ],
  'library.js': [
    ["    ['↻', 'Atualizar agora', () => checkForUpdates(true)],\n", ''],
  ],
  'updates.js': [
    ['action: () => { if (item.hasUpdate) checkForUpdates(true); },', 'action: () => {},'],
  ],
};

async function desktopScript(name) {
  let source = replaceOnce(await read(desktop, name), name, desktopChanges[name] || []);
  if (name === 'player.js') {
    const start = source.indexOf('function attachStream(');
    const end = source.indexOf('\n}\n', start) + 3;
    if (start < 0 || end < 3) throw new Error('player.js: não encontrei attachStream()');
    source = source.slice(0, start) + source.slice(end); // substituído por stream.js
  }
  if (name === 'updates.js') { // ficam só as janelas e as notificações
    const start = source.indexOf('let checkingUpdates');
    const dialog = source.indexOf('function updateDialog(');
    const check = source.indexOf('const updateMessage');
    const notifications = source.indexOf('function addNotification(');
    if (start < 0 || dialog < start || check < dialog || notifications < check) throw new Error('updates.js: não encontrei a verificação de atualizações');
    source = source.slice(0, start) + source.slice(dialog, check) + source.slice(notifications);
  }
  if (name === 'i18n.js') source = replaceOnce(source, name, [['const ENGLISH_PREFIXES', `${await read(here, 'texts.js')}\nconst ENGLISH_PREFIXES`]]);
  return source;
}

async function script() {
  const [, publicKey] = /PUBLIC_KEY = '([^']+)'/.exec(await read(desktop, 'license.cjs'));
  const { version } = JSON.parse(await read(output, 'appinfo.json'));
  const bridge = replaceOnce(await read(here, 'bridge.js'), 'bridge.js', [['__VERSION__', version], ['__LICENSE_PUBLIC_KEY__', publicKey]]);
  const files = ['media.js', 'navigation.js', 'license.js', 'vault.js', 'compat.js'];
  const libraries = await Promise.all(files.map(name => read(here, name)));
  const screens = await Promise.all(['i18n.js', 'renderer.js', 'player.js', 'library.js', 'playlists.js', 'updates.js'].map(desktopScript));
  // As bibliotecas usam "this" como objeto global; os ecrãs precisam de window.tuga ao carregar.
  const source = [...libraries, bridge, ...screens, await read(here, 'stream.js'), await read(here, 'remote.js')].join('\n;\n');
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

async function styles() {
  let css = cardColours(await read(desktop, 'styles.css'));
  css = css.replace(/:focus-visible/g, ':focus')
    .replace(/width:min\(([^,()]+),([^()]+)\)/g, 'width:$2;max-width:$1')
    .replace(/([;{])inset:([^;}]+)/g, "$1top:$2;right:$2;bottom:$2;left:$2")
    // O Windows desenha a 1280x720; a TV tem 1920x1080.
    .replace(/(\d*\.?\d+)px\b/g, (_match, value) => `${Number(value) <= 1 ? value : Number(value) * 1.5}px`)
    .replace('--dp:1px', '--dp:1.5px');
  if (/\b(min|max|clamp)\([^)]*,/.test(css.replace(/minmax\(/g, ''))) throw new Error('styles.css: min()/max() por converter');
  css += `\n${await read(here, 'tv.css')}${flexGapFallback(css)}\n`;
  return (await transform(css, { loader: 'css', target: TARGET, charset: 'utf8' })).code;
}

async function page() {
  const html = await read(desktop, 'index.html');
  return replaceOnce(html, 'index.html', [
    [/<meta http-equiv="Content-Security-Policy"[^>]*>/.exec(html)[0],
      '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: http: https:; media-src \'self\' blob: http: https:; connect-src http: https:; object-src \'none\'">'],
    ['width=device-width, initial-scale=1', 'width=1920'],
    [/  <script src="node_modules[\s\S]*<script src="updates\.js"><\/script>\n/.exec(html)[0],
      '  <script src="vendor/mpegts.js"></script>\n  <script src="vendor/hls.min.js"></script>\n  <script src="app.js"></script>\n'],
  ]);
}

const [code, css, html] = await Promise.all([script(), styles(), page()]);
await Promise.all([
  writeFile(join(output, 'app.js'), code), writeFile(join(output, 'styles.css'), css), writeFile(join(output, 'index.html'), html),
]);
console.log(`webos/ gerado: app.js ${(code.length / 1024).toFixed(0)} KB, styles.css ${(css.length / 1024).toFixed(0)} KB`);
