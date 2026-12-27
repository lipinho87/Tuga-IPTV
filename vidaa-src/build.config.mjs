// O que muda em relação à app LG. Cada par é [texto que tem de existir uma vez, texto novo].
import { screenChanges as samsungScreens, functions as samsungFunctions, streamChanges as samsungStream } from '../tizen-src/build.config.mjs';

// Da Samsung aproveita os textos "Esta TV…" e os catálogos grandes sem bloqueios; o vídeo é o <video> normal.
export const screenChanges = {
  'renderer.js': samsungScreens['renderer.js'].filter(([from]) => !from.includes('<video')),
  'player.js': [
    ...samsungScreens['player.js'].filter(([from]) => from.startsWith('Este computador')),
    // Pode haver uma faixa que o browser toca mas que o ficheiro traz desligada. Sem "audioTracks", conta o som já descodificado.
    ['video.audioTracks?.length !== 0) return;',
      '(video.audioTracks ? [...video.audioTracks].some(track => track.enabled) : video.currentTime < 1 || video.webkitAudioDecodedByteCount)) return;'],
    ['preview.readyState < 2 || !state.previewPlayer)', 'preview.readyState < 2 || !state.previewPlayer || state.previewPlayer.direct)'],
  ],
  'i18n.js': samsungScreens['i18n.js'],
};

export const functions = { 'library.js': samsungFunctions['library.js'] };

export const bridgeChanges = [
  ['// window.tuga para a TV LG:', '// window.tuga para a TV Hisense:'],
  ["'tugaiptv.webos.v2'", "'tugaiptv.vidaa.v1'"],
  ["'tugaiptv.webos.license'", "'tugaiptv.vidaa.license'"],
  ['readTracks: async () => null, // as faixas são lidas pelo próprio leitor da TV', 'readTracks: TugaHost.readTracks,\n    readAudio: TugaHost.readAudio,'],
  ['await fetch(address,', 'await TugaHost.fetch(address,'],
  ["  const RELEASES = 'https://api.github.com/repos/lipinho87/Tuga-IPTV/releases?per_page=100';\n", ''],
];

export const libraryChanges = {
  'license.js': [
    ["new Uint8Array(await crypto.subtle.digest('SHA-256', text))", 'TugaCrypto.sha256(text)'],
    ["    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };\n    const key = await crypto.subtle.importKey('spki', bytesFrom(publicKey), algorithm, false, ['verify']);\n", ''],
    ['!await crypto.subtle.verify(algorithm, key, bytesFrom(envelope.signature), payload)',
      '!TugaCrypto.verify(bytesFrom(publicKey), bytesFrom(envelope.signature), payload)'],
  ],
  'media.js': [
    ['As TVs LG abrem HLS e MPEG-TS no leitor', 'As TVs Hisense abrem HLS no leitor'],
    ['nativeHls: !!(video', 'nativeHls: !root.TugaHost.simulator && !!(video'],
    ['nativeTs: !!video', 'nativeTs: !root.TugaHost.simulator && !!video'],
    ['new root.Hls({ enableWorker: false })', 'new root.Hls(root.TugaHost.hlsConfig({ enableWorker: false }, root.Hls.DefaultConfig.loader))'],
    ['    var engine = root.mpegts.createPlayer({ type: "mpegts", url: url, isLive: live }',
      '    var transport = root.TugaHost.transport(url);\n    var engine = root.mpegts.createPlayer({ type: "mpegts", url: transport.url, isLive: live }'],
    ['    engine.attachMediaElement(video);\n    engine.load();\n', `    engine.attachMediaElement(video);
    engine.load();
    transport.attach(engine, {
      // Tempo do ficheiro que o mpegts.js mostra como zero, em segundos.
      base: function () {
        try {
          var start = engine._player_engine._transmuxer._controller._remuxer.getTimestampBase();
          return start === undefined ? undefined : start / 1000;
        } catch (error) { return undefined; }
      },
      active: function () { return video.tugaEngine === engine; },
      start: function (track) { return startDolbyAudio(video, track, function () { /* o vídeo continua, sem som */ }); }
    });
`],
    // O mpegts.js precisa da autorização do servidor (CORS); o leitor da TV não.
    ['      if (video.tugaEngine === engine) onError(transportFailure(type, detail, info));\n',
      `      if (video.tugaEngine !== engine) return;
      var failure = transportFailure(type, detail, info);
      if (failure.kind !== "network" || root.TugaHost.simulator || video.readyState > 0) { onError(failure); return; }
      close(video);
      openNative(video, url, "video/mp2t");
      var promise = video.play();
      if (promise) promise.catch(function () { /* a falha chega pelo evento "error" */ });
`],
    // Com um tipo que o browser diz não conhecer (MKV, por exemplo), o vídeo nem chegava a ser pedido.
    ['    source.src = url;\n    if (type) source.type = type;\n', '    source.src = root.TugaHost.film(url);\n    if (type && video.canPlayType(type)) source.type = type;\n'],
    ['root.fetch(url, { headers:', 'root.TugaHost.fetch(url, { limit: SIZE, headers:'],
    ['    open: open,\n', '    open: open,\n    detectSupport: detectSupport,\n'],
  ],
};

export const streamChanges = [
  // O HLS é o formato que a VIDAA garante: num canal .ts, começa pelo mesmo canal em .m3u8.
  ['  let index = 0;\n', `  const support = TugaMedia.detectSupport(video);
  if (support.nativeHls && !support.nativeTs && /\\.ts(?=[?#]|$)/i.test(url)) addresses.reverse();
  let index = 0;
`],
  // Um 404 no segundo formato não diz nada do canal, como na Samsung.
  ...samsungStream.filter(([from]) => from === '    failure = TugaMedia.moreUseful(failure, reason);\n'),
];

export const remoteChanges = [
  // 427/428 e 463 são os códigos da VIDAA; os outros servem para testar com um teclado.
  ['channelUp: 33, channelDown: 34, play: 415, pause: 19, playPause: 179,', 'channelUp: 427, channelDown: 428, play: 415, pause: 19, playPause: 463,'],
  ['    const code = event.keyCode;\n', '    const code = { 33: KEY.channelUp, 34: KEY.channelDown, 179: KEY.playPause }[event.keyCode] || event.keyCode;\n'],
  // O Voltar da VIDAA tem o código do Backspace: com texto na caixa, apaga; com a caixa vazia, sai dela.
  ["(event.key === 'Backspace' && !editing)", '(event.keyCode === 8 && !(editing && editing.value))'],
];
