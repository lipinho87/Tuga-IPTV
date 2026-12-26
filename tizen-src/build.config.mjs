// O que muda em relação à app LG. Cada par é [texto que tem de existir uma vez, texto novo].
const seekStart = '  const local = target - playback.catchup.offset;';

export const screenChanges = {
  'renderer.js': [
    ['<video id="live-video" playsinline></video>', '<tuga-video id="live-video"></tuga-video>'],
  ],
  'player.js': [
    ['  preview.style.filter = main.style.filter;', '  preview.brightness = main.brightness;'],
    ["  shared.preview.style.filter = '';", '  shared.preview.brightness = 1;'],
    ['playerVideo().style.filter = `brightness(${Number(event.target.value) / 100})`;', 'playerVideo().brightness = Number(event.target.value) / 100;'],
    ["event.target.tagName !== 'VIDEO' && event.target.id !== 'player-overlay'", "event.target.tagName !== 'TUGA-VIDEO' && event.target.id !== 'player-overlay'"],
    ['  updatePlayerFavorite();\n  updatePlayerTimeline();', '  showTvVolume();\n  updatePlayerFavorite();\n  updatePlayerTimeline();'],
    // O AVPlay não diz o que já recebeu: ou a gravação permite saltos, ou é pedida ao servidor desde outro minuto.
    [`${seekStart}\n  const end = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;\n`, `${seekStart}\n`],
    ['  if (skipInCatchup() || (local > end && local - end < 60)) return; // já recebido, ou quase', '  if (skipInCatchup()) return;'],
    ["Este computador não consegue abrir vídeos HEVC (H.265).", "Esta TV não consegue abrir vídeos HEVC (H.265)."],
    ["Este computador não consegue abrir vídeos AV1.", "Esta TV não consegue abrir vídeos AV1."],
    ["Este computador não conseguiu descodificar a imagem", "Esta TV não conseguiu descodificar a imagem"],
  ],
  'i18n.js': [
    ["Este computador não consegue abrir vídeos HEVC (H.265).", "Esta TV não consegue abrir vídeos HEVC (H.265)."],
    ["Este computador não consegue abrir vídeos AV1.", "Esta TV não consegue abrir vídeos AV1."],
    ["Este computador não conseguiu descodificar a imagem", "Esta TV não conseguiu descodificar a imagem"],
    ["This computer cannot open HEVC (H.265) videos.", "This TV cannot open HEVC (H.265) videos."],
    ["This computer cannot open AV1 videos.", "This TV cannot open AV1 videos."],
    ["This computer could not decode this video's picture.", "This TV could not decode this video's picture."],
  ],
  'updates.js': [['Instala o novo ficheiro .ipk', 'Instala o novo ficheiro .wgt']],
};

export const functions = {
  'player.js': {
    skipInCatchup: `function skipInCatchup() {
  const catchup = state.playback?.catchup;
  const video = playerVideo();
  if (catchup?.skipTo === undefined || video.readyState < 2) return false;
  const target = catchup.skipTo;
  delete catchup.skipTo;
  if (!video.canSeek || target < 0 || target > video.duration) return false;
  video.currentTime = target;
  return true;
}
`,
  },
};

export const bridgeChanges = [
  ['// window.tuga para a TV LG:', '// window.tuga para a TV Samsung:'],
  ["'tugaiptv.webos.v2'", "'tugaiptv.tizen.v1'"],
  ["'tugaiptv.webos.license'", "'tugaiptv.tizen.license'"],
  ['com etiquetas webos-v1.2.3', 'com etiquetas tizen-v1.2.3'],
  ['/^webos-v', '/^tizen-v'],
  ['Instala o novo ficheiro .ipk', 'Instala o novo ficheiro .wgt'],
];

export const streamChanges = [
  ['type: TugaMedia.mimeType(addresses[index]), live,', 'live, headers,'],
  ['window.close()', 'exitApp()'],
];

export const remoteChanges = [
  ['channelUp: 33, channelDown: 34, play: 415, pause: 19, playPause: 179,', 'channelUp: 427, channelDown: 428, play: 415, pause: 19, playPause: 10252,'],
  ['  let editing = null;\n', '  let editing = null;\n  let ignoreBackUntil = 0;\n'],
  // Fecha o teclado da TV e deixa o foco na caixa.
  ['    if (editing) editing.readOnly = true;\n    editing = null;\n',
    "    const input = editing;\n    editing = null;\n    if (!input) return;\n    input.readOnly = true;\n    input.blur();\n    input.focus();\n"],
  ['      if (event.repeat) return;\n', '      if (event.repeat || Date.now() < ignoreBackUntil) return;\n'],
  // O teclado da Samsung tem códigos próprios para "Concluído" e "Cancelar".
  ["    if (editing && target === editing) {\n",
    `    if (editing && target === editing) {
      if (event.keyCode === 65376 || event.keyCode === 65385) {
        ignoreBackUntil = Date.now() + 400; // a mesma tecla Voltar não pode também sair do ecrã
        stopEditing();
        if (event.keyCode === 65376 && target.id === 'activation-code') $('#activation-submit').click();
        return;
      }
`],
];

export const pageChanges = [
  ['<video id="player-video" playsinline></video>', '<tuga-video id="player-video"></tuga-video>'],
];
