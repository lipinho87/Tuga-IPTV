// Substitui o attachStream() do Windows: na TV não há proxy, e o leitor nativo abre HLS e MPEG-TS.
const LIVE_START_MS = 20000;
const VOD_START_MS = 60000; // um filme grande pode demorar a começar

// Junta à mensagem do Windows o motivo da falha.
function playbackError(message, failure, isLive = true) {
  const reason = TugaMedia.describeFailure(failure);
  const status = /HTTP (\d+)/.exec(reason)?.[1] || '';
  const detail = failure?.detail || '';
  const key = isLive ? reason : reason.replace(/ canal\b/g, ' vídeo');
  const text = value => (isEnglish() && ENGLISH[value.replace(`HTTP ${status}`, 'HTTP #').replace(`(${detail})`, '(*)')] || value)
    .replace('HTTP #', `HTTP ${status}`).replace('(*)', `(${detail})`);
  return `${text(message)} ${text(key)}`;
}

// Legendas que o leitor da própria TV encontrou no vídeo.
function nativeSubtitleOptions(video) {
  const tracks = [...video.textTracks].filter(track => track !== video.tugaSubtitles && /^(subtitles|captions)$/.test(track.kind));
  if (!tracks.length) return [];
  const show = chosen => () => tracks.forEach(track => { track.mode = track === chosen ? 'showing' : 'disabled'; });
  return [{ label: 'Desativadas', selected: tracks.every(track => track.mode !== 'showing'), action: show(null) },
    ...tracks.map((track, index) => ({ label: trackName(track, `Legenda ${index + 1}`), selected: track.mode === 'showing', action: show(track) }))];
}

function attachStream(video, url, headers, onError, { live = true } = {}) {
  const addresses = TugaMedia.liveCandidates(url, live && (state.settings.streamFormat || 'auto') === 'auto');
  let index = 0;
  let closed = false;
  let started = false;
  let failure = null;
  let timer = 0;

  const fail = reason => {
    if (closed) return;
    clearTimeout(timer);
    failure = TugaMedia.moreUseful(failure, reason);
    if (started || ++index >= addresses.length) {
      if (!started) TugaMedia.close(video);
      onError(failure);
      if (!started && failure.kind === 'unknown') {
        TugaMedia.probe(addresses[addresses.length - 1]).then(reason => { if (!closed) onError(TugaMedia.moreUseful(failure, reason)); });
      }
      return;
    }
    timer = setTimeout(open, 500); // não esgotar o limite de ligações do fornecedor
  };
  // Uma falha chega pelo evento "error", pelo play() ou pelo hls.js: só a primeira de cada tentativa conta.
  function open() {
    if (closed) return;
    const attempt = index;
    const failOnce = reason => { if (attempt === index) fail(reason); };
    release.failOnce = failOnce;
    timer = setTimeout(() => { if (!started) failOnce({ kind: 'timeout' }); }, live ? LIVE_START_MS : VOD_START_MS);
    const engine = TugaMedia.open(video, addresses[index], { type: TugaMedia.mimeType(addresses[index]), live, onError: failOnce });
    release.hls = engine === 'hls' ? video.tugaEngine : undefined;
    release.direct = engine === 'native';
    const promise = video.play();
    if (promise) promise.catch(error => { if (error.name === 'NotSupportedError') failOnce(TugaMedia.elementFailure(video)); });
  }
  const onVideoError = () => release.failOnce(TugaMedia.elementFailure(video));
  const onStart = () => { started = true; clearTimeout(timer); };
  const release = () => {
    closed = true;
    clearTimeout(timer);
    video.removeEventListener('error', onVideoError, true);
    video.removeEventListener('loadeddata', onStart);
    TugaMedia.close(video);
  };
  // Com <source>, o erro dispara no <source> e não borbulha: usar captura.
  video.addEventListener('error', onVideoError, true);
  video.addEventListener('loadeddata', onStart);
  open();
  return release;
}

// Voltar no ecrã inicial: é a TV que decide se mostra o ecrã principal ou pergunta se queres sair, conforme a versão do webOS.
function leaveApp() {
  const system = window.webOSSystem || window.PalmSystem;
  if (system && system.platformBack) system.platformBack();
  else showExit();
}

function showExit() {
  updateDialog('Sair', 'Desejas sair da aplicação?', [['Cancelar'], ['Sair', () => window.close()]]);
}
