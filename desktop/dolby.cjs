// O Electron não descodifica AC-3 nem E-AC-3 (Dolby). O som é tirado dos bytes que já passam
// pelo proxy e descodificado aqui, num processo à parte, para o leitor o tocar com a imagem.
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const BLOCK_SECONDS = 0.5;

// Mistura para estéreo. O FFmpeg entrega os canais por esta ordem: L R [C] [LFE] [traseiros].
function mixToStereo(chunks, header) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.sampleCount, 0);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const mode = header[6] >> 5;
  const enhanced = header[5] >> 3 > 10;
  const acmod = enhanced ? (header[4] >> 1) & 7 : mode;
  let lfe;
  if (enhanced) lfe = header[4] & 1;
  else {
    let bit = 3;
    if ((acmod & 1) && acmod !== 1) bit += 2;
    if (acmod & 4) bit += 2;
    if (acmod === 2) bit += 2;
    lfe = (((header[6] << 8) | header[7]) >> (15 - bit)) & 1;
  }
  let at = 0;
  for (const { pcmData, channels, sampleCount } of chunks) {
    const plane = index => new Float32Array(pcmData, index * sampleCount * 4, sampleCount);
    const add = (output, input, volume) => { for (let i = 0; i < sampleCount; i++) output[at + i] += input[i] * volume; };
    if (acmod === 1 && channels <= 2) {
      add(left, plane(0), 1); add(right, plane(0), 1);
    } else {
      add(left, plane(0), 1); add(right, plane(1), 1);
      let next = 2;
      if ((acmod & 1) && next < channels) { add(left, plane(next), 0.707); add(right, plane(next++), 0.707); }
      if (lfe) next += 1;
      if ((channels - next) % 2 === 1 && next < channels) { add(left, plane(next), 0.5); add(right, plane(next++), 0.5); }
      for (; next + 1 < channels; next += 2) { add(left, plane(next), 0.707); add(right, plane(next + 1), 0.707); }
    }
    at += sampleCount;
  }
  return { left, right };
}

class DolbyDecoder {
  constructor() {
    this.pending = new Map();
    this.nextId = 0;
    this.queue = Promise.resolve();
    this.current = null; // { probe, track, context, expected }
  }

  send(type, data) {
    if (!this.worker) {
      const file = path.join(__dirname, 'node_modules/@mediabunny/ac3/dist/bundles/mediabunny-ac3.worker.js');
      const worker = new Worker(readFileSync(file, 'utf8'), { eval: true });
      this.worker = worker;
      worker.on('message', message => {
        const waiting = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.success) waiting?.resolve(message.data); else waiting?.reject(message.error);
      });
      const failed = error => {
        if (this.worker !== worker) return;
        this.worker = null;
        this.current = null;
        for (const waiting of this.pending.values()) waiting.reject(error || new Error('O descodificador de som parou.'));
        this.pending.clear();
      };
      worker.on('error', failed);
      worker.on('exit', () => failed());
      worker.unref();
    }
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, command: { type, data } });
    });
  }

  // Som da faixa a partir de `from` (segundos); null se esses bytes ainda não chegaram.
  read(probe, track, from) {
    const work = this.queue.then(() => this.decode(probe, track, from));
    this.queue = work.catch(() => {});
    return work;
  }

  async open(probe, track, codec) {
    if (this.current) await this.send('close-decoder', { ctx: this.current.context });
    this.current = null;
    const { ctx } = await this.send('init-decoder', { codec });
    this.current = { probe, track, context: ctx, expected: null };
  }

  async frame({ data, time }) {
    try {
      const encodedData = data.buffer.slice(data.byteOffset, data.byteOffset + data.length);
      return (await this.send('decode', { ctx: this.current.context, encodedData, timestamp: Math.round(time * 1000) })).chunks;
    } catch (error) {
      if (!this.worker) throw error;
      return []; // bloco danificado: segue para o próximo
    }
  }

  async decode(probe, track, from) {
    const codec = probe.dolbyCodec(track);
    const { frames, before } = probe.dolbyFrames(track, from, BLOCK_SECONDS);
    if (!codec || !frames.length) return null;
    const { current } = this;
    const follows = current?.probe === probe && current.track === track && current.expected !== null && Math.abs(from - current.expected) < 0.001;
    if (!follows) {
      await this.open(probe, track, codec);
      if (before) await this.frame(before); // o codec sobrepõe blocos: este evita um início cortado
    }
    const chunks = [];
    for (const frame of frames) chunks.push(...await this.frame(frame));
    if (!chunks.length) return { start: from, skip: frames.at(-1).time + 0.02 - from };
    const { sampleRate } = chunks[0];
    // Os tempos do ficheiro vêm arredondados: só contam quando há mesmo um intervalo.
    const start = follows && Math.abs(frames[0].time - from) < 0.02 ? from : frames[0].time;
    const { left, right } = mixToStereo(chunks, frames[0].data);
    this.current.expected = start + left.length / sampleRate;
    return { start, sampleRate, left, right, next: this.current.expected };
  }
}

module.exports = { DolbyDecoder };
