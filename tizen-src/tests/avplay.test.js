const test = require('node:test');
const assert = require('node:assert/strict');
const { chooseBitrate, createAvPlayer, createGate, parseInfo, subtitleText, failureFrom } = require('../avplay.js');

// AVPlay de teste: respeita os estados da documentação da Samsung e recusa ordens fora de tempo.
function setup({ duration = 600000, tracks = [], codec = 'H264', bitrates = '' } = {}) {
  const calls = [];
  const events = [];
  const errors = [];
  const captions = [];
  const tv = { state: 'NONE', listener: null, prepared: null, seekDone: null };
  const only = (...states) => { if (!states.includes(tv.state)) throw Object.assign(new Error(tv.state), { name: 'InvalidStateError' }); };
  const log = (name, ...values) => { calls.push([name, ...values].join(' ')); if (tv.seekDone) throw new Error(`${name} durante um salto`); };
  const avplay = {
    getState: () => tv.state,
    open(url) { only('NONE', 'IDLE'); log('open', url); tv.state = 'IDLE'; },
    close() { tv.seekDone = null; log('close'); tv.state = 'NONE'; },
    stop() { tv.seekDone = null; tv.state = 'IDLE'; },
    setListener(listener) { tv.listener = listener; },
    setDisplayMethod() {},
    setStreamingProperty(name, value) { only('IDLE'); log(name, value); },
    prepareAsync(done, failed) { only('IDLE'); tv.prepared = () => { tv.state = 'READY'; done(); }; tv.refused = failed; },
    play() { only('READY', 'PLAYING', 'PAUSED'); log('play'); tv.state = 'PLAYING'; },
    pause() { only('PLAYING', 'PAUSED'); log('pause'); tv.state = 'PAUSED'; },
    seekTo(ms, done) { only('IDLE', 'READY', 'PLAYING', 'PAUSED'); log('seek', ms); tv.seekDone = () => { tv.seekDone = null; done(); }; },
    getStreamingProperty: () => bitrates,
    getDuration: () => duration,
    getCurrentStreamInfo: () => [{ type: 'VIDEO', index: 0, extra_info: `{fourCC:"${codec}","Width":"1920","Height":"1080"}` }, ...tracks.filter(track => track.type === 'AUDIO').slice(0, 1)],
    getTotalTrackInfo: () => tracks,
    setSelectTrack(type, index) { log('track', type, index); },
    setSilentSubtitle(silent) { log('silent', silent); },
    suspend() { log('suspend'); tv.state = 'PAUSED'; },
    restore() { log('restore'); tv.state = 'PLAYING'; },
  };
  const player = createAvPlayer(avplay, { emit: name => events.push(name), onSubtitle: text => captions.push(text), place() {} });
  const open = (options = {}) => { player.open('http://a.example/1', { onError: error => errors.push(error), ...options }); player.play(); };
  return { player, tv, calls, events, errors, captions, open };
}

test('starts by itself once the TV has prepared the stream', () => {
  const { player, tv, calls, events, open } = setup();
  open({ userAgent: 'Tuga' });
  assert.equal(player.paused(), false);
  assert.ok(!calls.includes('play'));
  tv.prepared();
  assert.deepEqual(calls, ['open http://a.example/1', 'USER_AGENT Tuga', 'play']);
  assert.deepEqual(player.size(), { width: 1920, height: 1080 });
  assert.ok(events.indexOf('loadedmetadata') < events.indexOf('loadeddata'));
  assert.equal(player.duration(), 600);
});

test('pausing before the stream is ready keeps it from starting', () => {
  const { player, tv, calls, open } = setup();
  open();
  player.pause();
  tv.prepared();
  assert.ok(!calls.includes('play'));
});

test('sends no other order to the TV during a seek and goes only to the last position asked', () => {
  const { player, tv, calls, open } = setup();
  open();
  tv.prepared();
  calls.length = 0;
  player.seek(15); player.seek(30); player.seek(45);
  player.pause();
  assert.deepEqual(calls, ['seek 15000']);
  tv.seekDone();
  tv.seekDone();
  assert.deepEqual(calls, ['seek 15000', 'seek 45000', 'pause']);
  assert.equal(player.position(), 45);
});

test('closes the old video after the screen is drawn, or just before the next one opens', () => {
  const calls = [];
  const painted = [];
  let current = 'PLAYING';
  const gate = createGate({ getState: () => current, stop: () => calls.push('stop'), close: () => calls.push('close') }, action => painted.push(action));
  gate.release();
  assert.deepEqual(calls, []);
  painted.shift()();
  assert.deepEqual(calls, ['close']);
  gate.release();
  gate.hold(); // a passar canais: espera por quem vai abrir
  painted.shift()();
  assert.deepEqual(calls, ['close']);
  current = 'IDLE';
  gate.flush();
  gate.flush();
  assert.deepEqual(calls, ['close', 'stop', 'close']);
});

test('ignores the answers of a stream that was already closed', () => {
  const { player, tv, errors, events, open } = setup();
  open();
  const { listener, refused } = tv;
  player.close();
  open();
  events.length = 0;
  listener.onerror('PLAYER_ERROR_CONNECTION_FAILED');
  refused({ name: 'UnknownError' });
  assert.deepEqual([errors, events], [[], []]);
});

test('reports each failure once, with the HTTP status when the TV gives it', () => {
  const { tv, errors, open } = setup();
  open();
  tv.listener.onevent('PLAYER_MSG_HTTP_ERROR_CODE', '403');
  tv.listener.onerror('PLAYER_ERROR_CONNECTION_FAILED');
  tv.refused({ name: 'InvalidAccessError' });
  assert.deepEqual(errors, [{ kind: 'http', status: 403 }]);
  assert.deepEqual(failureFrom('PLAYER_ERROR_CONNECTION_FAILED', 0, false), { kind: 'unknown' }); // pergunta ao servidor
});

test('keeps the refused format when the TV then also reports a failed connection', () => {
  const { tv, errors, open } = setup();
  open();
  tv.listener.onerror('PLAYER_ERROR_NOT_SUPPORTED_FORMAT');
  tv.refused({ name: 'InvalidAccessError', message: 'PLAYER_ERROR_CONNECTION_FAILED' });
  assert.deepEqual(errors, [{ kind: 'codec' }]);
});

test('a channel that ends lost its connection; a film can be played again', () => {
  const live = setup();
  live.open({ broadcast: true });
  live.tv.prepared();
  assert.equal(live.player.canSeek(), false);
  live.tv.listener.onstreamcompleted();
  assert.deepEqual(live.errors, [{ kind: 'network' }]);

  const film = setup();
  film.open();
  film.tv.prepared();
  film.tv.listener.onstreamcompleted();
  assert.equal(film.player.ended(), true);
  assert.equal(film.player.position(), 600);
  assert.equal(film.player.duration(), 600); // a barra de tempo fica no fim, como no <video>
  film.player.play();
  film.tv.prepared();
  assert.equal(film.player.position(), 0);
  assert.equal(film.tv.state, 'PLAYING');
});

test('shows the subtitles of the preferred language and hides them on request', () => {
  const text = (index, lang) => ({ type: 'TEXT', index, extra_info: JSON.stringify({ track_lang: lang }) });
  const { player, tv, calls, captions, open } = setup({ tracks: [text(3, 'eng'), text(4, 'por')] });
  open({ languages: ['pt', 'por'] });
  tv.prepared();
  tv.listener.oncurrentplaytime(500);
  assert.ok(calls.includes('track TEXT 4') && calls.includes('silent false'));
  tv.listener.onsubtitlechange('1000', 'Olá<br/><i>mundo</i>', 0, []);
  assert.equal(captions.pop(), 'Olá\nmundo');
  player.showSubtitle(null);
  tv.listener.onsubtitlechange('1000', 'Escondida', 0, []);
  assert.equal(captions.pop(), '');
});

test('leaving the app reopens a channel live and resumes a film where it was', () => {
  const live = setup();
  live.open({ broadcast: true });
  live.tv.prepared();
  live.player.suspend();
  assert.equal(live.tv.state, 'NONE');
  live.player.resume();
  live.tv.prepared();
  assert.equal(live.tv.state, 'PLAYING');

  const film = setup();
  film.open();
  film.tv.prepared();
  film.player.pause();
  film.player.suspend();
  film.player.resume();
  assert.equal(film.tv.state, 'PAUSED');
});

test('keeps an adaptive H.265 video in one quality, and opens it as before if the TV refuses', () => {
  const { tv, calls, errors, open } = setup({ codec: 'HEVC', bitrates: '800000|3000000|5000000|12000000' });
  open();
  tv.prepared();
  assert.deepEqual(calls, ['open http://a.example/1', 'close', 'open http://a.example/1', 'ADAPTIVE_INFO BITRATES=5000000']);
  tv.prepared();
  assert.equal(tv.state, 'PLAYING');

  const refused = setup({ codec: 'HEVC', bitrates: '800000|3000000' });
  refused.open();
  refused.tv.prepared();
  refused.tv.refused({ name: 'InvalidAccessError' });
  refused.tv.prepared();
  assert.equal(refused.tv.state, 'PLAYING');
  assert.deepEqual([refused.errors, errors], [[], []]);
  assert.equal(refused.calls.filter(call => call.startsWith('ADAPTIVE_INFO')).length, 1);
});

test('opens other videos only once', () => {
  for (const options of [{ codec: 'H264', bitrates: '800000|3000000' }, { codec: 'HEVC', bitrates: '3000000' }, { codec: 'HEVC' }]) {
    const { tv, calls, open } = setup(options);
    open();
    tv.prepared();
    assert.deepEqual(calls, ['open http://a.example/1', 'play']);
  }
  assert.equal(chooseBitrate('9000|2000|5000'), 5000);
  assert.equal(chooseBitrate('9000000|8000000'), 8000000);
});

test('reads track details even when the TV sends invalid JSON', () => {
  assert.deepEqual(parseInfo('{fourCC:"H264","Width":"1920"}'), { fourCC: 'H264', Width: '1920' });
  assert.deepEqual(parseInfo(''), {});
  assert.equal(subtitleText('A &lt;b&gt; &amp; c'), 'A <b> & c');
});
