// Mostra a app como na TV e envia-lhe os códigos de teclas do comando VIDAA.
const KEYS = {
  up: ['ArrowUp', 38], down: ['ArrowDown', 40], left: ['ArrowLeft', 37], right: ['ArrowRight', 39], ok: ['Enter', 13], back: ['Backspace', 8],
  channelUp: ['ChannelUp', 427], channelDown: ['ChannelDown', 428], playPause: ['MediaPlayPause', 463], stop: ['MediaStop', 413],
  rewind: ['MediaRewind', 412], forward: ['MediaFastForward', 417],
};
const tvScreen = document.querySelector('#screen');
const tv = document.querySelector('#tv');
const stage = document.querySelector('#stage');
const size = document.querySelector('#size');

function press(name) {
  const [key, keyCode] = KEYS[name];
  const page = tvScreen.contentWindow;
  const target = page.document.activeElement || page.document.body;
  const event = new page.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'keyCode', { value: keyCode });
  tvScreen.focus();
  if (!target.dispatchEvent(event)) return;
  // Uma tecla simulada não carrega em botões nem apaga texto: é preciso fazê-lo aqui.
  if (name === 'ok' && target.tagName === 'BUTTON') target.click();
  if (name === 'back' && target.tagName === 'INPUT') page.document.execCommand('delete');
}

function fit() {
  const [width, height] = size.value.split('x').map(Number);
  const scale = Math.min((stage.clientWidth - 40) / width, (stage.clientHeight - 40) / height);
  Object.assign(tvScreen.style, { width: `${width}px`, height: `${height}px`, transform: `scale(${scale})` });
  Object.assign(tv.style, { width: `${width * scale}px`, height: `${height * scale}px` });
}

function start() {
  tvScreen.onload = () => {
    tvScreen.contentWindow.close = () => { tvScreen.onload = null; tvScreen.src = 'about:blank'; }; // a app saiu
    tvScreen.focus();
  };
  tvScreen.src = '/?simulador';
}

document.querySelector('#remote').addEventListener('mousedown', event => { if (event.target.dataset.key) event.preventDefault(); });
document.querySelector('#remote').addEventListener('click', event => { if (event.target.dataset.key) press(event.target.dataset.key); });
document.querySelector('#restart').onclick = start;
document.querySelector('#full').onclick = () => tv.requestFullscreen();
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) { fit(); return; }
  const [width, height] = size.value.split('x').map(Number);
  tvScreen.style.transform = `scale(${Math.min(innerWidth / width, innerHeight / height)})`;
  tvScreen.focus();
});
size.onchange = fit;
addEventListener('resize', () => { if (!document.fullscreenElement) fit(); });

// ----- Janela própria: num separador normal, o browser não deixa trocar a faixa de áudio -----
const SAVED = ['tugaiptv.vidaa.v1', 'tugaiptv.vidaa.license'];
const ownWindow = 'audioTracks' in HTMLMediaElement.prototype;

async function takeState() {
  const { playlists = [] } = JSON.parse(localStorage.getItem(SAVED[0]) || '{}') || {};
  if (!ownWindow || playlists.length) return;
  const state = await (await fetch('/simulador/estado')).json();
  if (state) SAVED.forEach(key => { if (typeof state[key] === 'string') localStorage.setItem(key, state[key]); });
}

document.querySelector('#window').hidden = ownWindow;
document.querySelector('#window button').onclick = async () => {
  const state = Object.fromEntries(SAVED.map(key => [key, localStorage.getItem(key)]));
  const { opened } = await (await fetch('/simulador/janela', { method: 'POST', body: JSON.stringify(state) })).json();
  document.querySelector('#window p').textContent = opened ? 'O simulador abriu noutra janela. Podes fechar este separador.' : 'Não encontrei o Chrome nem o Edge neste PC.';
  if (opened) { tvScreen.onload = null; tvScreen.src = 'about:blank'; }
};
fit();
takeState().catch(() => {}).then(start);
