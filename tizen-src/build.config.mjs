// O que muda em relação à app LG. Cada par é [texto que tem de existir uma vez, texto novo].
const seekStart = '  const local = target - playback.catchup.offset;';

export const screenChanges = {
  'renderer.js': [
    ['<video id="live-video" playsinline></video>', '<tuga-video id="live-video"></tuga-video>'],
    // Preparar e gravar um catálogo de dezenas de milhares de títulos bloqueia a TV: o ecrã atualiza-se entre as partes.
    ['  window.tuga.writeCatalog(source, kind, JSON.stringify(items)).catch(() => {});',
      '  setTimeout(() => window.tuga.writeCatalog(source, kind, JSON.stringify(items)).catch(() => {}), 1000);'],
    ["    const names = new Map((Array.isArray(categories) ? categories : []).map(row => [String(row.category_id), row.category_name]));",
      "    await new Promise(resolve => setTimeout(resolve, 0));\n    const names = new Map((Array.isArray(categories) ? categories : []).map(row => [String(row.category_id), row.category_name]));"],
    ["      normalized({ ...item, category_name: names.get(String(item.category_id)) || 'Outros' }, itemKind)));\n  }\n  await saveSettings();",
      "      normalized({ ...item, category_name: names.get(String(item.category_id)) || 'Outros' }, itemKind)));\n  }\n  await new Promise(resolve => setTimeout(resolve, 0));\n  await saveSettings();"],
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
  'library.js': {
    // Mesmo resultado, sem criar um índice de todo o catálogo de cada vez que o ecrã é desenhado.
    savedItems: `function savedItems(which, items) {
  const keys = state.settings[which] || [];
  if (!keys.length) return [];
  const ids = new Set(keys);
  keys.forEach(key => ids.add(String(key).slice(String(key).indexOf(':') + 1)));
  const known = new Map();
  for (const item of items) if (ids.has(item.id)) known.set(savedKey(item), item);
  return keys.map(key => known.get(key)).filter(Boolean);
}
`,
  },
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
  // Parar e abrir o AVPlay bloqueia a página: ao passar canais depressa, só abre aquele em que se fica.
  ['  open();\n  return release;', `  release.direct = true;
  const zapping = live && Date.now() - (TugaMedia.closedAt || 0) < 1000;
  if (zapping) {
    TugaMedia.holdClose();
    timer = setTimeout(open, ZAP_DELAY_MS);
  } else open();
  return release;`],
  ['const LIVE_START_MS = 20000;', 'const ZAP_DELAY_MS = 350;\nconst LIVE_START_MS = 20000;'],
  ['type: TugaMedia.mimeType(addresses[index]), live,', 'live, headers,'],
  ['window.close()', 'exitApp()'],
  // Uma gravação pode demorar a sair do servidor, como um filme.
  // O prazo só conta o tempo em que a página respondeu, e um vídeo já preparado tem outro tanto para começar.
  ["    timer = setTimeout(() => { if (!started) failOnce({ kind: 'timeout' }); }, live ? LIVE_START_MS : VOD_START_MS);",
    `    const limit = live && !state.playback?.catchup ? LIVE_START_MS : VOD_START_MS;
    let waited = 0;
    const wait = () => {
      waited += 1000;
      if (waited >= limit * (TugaMedia.prepared() ? 2 : 1)) failOnce({ kind: 'timeout' });
      else timer = setTimeout(wait, 1000);
    };
    timer = setTimeout(wait, 1000);`],
  // Se a TV já recusou o formato, o servidor respondeu: uma pergunta sem resposta não pode trocar esse motivo.
  ["if (!started && failure.kind === 'unknown') {", "if (!started && (failure.kind === 'unknown' || failure.kind === 'codec')) {"],
  ['if (!closed) onError(TugaMedia.moreUseful(failure, reason)); });',
    "if (!closed) onError(failure.kind === 'codec' && /^(unsupported|format)$/.test(reason.kind) ? reason : TugaMedia.moreUseful(failure, reason)); });"],
  // O segundo endereço é o mesmo canal noutro formato, que muitos servidores não têm: o seu 404 não diz nada do canal.
  ['TugaMedia.probe(addresses[addresses.length - 1])', 'TugaMedia.probe(addresses[0])'],
  ['    failure = TugaMedia.moreUseful(failure, reason);\n',
    "    if (failure && reason.kind === 'http' && reason.status === 404) reason = { kind: 'unknown' };\n    failure = TugaMedia.moreUseful(failure, reason);\n"],
];

export const mediaChanges = [
  // Para se poder interromper a pergunta ao servidor: há contas que só permitem uma ligação.
  ['var controller = new root.AbortController();', 'var controller = api.probing = new root.AbortController();'],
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
