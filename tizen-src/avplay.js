// Controla o AVPlay, o leitor das TVs Samsung. Só há um por aplicação e quase tudo nele é assíncrono:
// este módulo guarda o que a app quer (a dar, em pausa, posição) e só fala com ele quando o estado o permite.
(root => {
  const SEEK_TIMEOUT_MS = 15000;

  // O extra_info da Samsung nem sempre é JSON válido (por exemplo, {fourCC:"H264","Width":"1920"}).
  function parseInfo(text) {
    try { return JSON.parse(text) || {}; } catch { /* lê campo a campo */ }
    const info = {};
    String(text || '').replace(/"?(\w+)"?\s*:\s*"([^"]*)"/g, (_match, name, value) => { info[name] = value; });
    return info;
  }

  // Texto simples de uma legenda: sem etiquetas e com as mudanças de linha.
  const subtitleText = text => String(text || '').replace(/<br\s*\/?>|\\n/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

  // Mesmos motivos de falha do media.js. Antes de a imagem começar o AVPlay não distingue uma ligação falhada de um
  // erro HTTP: "unknown" faz a app perguntar ao servidor. Um formato recusado é dito pela própria TV.
  function failureFrom(name, status, started) {
    if (status >= 400) return { kind: 'http', status };
    if (/NOT_SUPPORTED_F/.test(name)) return { kind: 'codec' };
    if (!started) return { kind: 'unknown' };
    if (/CONNECTION|NO_SUCH_FILE/.test(name)) return { kind: 'network' };
    return { kind: 'unknown' };
  }

  // Entre as qualidades que a TV anuncia ("800000|3000000|…"), a melhor até cerca de 6 Mbps, que chega para 1080p em H.265.
  function chooseBitrate(list) {
    const rates = (String(list || '').match(/\d+/g) || []).map(Number).filter(rate => rate > 0).sort((a, b) => a - b);
    if (new Set(rates).size < 2) return 0;
    const limit = rates[rates.length - 1] < 100000 ? 6000 : 6000000; // a Samsung não documenta a unidade: kbps ou bps
    return rates.filter(rate => rate <= limit).pop() || rates[0];
  }

  // Fechar um vídeo a dar pode bloquear a página durante segundos. A app deixa logo de o usar, mas a TV só o fecha
  // depois de o ecrã novo aparecer (afterPaint) ou, o mais tardar, antes de abrir o seguinte (flush).
  function createGate(avplay, afterPaint) {
    let pending = false;
    let turn = 0;
    function flush() {
      turn += 1;
      if (!pending) return;
      pending = false;
      try {
        // A documentação permite close() em qualquer estado; o stop() antes só é preciso a meio da preparação.
        if (avplay.getState() === 'IDLE') avplay.stop();
      } catch { /* fecha na mesma */ }
      try { avplay.close(); } catch { /* já estava fechado */ }
    }
    return {
      flush,
      release() {
        pending = true;
        const own = ++turn;
        afterPaint(() => { if (own === turn) flush(); });
      },
      hold() { turn += 1; }, // outro canal vai abrir já a seguir e trata do fecho
    };
  }

  // emit(nome): eventos com os nomes do <video>; onSubtitle(texto, duração em ms); place(): posição no ecrã.
  function createAvPlayer(avplay, { emit, onSubtitle, place, gate = createGate(avplay, action => action()) }) {
    let attempt = 0; // as respostas de uma transmissão já fechada são ignoradas
    let source = null; // { url, broadcast, userAgent, languages, onError }
    let ready = false;
    let started = false;
    let ended = false;
    let failure = null;
    let wantPlay = false;
    let position = 0; // segundos
    let length = 0; // última duração conhecida: depois do fim o AVPlay já não a diz
    let seeking = false;
    let nextSeek = null;
    let seekTimer = 0;
    let httpStatus = 0;
    let size = { width: 0, height: 0 };
    let subtitle = null; // índice da legenda visível
    let audio = null; // índice escolhido pelo utilizador
    let tracksReady = false;
    let suspended = '';

    const attemptTo = action => { try { return action(); } catch { return undefined; } };
    const stateName = () => attemptTo(() => avplay.getState()) || 'NONE';

    function shutDown() {
      attempt += 1;
      clearTimeout(seekTimer);
      gate.release();
      ready = started = seeking = tracksReady = false;
      nextSeek = subtitle = audio = null;
      httpStatus = 0;
      size = { width: 0, height: 0 };
      onSubtitle('', 0);
    }

    function close() {
      if (!source) return;
      shutDown();
      source = failure = null;
      wantPlay = ended = false;
      position = length = 0;
      suspended = '';
    }

    // Numa TV de 2020 o leitor caiu, e a app com ele, num vídeo H.265 com várias qualidades: fica só com uma.
    // Só se pode escolher antes de preparar, por isso estes vídeos são abertos segunda vez.
    function pinQuality() {
      if (source.bitrate !== undefined) return false;
      const video = streams('VIDEO', 'getCurrentStreamInfo')[0];
      if (!video || !/hevc|hvc1|hev1|h\.?265/i.test(video.extra_info)) return false;
      const bitrate = chooseBitrate(attemptTo(() => avplay.getStreamingProperty('AVAILABLE_BITRATE')));
      if (!bitrate) return false;
      source.bitrate = bitrate;
      reopen();
      return true;
    }

    function reopen() {
      const from = position;
      shutDown();
      start(from);
    }

    function fail(name) {
      if (failure) return;
      if (source.bitrate && !started) { // a TV não aceitou a qualidade fixa: abre como antes
        source.bitrate = 0;
        reopen();
        return;
      }
      failure = failureFrom(name, httpStatus, started);
      wantPlay = false;
      emit('pause');
      source.onError(failure);
    }

    function readSize() {
      const video = (attemptTo(() => avplay.getCurrentStreamInfo()) || []).find(stream => stream.type === 'VIDEO');
      const info = video ? parseInfo(video.extra_info) : {};
      const [width, height] = [Number(info.Width) || 0, Number(info.Height) || 0];
      if (!height || (width === size.width && height === size.height)) return;
      size = { width, height };
      emit('loadedmetadata');
    }

    const streams = (type, getter = 'getTotalTrackInfo') =>
      (ready ? attemptTo(() => avplay[getter]()) || [] : []).filter(stream => stream.type === type);

    function showSubtitle(index) {
      subtitle = index;
      onSubtitle('', 0);
      if (index !== null) attemptTo(() => avplay.setSelectTrack('TEXT', index));
      attemptTo(() => avplay.setSilentSubtitle(index === null));
    }

    // Só com a imagem a andar é que a lista de faixas está completa.
    function chooseSubtitle() {
      tracksReady = true;
      const wanted = streams('TEXT').find(({ extra_info: info }) =>
        source.languages.includes(String(parseInfo(info).track_lang || '').trim().toLowerCase()));
      showSubtitle(wanted ? wanted.index : null);
    }

    // Põe o AVPlay no estado que a app pediu; durante um salto não aceita outras ordens.
    function sync() {
      if (!ready || seeking || failure || suspended) return;
      const current = stateName();
      if (wantPlay && (current === 'READY' || current === 'PAUSED')) avplay.play();
      else if (!wantPlay && current === 'PLAYING') avplay.pause();
    }

    function runSeek() {
      if (!ready || seeking || nextSeek === null) return;
      const target = nextSeek;
      const own = attempt;
      let finished = false;
      nextSeek = null;
      seeking = true;
      const done = () => {
        if (finished || own !== attempt) return;
        finished = true;
        clearTimeout(seekTimer);
        seeking = false;
        if (nextSeek !== null) runSeek();
        else attemptTo(sync);
      };
      seekTimer = setTimeout(done, SEEK_TIMEOUT_MS);
      try { avplay.seekTo(Math.round(target * 1000), done, done); } catch { done(); }
    }

    function start(from = 0) {
      const own = ++attempt;
      const mine = action => (...values) => { if (own === attempt) action(...values); };
      failure = null;
      ended = false;
      position = from;
      nextSeek = from > 0 ? from : null;
      try {
        gate.flush();
        avplay.open(source.url);
        avplay.setListener({
          onbufferingstart() {}, onbufferingprogress() {}, onbufferingcomplete() {}, ondrmevent() {},
          oncurrentplaytime: mine(milliseconds => {
            if (!started) return;
            if (!seeking && nextSeek === null) position = milliseconds / 1000;
            if (!tracksReady && !seeking) chooseSubtitle();
            if (!size.height) readSize();
            emit('timeupdate');
            emit('progress');
          }),
          onevent: mine((name, data) => {
            if (name === 'PLAYER_MSG_HTTP_ERROR_CODE') httpStatus = Number(/\b[45]\d\d\b/.exec(String(data))?.[0]) || 0;
            if (name === 'PLAYER_MSG_RESOLUTION_CHANGED') readSize();
          }),
          onerror: mine(name => fail(String(name))),
          onsubtitlechange: mine((duration, text) => { if (subtitle !== null) onSubtitle(subtitleText(text), Number(duration) || 0); }),
          onstreamcompleted: mine(() => {
            if (source.broadcast) { fail('PLAYER_ERROR_CONNECTION_FAILED'); return; } // um canal não acaba: a ligação caiu
            const end = duration() || position;
            shutDown();
            ended = true;
            wantPlay = false;
            position = end;
            emit('timeupdate');
            emit('pause');
            emit('ended');
          }),
        });
        attemptTo(() => avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'));
        if (source.bitrate) attemptTo(() => avplay.setStreamingProperty('ADAPTIVE_INFO', `BITRATES=${source.bitrate}`));
        if (source.userAgent) attemptTo(() => avplay.setStreamingProperty('USER_AGENT', source.userAgent));
        place();
        avplay.prepareAsync(mine(() => {
          ready = true;
          if (pinQuality()) return;
          readSize();
          try { if (nextSeek !== null) runSeek(); else sync(); } catch (error) { fail(error.name); return; }
          started = true;
          emit('loadeddata');
        }), mine(error => fail(`${error?.name} ${error?.message}`)));
      } catch (error) {
        // Quem chamou ainda está a preparar-se: a falha chega depois, como todas as outras.
        setTimeout(mine(() => fail(`${error.name} ${error.message}`)), 0);
      }
    }

    function open(url, options) {
      if (source) shutDown();
      source = { broadcast: false, userAgent: '', languages: [], ...options, url };
      wantPlay = false;
      length = 0;
      suspended = '';
      start();
    }

    function duration() {
      if (ready && !source.broadcast) length = (Number(attemptTo(() => avplay.getDuration())) || 0) / 1000;
      return length;
    }

    function play() {
      if (!source || failure) return;
      wantPlay = true;
      if (ended) start(); // voltar a ver desde o início
      else sync();
      emit('play');
    }

    function pause() {
      if (!source) return;
      wantPlay = false;
      attemptTo(sync);
      emit('pause');
    }

    function seek(seconds) {
      if (!source || source.broadcast || failure) return;
      position = Math.max(0, seconds);
      if (ended) { start(position); emit('timeupdate'); return; }
      nextSeek = position;
      runSeek();
      emit('timeupdate');
    }

    // A TV tira o vídeo à app quando o utilizador muda para outra. Um canal volta a abrir em direto.
    function suspend() {
      if (!source || ended || failure || suspended) return;
      if (!source.broadcast && ready && !seeking && attemptTo(() => { avplay.suspend(); return true; })) { suspended = 'paused'; return; }
      const resumeAt = position;
      shutDown();
      gate.flush(); // a app vai ficar parada
      position = resumeAt;
      suspended = 'closed';
    }
    function resume() {
      const mode = suspended;
      suspended = '';
      if (!mode) return;
      if (mode === 'paused' && attemptTo(() => { avplay.restore(); return true; })) { attemptTo(sync); return; }
      if (mode === 'paused') { const resumeAt = position; shutDown(); position = resumeAt; }
      start(source.broadcast ? 0 : position);
    }

    return {
      open, close, play, pause, seek, suspend, resume, duration,
      canMove: () => Boolean(source) && !seeking && !suspended && !ended && stateName() !== 'NONE',
      canSeek: () => duration() > 0,
      paused: () => !wantPlay,
      ended: () => ended,
      started: () => started,
      ready: () => ready || ended,
      failure: () => failure,
      position: () => position,
      size: () => size,
      audioTracks() {
        const current = audio === null ? streams('AUDIO', 'getCurrentStreamInfo')[0]?.index : audio;
        return streams('AUDIO').map(({ index, extra_info: extra }) => ({ index, language: (parseInfo(extra).language || '').trim(), selected: index === current }));
      },
      selectAudio(index) { audio = index; attemptTo(() => avplay.setSelectTrack('AUDIO', index)); },
      subtitleTracks: () => streams('TEXT').map(({ index, extra_info: extra }) =>
        ({ index, language: (parseInfo(extra).track_lang || '').trim(), selected: index === subtitle })),
      showSubtitle,
    };
  }

  const api = { chooseBitrate, createAvPlayer, createGate, parseInfo, subtitleText, failureFrom };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TugaAvPlay = api;
})(this);
