// <tuga-video>: ocupa o lugar do <video> nos ecrãs do Windows, com o AVPlay da Samsung por trás.
// O AVPlay desenha a imagem num plano por baixo da página; o <object> abre a janela por onde ela se vê.
(() => {
  const SCREEN_WIDTH = 1920; // o AVPlay usa sempre estas medidas, seja qual for o tamanho da página
  let active = null; // a TV só tem um leitor: abrir noutro sítio fecha o anterior

  const setScreenSaver = on => { try { webapis.appcommon.setScreenSaver(on ? 1 : 0); } catch { /* fora da TV */ } };

  // A TV só diz a língua de cada faixa: as que têm a mesma língua são numeradas para se distinguirem.
  const trackLabel = (tracks, position, name) =>
    (tracks.filter(({ language }) => language === tracks[position].language).length > 1 ? `${name} ${position + 1}` : '');

  const gate = TugaAvPlay.createGate(webapis.avplay, action => requestAnimationFrame(() => setTimeout(action, 0)));

  class TugaVideo extends HTMLElement {
    constructor() {
      super();
      this.lastPlace = '';
      this.level = 1;
      this.captionTimer = 0;
    }

    connectedCallback() {
      if (this.player) this.place();
    }

    get core() {
      if (this.player) return this.player;
      this.veil = document.createElement('div');
      this.veil.className = 'tv-veil';
      this.captions = document.createElement('div');
      this.captions.className = 'tv-captions';
      this.captions.setAttribute('translate', 'no');
      this.append(this.veil, this.captions);
      this.brightness = this.level;
      this.player = TugaAvPlay.createAvPlayer(webapis.avplay, {
        gate,
        emit: name => { this.dispatchEvent(new Event(name)); this.place(); },
        onSubtitle: (text, duration) => this.showCaption(text, duration),
        place: () => { this.lastPlace = ''; this.place(); },
      });
      return this.player;
    }

    open(url, options) {
      const { core } = this;
      if (active && active !== this) active.close();
      active = this;
      if (!this.hole) {
        this.hole = document.createElement('object');
        this.hole.type = 'application/avplayer';
        this.prepend(this.hole);
      }
      core.open(url, options);
      setScreenSaver(false);
    }

    close() {
      if (!this.player) return;
      this.player.close();
      if (this.hole) this.hole.remove();
      this.hole = null;
      if (active !== this) return;
      active = null;
      setScreenSaver(true);
      document.documentElement.classList.remove('tv-video');
    }

    // Acompanha a posição do elemento, que passa da pré-visualização para o ecrã inteiro sem fechar o canal.
    place() {
      if (active !== this || !this.isConnected) return;
      const full = Boolean(this.closest('#player-overlay'));
      document.documentElement.classList.toggle('tv-video', full && this.player.started());
      if (!this.player.canMove()) return;
      const box = this.getBoundingClientRect();
      const scale = SCREEN_WIDTH / window.innerWidth;
      const rect = [box.left, box.top, box.width, box.height].map(value => Math.round(value * scale));
      if (rect[2] < 1 || rect[3] < 1 || String(rect) === this.lastPlace) return;
      try { webapis.avplay.setDisplayRect(...rect); this.lastPlace = String(rect); } catch { /* volta a tentar no próximo evento */ }
    }

    showCaption(text, duration) {
      clearTimeout(this.captionTimer);
      this.captions.textContent = '';
      if (!text) return;
      const line = document.createElement('span');
      line.textContent = text;
      this.captions.append(line);
      if (duration > 0) this.captionTimer = setTimeout(() => { this.captions.textContent = ''; }, duration);
    }

    play() { this.core.play(); return Promise.resolve(); }
    pause() { this.core.pause(); }
    get paused() { return !this.player || this.player.paused(); }
    get ended() { return Boolean(this.player) && this.player.ended(); }
    get readyState() { return this.player && this.player.ready() ? 4 : 0; }
    get canSeek() { return Boolean(this.player) && this.player.canSeek(); }
    get currentTime() { return this.player ? this.player.position() : 0; }
    set currentTime(seconds) { this.core.seek(seconds); }
    get duration() { return (this.player && this.player.duration()) || NaN; }
    get videoWidth() { return this.player ? this.player.size().width : 0; }
    get videoHeight() { return this.player ? this.player.size().height : 0; }
    get failure() { return (this.player && this.player.failure()) || { kind: 'unknown' }; }

    // O AVPlay não tem volume próprio: o controlo da app mexe no volume da TV.
    get volume() { return tvVolume() / 100; }
    set volume(value) { setTvVolume(Math.round(value * 100)); }

    // Os filtros do CSS não chegam ao plano do vídeo: escurece ou clareia com uma camada por cima.
    get brightness() { return this.level; }
    set brightness(value) {
      this.level = value;
      if (this.veil) this.veil.style.background = value < 1 ? `rgba(0,0,0,${(1 - value).toFixed(2)})` : `rgba(255,255,255,${((value - 1) * 0.4).toFixed(2)})`;
    }

    get audioTracks() {
      return this.core.audioTracks().map((track, position, tracks) => ({
        language: track.language, label: trackLabel(tracks, position, 'Faixa de áudio'),
        get enabled() { return track.selected; },
        set enabled(on) { if (on && active) active.player.selectAudio(track.index); },
      }));
    }

    get textTracks() {
      const { core } = this;
      return core.subtitleTracks().map((track, position, tracks) => ({
        kind: 'subtitles', language: track.language, label: trackLabel(tracks, position, 'Legenda'),
        get mode() { return track.selected ? 'showing' : 'disabled'; },
        set mode(mode) {
          if ((mode === 'showing') === track.selected) return;
          track.selected = mode === 'showing';
          core.showSubtitle(track.selected ? track.index : null);
        },
      }));
    }
  }
  customElements.define('tuga-video', TugaVideo);

  // O stream.js da TV LG abre e fecha o vídeo através do TugaMedia.
  Object.assign(TugaMedia, {
    open(video, url, { live, headers, onError }) {
      const userAgent = Object.keys(headers || {}).find(name => name.toLowerCase() === 'user-agent');
      video.open(url, {
        broadcast: live && !(state.playback && state.playback.catchup),
        userAgent: userAgent ? headers[userAgent] : '',
        languages: preferredLanguages(),
        onError,
      });
      return 'native';
    },
    close(video) {
      if (TugaMedia.probing) TugaMedia.probing.abort();
      video.close();
      TugaMedia.closedAt = Date.now();
    },
    holdClose: gate.hold,
    // A TV já preparou o vídeo, mesmo que a página ainda não tenha recebido a resposta.
    prepared: () => /READY|PLAYING|PAUSED/.test(webapis.avplay.getState()),
    elementFailure: video => video.failure,
  });

  window.addEventListener('resize', () => { if (active) active.place(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) gate.flush();
    if (!active) return;
    if (document.hidden) active.player.suspend();
    else active.player.resume();
  });
})();
