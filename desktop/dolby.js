// Toca o som Dolby descodificado em dolby.cjs, acertado pelo relógio da imagem.
function startDolbyAudio(video, track, onError) {
  const context = new AudioContext({ sampleRate: 48000 });
  const volume = context.createGain();
  const sources = new Set();
  let next = null;     // momento do vídeo do próximo bloco (null = por acertar)
  let nextAt = 0;      // quando esse bloco toca, no relógio do som
  let drift = 0;
  let request = 0;
  let waiting = false;
  let failures = 0;
  const opened = performance.now();
  volume.connect(context.destination);

  const setVolume = () => { volume.gain.value = video.muted ? 0 : video.volume; };
  const silence = () => {
    request += 1;
    waiting = false;
    next = null;
    for (const source of sources) source.stop();
    sources.clear();
  };
  const latency = () => context.outputLatency || context.baseLatency || 0;
  const timeFor = moment => context.currentTime + moment - video.currentTime - latency();

  const fill = async () => {
    if (video.paused || video.seeking || video.ended || video.readyState < 3) { if (next !== null) silence(); return; }
    if (context.state === 'suspended') context.resume();
    if (!context.outputLatency && performance.now() - opened < 600) return; // espera saber o atraso da saída de som
    if (next !== null) {
      const measured = nextAt - timeFor(next);
      drift += (measured - drift) * 0.1;
      if (Math.abs(measured) > 0.15 || Math.abs(drift) > 0.04 || nextAt < context.currentTime) silence();
    }
    if (next === null) { next = video.currentTime + 0.12; nextAt = timeFor(next); drift = 0; }
    if (waiting || nextAt - context.currentTime > 2.5) return;
    waiting = true;
    const current = ++request;
    let block;
    try { block = await window.tuga.readAudio(track, next); failures = 0; } catch {
      if (++failures === 3) onError();
    }
    if (current !== request) return;
    waiting = false;
    if (!block) return;
    if (block.skip) { next += block.skip; nextAt += block.skip; return; }
    nextAt += block.start - next;
    const buffer = context.createBuffer(2, block.left.length, block.sampleRate);
    buffer.copyToChannel(block.left, 0);
    buffer.copyToChannel(block.right, 1);
    const source = context.createBufferSource();
    source.buffer = buffer;
    // Os dois relógios nunca andam exatamente iguais: corrige aos poucos, sem se notar.
    const speed = Math.abs(drift) < 0.01 ? 1 : 1 + Math.max(-0.003, Math.min(0.003, drift * 0.1));
    source.playbackRate.value = speed;
    source.connect(volume);
    source.onended = () => sources.delete(source);
    sources.add(source);
    const late = context.currentTime - nextAt;
    if (late < buffer.duration) source.start(Math.max(nextAt, context.currentTime), Math.max(0, late));
    next = block.next;
    nextAt += buffer.duration / speed;
    fill();
  };

  const events = { pause: silence, seeking: silence, waiting: silence, emptied: silence, playing: fill, seeked: fill, volumechange: setVolume };
  for (const [name, action] of Object.entries(events)) video.addEventListener(name, action);
  const timer = setInterval(fill, 100);
  setVolume();
  fill();
  return {
    track, context, volume,
    offset: () => (next === null ? null : nextAt - timeFor(next)),
    stop() {
      clearInterval(timer);
      for (const [name, action] of Object.entries(events)) video.removeEventListener(name, action);
      silence();
      context.close();
    },
  };
}
