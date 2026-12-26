// Leitor em ecrã inteiro: mesmas opções do PlayerActivity do Android.
const PLAY_ERROR = 'Não foi possível reproduzir este conteúdo.';
const UNSUPPORTED_AUDIO = { AC3: 'AC-3', EAC3: 'E-AC-3', DTS: 'DTS', TRUEHD: 'TrueHD', 'ac-3': 'AC-3', 'ec-3': 'E-AC-3', dtsc: 'DTS', dtsh: 'DTS', dtsl: 'DTS' };
const unsupportedAudio = codec => UNSUPPORTED_AUDIO[codec] || UNSUPPORTED_AUDIO[String(codec).split('/')[0]] || '';
const playerVideo = () => $('#player-video');
const playerOpen = () => !$('#player-overlay').classList.contains('hidden');

// ----- Ligação de um endereço ao <video>; devolve a função que o desliga -----
function attachStream(video, url, headers, onError, { live = true } = {}) {
  let engine = null;
  let closed = false;
  const fail = () => { if (!closed) onError(); };
  const play = () => video.play().catch(() => {});
  const hls = /\.m3u8($|[?#])/i.test(url) && window.Hls && Hls.isSupported();
  const transport = !hls && window.mpegts && mpegts.isSupported()
    && (/\.ts($|[?#])/i.test(url) || (live && !/\.(mp4|mkv|webm)($|[?#])/i.test(url)));
  const direct = !hls && !transport;
  video.addEventListener('error', fail);
  window.tuga.proxyUrl(url, headers || {}, direct).then(proxy => {
    if (closed) return;
    if (hls) {
      engine = new Hls();
      engine.on(Hls.Events.MANIFEST_PARSED, play);
      engine.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) fail(); });
      engine.loadSource(proxy);
      engine.attachMedia(video);
      release.hls = engine;
    } else if (transport) {
      engine = mpegts.createPlayer({ type: 'mpegts', url: proxy, isLive: live }, {
        enableWorker: true, lazyLoad: !live,
        stashInitialSize: 64 * 1024, // começa a descodificar mais cedo
        autoCleanupSourceBuffer: true, // não acumula horas de vídeo em memória
      });
      engine.on(mpegts.Events.ERROR, fail);
      engine.attachMediaElement(video);
      engine.load();
      play();
    } else {
      video.src = proxy;
      play();
    }
  }).catch(fail);
  const release = () => {
    closed = true;
    video.removeEventListener('error', fail);
    if (engine) engine.destroy();
    video.pause();
    video.removeAttribute('src');
    video.load();
  };
  release.direct = direct;
  return release;
}

// ----- Abrir e fechar -----
function showPlayerOverlay(playback) {
  state.playback = playback;
  const overlay = $('#player-overlay');
  overlay.classList.remove('hidden');
  overlay.classList.toggle('live', Boolean(playback.isLive));
  $('#player-title').textContent = playback.title;
  $('#player-epg').textContent = playback.subtitle || '';
  $('#player-error').textContent = '';
  $('#player-live-badge').textContent = playback.isLive ? '● LIVE' : '● VOD';
  $('#player-quality').textContent = 'A detetar qualidade…';
  updatePlayerFavorite();
  updatePlayerTimeline();
  showPlayerControls();
}

function updatePlayerFavorite() {
  const { item } = state.playback;
  const button = $('#player-favorite');
  button.classList.toggle('hidden', !item);
  if (item) button.textContent = isFavorite(item) ? '♥' : '♡';
}

function showPlayerQuality(video) {
  const { videoWidth: width, videoHeight: height } = video;
  $('#player-quality').textContent = !height ? 'Qualidade indisponível' : isBeyond4K(video) ? '8K' : width >= 3800 || height >= 2160 ? '4K' : `${height}p`;
}

const isBeyond4K = ({ videoWidth, videoHeight }) => videoWidth > 4400 || videoHeight > 2400;

// Porque é que o vídeo não dá, tanto quanto o leitor permite saber.
function playErrorMessage(video) {
  const { width: videoWidth = video.videoWidth, height: videoHeight = video.videoHeight, codec = '' } = state.playback?.embedded?.video || {};
  if (isBeyond4K({ videoWidth, videoHeight })) return `Este vídeo é 8K (${videoWidth}×${videoHeight}) e este computador não o conseguiu abrir. Procura a versão 4K ou Full HD.`;
  if (video.error?.code === 2) return 'A ligação ao servidor falhou a meio do vídeo. Tenta de novo.';
  if (video.error && codec === 'MPEGH/ISO/HEVC') return 'Este computador não consegue abrir vídeos HEVC (H.265). Procura outra versão deste vídeo.';
  if (video.error && codec === 'AV1') return 'Este computador não consegue abrir vídeos AV1. Procura outra versão deste vídeo.';
  if (video.error?.code === 3) return 'Este computador não conseguiu descodificar a imagem deste vídeo.';
  return PLAY_ERROR;
}

// Um vídeo pesado demais pode ficar parado no início sem dar erro.
function watchVideoStart(playback, video) {
  playback.startTimer = setTimeout(() => {
    if (state.playback !== playback || video.currentTime > (playback.startAt || 0) + 0.5 || video.paused || !isBeyond4K(video)) return;
    $('#player-error').textContent = playErrorMessage(video);
  }, 20000);
}

// playback: { title, url, isLive, headers, item, subtitle, catchup }
function playMedia(playback) {
  stopPlayback();
  showPlayerOverlay(playback);
  const video = playerVideo();
  video.onloadedmetadata = () => { showPlayerQuality(video); clearTimeout(playback.startTimer); watchVideoStart(playback, video); };
  const release = attachStream(video, playback.url, playback.headers, () => {
    if (state.playback === playback) $('#player-error').textContent = playErrorMessage(video);
  }, { live: playback.isLive || Boolean(playback.catchup) });
  playback.release = release;
  if (release.direct) watchEmbeddedTracks(playback, video);
  else playback.subtitleChoice = 'auto';
}

function stopPlayback() {
  const playback = state.playback;
  clearInterval(playback?.tracksTimer);
  playback?.dolby?.stop();
  clearTimeout(playback?.startTimer);
  playback?.release?.();
  clearSubtitles();
  state.playback = null;
}

function closePlayer() {
  if (document.fullscreenElement) document.exitFullscreen();
  document.querySelectorAll('.player-dialog').forEach(dialog => dialog.remove());
  const wasOpen = playerOpen();
  $('#player-overlay').classList.add('hidden');
  if (returnSharedVideo()) return;
  stopPlayback();
  if (wasOpen && state.route === 'live') {
    renderLivePreview();
    revealSelectedChannel();
  }
}

// ----- TV ao vivo em ecrã inteiro -----
function openLivePlayer() {
  const channel = state.selectedChannel;
  if (!channel) return;
  state.liveQueue = state.liveFilteredChannels.includes(channel) ? state.liveFilteredChannels : state.liveChannels;
  const preview = $('#live-video');
  if (!preview || preview.readyState < 2 || !state.previewPlayer) {
    // Muitos fornecedores só permitem uma ligação: fechar a pré-visualização primeiro.
    releasePreview();
    playLiveChannel(channel);
    return;
  }
  // Já está a dar: passa o mesmo vídeo para ecrã inteiro, sem voltar a ligar ao canal.
  stopPlayback();
  showPlayerOverlay({ title: channel.title, isLive: true, item: channel, hls: state.previewPlayer.hls });
  const main = playerVideo();
  state.sharedVideo = { preview, main };
  main.replaceWith(preview);
  preview.id = 'player-video';
  preview.volume = main.volume;
  preview.style.filter = main.style.filter;
  bindPlayerVideo(preview);
  showPlayerQuality(preview);
  preview.play().catch(() => {});
  updateLiveProgramme();
}

function playLiveChannel(channel) {
  playMedia({ title: channel.title, url: liveItemUrl(channel), isLive: true, headers: channel.headers || {}, item: channel });
  updateLiveProgramme();
}

function detachSharedVideo() {
  const shared = state.sharedVideo;
  state.sharedVideo = null;
  shared.preview.replaceWith(shared.main);
  shared.main.volume = shared.preview.volume;
  shared.preview.id = 'live-video';
  shared.preview.ontimeupdate = shared.preview.onprogress = shared.preview.onplay = shared.preview.onpause = null;
  shared.preview.style.filter = '';
  return shared.preview;
}

// Devolve o vídeo partilhado à pré-visualização; true se continuou a dar.
function returnSharedVideo() {
  if (!state.sharedVideo) return false;
  const preview = detachSharedVideo();
  state.playback = null;
  const frame = state.route === 'live' && $('#live-frame');
  if (!frame || !state.previewPlayer) { releasePreview(); return false; }
  frame.prepend(preview);
  preview.play().catch(() => {});
  return true;
}

function moveLiveChannel(direction) {
  const queue = state.liveQueue || [];
  if (!state.playback?.isLive || queue.length < 2) return;
  const index = (queue.indexOf(state.selectedChannel) + direction + queue.length) % queue.length;
  if (state.sharedVideo) detachSharedVideo();
  releasePreview();
  setLiveChannel(queue[index]);
  playLiveChannel(queue[index]);
}

function revealSelectedChannel() {
  const index = state.liveFilteredChannels.indexOf(state.selectedChannel);
  while (index >= state.liveRenderedCount && state.liveRenderedCount < state.liveFilteredChannels.length) appendLiveChannelPage();
  $(`#live-channels [data-index="${index}"]`)?.scrollIntoView({ block: 'center' });
}

function showPlayerGuide() {
  const programmes = state.liveEpgProgrammes;
  if (!programmes.length) {
    showMessage('Programação', 'A programação ainda não foi carregada ou não está disponível para este canal.');
    return;
  }
  const now = Date.now();
  playerDialog(`Programação — ${state.selectedChannel.title}`, programmes.map(item => ({
    label: item.title, detail: `${liveProgrammeTime(item)}${item.desc ? `  ·  ${item.desc}` : ''}`,
    selected: item.start <= now && item.end > now,
    action: () => showMessage(item.title, `${liveProgrammeTime(item)}\n\n${item.desc || 'Sem descrição disponível.'}`),
  })));
}

// ----- Áudio e legendas -----
const isEnglish = () => state.settings.language === 'en';
const preferredLanguages = () => (isEnglish() ? ['en', 'eng'] : ['pt', 'por', 'pob', 'pt-pt', 'pt-br']);

function trackName(track, fallback) {
  const label = String(track.label || track.name || '').trim();
  const code = String(track.language || track.lang || '').trim();
  let language = '';
  if (code && code !== 'und') {
    try { language = new Intl.DisplayNames([isEnglish() ? 'en' : 'pt-PT'], { type: 'language' }).of(code); } catch { language = code; }
  }
  const usable = label && !/handler$/i.test(label) ? label : '';
  if (usable && language && usable.toLowerCase() !== language.toLowerCase()) return `${usable} (${language})`;
  return usable || language || fallback;
}

function watchEmbeddedTracks(playback, video) {
  Object.assign(playback, { embedded: { ready: false, audio: [], subtitles: [] }, cues: [], subtitleChoice: 'auto' });
  let next = 0;
  let reading = false;
  playback.tracksTimer = setInterval(async () => {
    if (reading) return;
    reading = true;
    const data = await window.tuga.readTracks(next).catch(() => null);
    reading = false;
    if (!data || state.playback !== playback) return;
    next = data.next;
    playback.embedded = data;
    playback.cues.push(...data.cues);
    if (video.error) { if (data.video) $('#player-error').textContent = playErrorMessage(video); return; } // a razão pode chegar depois do erro
    showCues(video, data.cues, activeSubtitle()?.id);
    if (playback.dolby || !data.ready || video.readyState < 1 || video.audioTracks?.length !== 0) return;
    const dolby = data.audio.find(track => track.dolby);
    if (dolby) { useDolbyTrack(playback, video, dolby.id); return; }
    const missing = data.audio.map(track => unsupportedAudio(track.codec)).find(Boolean);
    if (missing) {
      $('#player-error').textContent = `Sem som: o áudio deste vídeo (${missing}) não é suportado no Windows.`;
    }
  }, 500);
}

// AC-3, E-AC-3 e DTS: o som é descodificado pela app, e as faixas do próprio leitor calam-se.
function useDolbyTrack(playback, video, id) {
  if (playback.dolby?.track === id) return;
  playback.dolby?.stop();
  [...(video.audioTracks || [])].forEach(track => { track.enabled = false; });
  playback.dolby = startDolbyAudio(video, id, () => {
    if (state.playback === playback) $('#player-error').textContent = 'Sem som: não foi possível descodificar o áudio deste vídeo.';
  });
}

function activeSubtitle() {
  const { embedded, subtitleChoice } = state.playback || {};
  if (!embedded || subtitleChoice === 'off') return null;
  const usable = embedded.subtitles.filter(track => track.supported);
  if (subtitleChoice !== 'auto') return usable.find(track => track.id === subtitleChoice) || null;
  return usable.find(track => preferredLanguages().includes(track.language.toLowerCase())) || null;
}

function subtitleTrack(video) {
  video.tugaSubtitles ||= video.addTextTrack('subtitles', 'Legendas');
  video.tugaSubtitles.mode = 'showing';
  return video.tugaSubtitles;
}

function showCues(video, cues, trackId) {
  if (trackId === undefined || !cues.length) return;
  const track = subtitleTrack(video);
  for (const cue of cues) {
    if (cue.track !== trackId) continue;
    const text = cue.text.replace(/&/g, '&amp;').replace(/<(?!\/?[biu]>)/gi, '&lt;');
    track.addCue(new VTTCue(cue.start, cue.end, text));
  }
}

function clearSubtitles() {
  const track = playerVideo().tugaSubtitles;
  while (track?.cues?.length) track.removeCue(track.cues[0]);
}

const playbackHls = () => state.playback?.release?.hls || state.playback?.hls || null;

function showAudioDialog() {
  const video = playerVideo();
  const engine = playbackHls();
  const options = [];
  if (engine) {
    engine.audioTracks.forEach((track, index) => options.push({
      label: trackName(track, `Faixa de áudio ${index + 1}`), selected: engine.audioTrack === index,
      action: () => { engine.audioTrack = index; },
    }));
  } else {
    [...(video.audioTracks || [])].forEach((track, index, tracks) => options.push({
      label: trackName(track, `Faixa de áudio ${index + 1}`), selected: track.enabled,
      action: () => {
        state.playback.dolby?.stop();
        state.playback.dolby = null;
        tracks.forEach(other => { other.enabled = other === track; });
      },
    }));
  }
  for (const track of state.playback?.embedded?.audio || []) {
    const codec = unsupportedAudio(track.codec);
    const { playback } = state;
    if (track.dolby) {
      options.push({
        label: trackName(track, 'Faixa de áudio'), detail: codec, selected: playback.dolby?.track === track.id,
        action: () => useDolbyTrack(playback, video, track.id),
      });
    } else if (codec) options.push({ label: trackName(track, 'Faixa de áudio'), detail: `${codec}: não suportado no Windows`, disabled: true });
  }
  if (options.length < 2) {
    showToast(video.readyState < 2 && !options.length ? 'O vídeo ainda está a carregar as faixas. Tenta novamente dentro de momentos.'
      : 'Este vídeo não disponibiliza outras faixas de áudio.');
    return;
  }
  playerDialog('Áudio', options, 'Faixa atualizada');
}

function showSubtitleDialog() {
  const playback = state.playback;
  const engine = playbackHls();
  const choice = playback.subtitleChoice || 'auto';
  let options;
  if (engine) {
    options = engine.subtitleTracks.map((track, index) => ({
      label: trackName(track, `Legenda ${index + 1}`), selected: engine.subtitleTrack === index,
      action: () => { engine.subtitleDisplay = true; engine.subtitleTrack = index; },
    }));
    if (options.length) options.unshift({ label: 'Desativadas', selected: engine.subtitleTrack < 0, action: () => { engine.subtitleTrack = -1; } });
  } else {
    const choose = value => () => {
      playback.subtitleChoice = value;
      clearSubtitles();
      showCues(playerVideo(), playback.cues, activeSubtitle()?.id);
    };
    options = (playback.embedded?.subtitles || []).map((track, index) => ({
      label: trackName(track, `Legenda ${index + 1}`), selected: choice === track.id, action: choose(track.id),
      ...(track.supported ? {} : { disabled: true, detail: 'Legenda em imagem: não suportada no Windows' }),
    }));
    if (options.length) options.unshift(
      { label: 'Automático', selected: choice === 'auto', action: choose('auto') },
      { label: 'Desativadas', selected: choice === 'off', action: choose('off') });
  }
  if (!options.length) {
    showToast(playback.embedded && !playback.embedded.ready && playerVideo().readyState < 2
      ? 'O vídeo ainda está a carregar as faixas. Tenta novamente dentro de momentos.' : 'Este vídeo não disponibiliza legendas.');
    return;
  }
  playerDialog('Legendas', options, 'Faixa atualizada');
}

function playerDialog(title, options, done = '') {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop player-dialog';
  modal.innerHTML = `<div class="modal"><h2>${esc(title)}</h2><div class="player-options">${options.map((option, index) =>
    `<button data-option="${index}" class="${option.selected ? 'selected' : ''}" ${option.disabled ? 'disabled' : ''}><span>${option.selected ? '✓' : ''}</span><div><b>${esc(option.label)}</b>${option.detail ? `<small>${esc(option.detail)}</small>` : ''}</div></button>`).join('')}</div>
    <div class="modal-actions"><button class="secondary" data-close>Fechar</button></div></div>`;
  modal.onclick = event => {
    const option = event.target.closest('[data-option]');
    if (option) {
      modal.remove();
      options[Number(option.dataset.option)].action();
      if (done) showToast(done);
    } else if (event.target === modal || event.target.closest('[data-close]')) modal.remove();
  };
  (document.fullscreenElement || document.body).append(modal);
  (modal.querySelector('.selected') || modal.querySelector('button:not(:disabled)')).focus();
  return modal;
}

function showToast(message) {
  document.querySelector('.toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  (document.fullscreenElement || document.body).append(toast);
  setTimeout(() => toast.remove(), 3500);
}

// ----- Tempo -----
function playerDuration() {
  const { catchup } = state.playback || {};
  if (catchup) return catchup.program.stop - catchup.program.start;
  const { duration } = playerVideo();
  return Number.isFinite(duration) ? duration : 0;
}
const playerPosition = () => (state.playback?.catchup?.offset || 0) + (state.playback?.catchup?.skipTo ?? playerVideo().currentTime);

function seekPlayer(seconds) {
  const playback = state.playback;
  const duration = playerDuration();
  if (!playback || playback.isLive || !duration) return;
  const target = Math.max(0, Math.min(duration, seconds));
  const video = playerVideo();
  if (!playback.catchup) { video.currentTime = target; return; }
  const local = target - playback.catchup.offset;
  const end = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
  playback.catchup.skipTo = local;
  if (skipInCatchup() || (local > end && local - end < 60)) return; // já recebido, ou quase
  // O servidor só aceita minutos certos: pede a gravação desde esse minuto e avança o resto.
  const { channel, program, timeZone } = playback.catchup;
  const offset = Math.min(Math.floor(target / 60), Math.ceil(duration / 60) - 1) * 60;
  playCatchup(channel, program, timeZone, offset);
  state.playback.catchup.skipTo = target - offset;
}

// Salta para o ponto pedido assim que essa parte da gravação tiver chegado.
function skipInCatchup() {
  const catchup = state.playback?.catchup;
  if (catchup?.skipTo === undefined) return false;
  const video = playerVideo();
  for (let i = 0; i < video.buffered.length; i++) {
    if (catchup.skipTo < video.buffered.start(i) - 0.5 || catchup.skipTo > video.buffered.end(i)) continue;
    video.currentTime = Math.max(catchup.skipTo, video.buffered.start(i));
    delete catchup.skipTo;
    return true;
  }
  return false;
}

function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  return `${hours ? `${hours}:` : ''}${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function updatePlayerTimeline() {
  if (!state.playback) return;
  const duration = state.playback.isLive ? 0 : playerDuration();
  const seek = $('#player-seek');
  seek.disabled = !duration;
  if (!seek.matches(':active')) seek.value = duration ? String(Math.round(playerPosition() / duration * 1000)) : '0';
  $('#player-current-time').textContent = duration ? clock(playerPosition()) : state.playback.isLive ? 'AO VIVO' : '00:00';
  $('#player-duration').textContent = duration ? clock(duration) : state.playback.isLive ? 'LIVE' : '--:--';
}

// ----- Controlos: um clique mostra ou esconde, e escondem-se sozinhos a ver -----
let controlsTimer = 0;
let ignoreMovesUntil = 0;
function hidePlayerControls() { $('#player-overlay').classList.add('idle'); }
function showPlayerControls() {
  $('#player-overlay').classList.remove('idle');
  clearTimeout(controlsTimer);
  controlsTimer = setTimeout(() => {
    if (!playerOpen()) return;
    if (playerVideo().paused || document.querySelector('.player-dialog') || $('#player-error').textContent) showPlayerControls(); // volta a tentar
    else hidePlayerControls();
  }, 4000);
}

function bindPlayerVideo(video) {
  video.ontimeupdate = updatePlayerTimeline;
  video.onprogress = skipInCatchup;
  video.onplay = () => { $('#player-play-pause').textContent = 'Ⅱ'; };
  video.onpause = () => { $('#player-play-pause').textContent = '▶'; };
}
const togglePlayback = () => { const video = playerVideo(); if (video.paused) video.play().catch(() => {}); else video.pause(); };

bindPlayerVideo(playerVideo());
$('#player-close').onclick = closePlayer;
$('#player-play-pause').onclick = togglePlayback;
$('#player-previous').onclick = () => moveLiveChannel(-1);
$('#player-next').onclick = () => moveLiveChannel(1);
$('#player-back-15').onclick = () => seekPlayer(playerPosition() - 15);
$('#player-forward-15').onclick = () => seekPlayer(playerPosition() + 15);
$('#player-guide').onclick = showPlayerGuide;
$('#player-audio').onclick = showAudioDialog;
$('#player-subtitles').onclick = showSubtitleDialog;
$('#player-fullscreen').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else $('#player-overlay').requestFullscreen().catch(() => {});
};
$('#player-favorite').onclick = async () => {
  const { item } = state.playback || {};
  if (!item) return;
  const added = await toggleFavorite(item);
  updatePlayerFavorite();
  if ($('#live-favorite') && item === state.selectedChannel) $('#live-favorite').innerHTML = added ? '♥&nbsp; Nos favoritos' : '♡&nbsp; Favoritos';
  showToast(added ? 'Adicionado aos favoritos' : 'Removido dos favoritos');
};
$('#player-seek').onchange = event => seekPlayer(playerDuration() * Number(event.target.value) / 1000);
$('#volume-slider').oninput = event => {
  playerVideo().volume = Number(event.target.value) / 100;
  $('#volume-value').textContent = `${event.target.value}%`;
};
$('#brightness-slider').oninput = event => {
  playerVideo().style.filter = `brightness(${Number(event.target.value) / 100})`;
  $('#brightness-value').textContent = `${event.target.value}%`;
};
let lastMouse = '';
$('#player-overlay').onmousemove = event => {
  const position = `${event.screenX},${event.screenY}`; // ignora eventos sem movimento real
  if (position === lastMouse) return;
  lastMouse = position;
  if (Date.now() > ignoreMovesUntil) showPlayerControls();
};
$('#player-overlay').onclick = event => {
  if (event.target.tagName !== 'VIDEO' && event.target.id !== 'player-overlay') return;
  if ($('#player-overlay').classList.contains('idle')) showPlayerControls();
  else { hidePlayerControls(); ignoreMovesUntil = Date.now() + 500; }
};
window.addEventListener('keydown', event => {
  if (!playerOpen() || event.target.tagName === 'INPUT') return;
  const dialog = document.querySelector('.modal-backdrop');
  if (dialog) { if (event.key === 'Escape') dialog.remove(); return; }
  const live = state.playback?.isLive;
  const actions = {
    Escape: closePlayer,
    ' ': togglePlayback,
    ...(live
      ? { PageUp: () => moveLiveChannel(1), PageDown: () => moveLiveChannel(-1), ArrowRight: () => moveLiveChannel(1), ArrowLeft: () => moveLiveChannel(-1) }
      : { ArrowRight: () => seekPlayer(playerPosition() + 15), ArrowLeft: () => seekPlayer(playerPosition() - 15) }),
  };
  if (!actions[event.key]) return;
  event.preventDefault();
  showPlayerControls();
  actions[event.key]();
});
