// O que a app pede à TV Samsung fora do vídeo: teclas do comando, volume, saída e nomes de línguas.
const TV_KEYS = ['ChannelUp', 'ChannelDown', 'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward'];

// Uma a uma: um comando sem uma das teclas não pode impedir as outras.
TV_KEYS.forEach(name => { try { tizen.tvinputdevice.registerKey(name); } catch { /* tecla inexistente neste modelo */ } });

function exitApp() {
  try { tizen.application.getCurrentApplication().exit(); } catch { window.close(); }
}

function tvVolume() {
  try { return tizen.tvaudiocontrol.getVolume(); } catch { return 100; }
}

function setTvVolume(value) {
  if (value === tvVolume()) return; // não mostrar o volume da TV sem necessidade
  try { tizen.tvaudiocontrol.setVolume(value); } catch { /* saída de som externa, sem controlo de volume */ }
}

function showTvVolume() {
  const value = tvVolume();
  $('#volume-slider').value = String(value);
  $('#volume-value').textContent = `${value}%`;
}

try { tizen.tvaudiocontrol.setVolumeChangeListener(showTvVolume); } catch { /* fora da TV */ }

// O Chromium anterior ao 81 não sabe os nomes das línguas.
if (typeof Intl.DisplayNames === 'undefined') {
  const NAMES = {
    pt: ['português', 'Portuguese', 'por', 'pob', 'pt-pt', 'pt-br'], en: ['inglês', 'English', 'eng'], es: ['espanhol', 'Spanish', 'spa'],
    fr: ['francês', 'French', 'fre', 'fra'], de: ['alemão', 'German', 'ger', 'deu'], it: ['italiano', 'Italian', 'ita'],
    nl: ['neerlandês', 'Dutch', 'dut', 'nld'], pl: ['polaco', 'Polish', 'pol'], ro: ['romeno', 'Romanian', 'rum', 'ron'],
    ru: ['russo', 'Russian', 'rus'], uk: ['ucraniano', 'Ukrainian', 'ukr'], tr: ['turco', 'Turkish', 'tur'], ar: ['árabe', 'Arabic', 'ara'],
    ja: ['japonês', 'Japanese', 'jpn'], zh: ['chinês', 'Chinese', 'chi', 'zho'], hi: ['hindi', 'Hindi', 'hin'], ko: ['coreano', 'Korean', 'kor'],
  };
  Intl.DisplayNames = class {
    constructor([locale]) { this.position = locale.startsWith('en') ? 1 : 0; }
    of(code) {
      const wanted = code.toLowerCase();
      const entry = Object.entries(NAMES).find(([short, names]) => short === wanted || names.indexOf(wanted) > 1);
      return entry ? entry[1][this.position] : code;
    }
  };
}
