// O Electron não descodifica AC-3, E-AC-3 (Dolby) nem DTS. O som é tirado dos bytes que já passam
// pelo proxy e descodificado aqui, num processo à parte, para o leitor o tocar com a imagem.
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const BLOCK_SECONDS = 0.5;

// Que canais existem: `front` (1 = mono), centro e graves (LFE).
function dolbyLayout(header) {
  const enhanced = header[5] >> 3 > 10;
  const acmod = enhanced ? (header[4] >> 1) & 7 : header[6] >> 5;
  if (enhanced) return { mono: acmod === 1, center: Boolean(acmod & 1), lfe: header[4] & 1 };
  let bit = 3;
  if ((acmod & 1) && acmod !== 1) bit += 2;
  if (acmod & 4) bit += 2;
  if (acmod === 2) bit += 2;
  return { mono: acmod === 1, center: Boolean(acmod & 1), lfe: (((header[6] << 8) | header[7]) >> (15 - bit)) & 1 };
}

function dtsLayout(header, channels) {
  // Sem o núcleo DTS (só extensões HD), decide pelo número de canais.
  if (header.length < 11 || header.readUInt32BE(0) !== 0x7ffe8001) return { mono: channels === 1, center: channels >= 5, lfe: channels >= 6 };
  const mode = ((header[7] & 0x0f) << 2) | (header[8] >> 6);
  return { mono: channels === 1, center: [5, 7, 9].includes(mode) || channels >= 6, lfe: (header[10] >> 1) & 3 };
}

// Um canal em números de -1 a 1; o DTS também pode vir em inteiros.
function plane({ pcmData, format, sampleCount }, index) {
  if (format === 's16-planar') return Float32Array.from(new Int16Array(pcmData, index * sampleCount * 2, sampleCount), value => value / 32768);
  if (format === 's32-planar') return Float32Array.from(new Int32Array(pcmData, index * sampleCount * 4, sampleCount), value => value / 2147483648);
  return new Float32Array(pcmData, index * sampleCount * 4, sampleCount);
}

// Mistura para estéreo. O FFmpeg entrega os canais por esta ordem: L R [C] [LFE] [traseiros].
function mixToStereo(chunks, layoutOf) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.sampleCount, 0);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  let at = 0;
  for (const chunk of chunks) {
    const { channels, sampleCount } = chunk;
    const { mono, center, lfe } = layoutOf(channels);
    const add = (output, input, volume) => { for (let i = 0; i < sampleCount; i++) output[at + i] += input[i] * volume; };
    if (mono && channels <= 2) {
      const only = plane(chunk, 0);
      add(left, only, 1); add(right, only, 1);
    } else {
      add(left, plane(chunk, 0), 1); add(right, plane(chunk, 1), 1);
      let next = 2;
      const both = volume => { const input = plane(chunk, next++); add(left, input, volume); add(right, input, volume); };
      if (center && next < channels) both(0.707);
      if (lfe) next += 1;
      if ((channels - next) % 2 === 1 && next < channels) both(0.5);
      for (; next + 1 < channels; next += 2) { add(left, plane(chunk, next), 0.707); add(right, plane(chunk, next + 1), 0.707); }
    }
    at += sampleCount;
  }
  return { left, right };
}

class DolbyDecoder {
  constructor() {
    this.library = 'ac3'; // o DTS tem um descodificador próprio
    this.pending = new Map();
    this.nextId = 0;
    this.queue = Promise.resolve();
    this.current = null; // { probe, track, context, expected }
  }

  send(type, data) {
    if (!this.worker) {
      const file = path.join(__dirname, `node_modules/@mediabunny/${this.library}/dist/bundles/mediabunny-${this.library}.worker.js`);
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
    const library = codec === 'dts' ? 'dts' : 'ac3';
    if (library !== this.library) {
      this.worker?.terminate();
      this.worker = null;
      this.library = library;
    }
    const { ctx } = await this.send('init-decoder', { codec });
    this.current = { probe, track, context: ctx, expected: null };
  }

  async frame({ data, time }) {
    try {
      const encodedData = data.buffer.slice(data.byteOffset, data.byteOffset + data.length);
      const decoded = await this.send('decode', { ctx: this.current.context, encodedData, timestamp: Math.round(time * 1000) });
      return decoded.chunks || [decoded]; // o do DTS devolve um bloco de cada vez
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
    const start = follows && Math.abs(frames[0].time - from) < (codec === 'dts' ? 0.008 : 0.02) ? from : frames[0].time;
    const { left, right } = mixToStereo(chunks, codec === 'dts'
      ? channels => dtsLayout(frames[0].data, channels) : () => dolbyLayout(frames[0].data));
    this.current.expected = start + left.length / sampleRate;
    return { start, sampleRate, left, right, next: this.current.expected };
  }
}

module.exports = { DolbyDecoder };
