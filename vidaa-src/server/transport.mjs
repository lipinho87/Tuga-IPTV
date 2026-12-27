// Som dos canais e do Catch Up (MPEG-TS) no simulador. O leitor de uma TV toca MPEG, AC-3 e E-AC-3; o browser do PC não.
// Aqui esse som sai do vídeo à passagem, fica guardado e é descodificado quando a app o pede.
import { createRequire } from 'node:module';
import { MPEGDecoder } from 'mpg123-decoder';

const { TrackProbe } = createRequire(import.meta.url)('../../desktop/tracks.cjs');
const PACKET = 188;
const NOT_AUDIO = 0x7f; // tipo de faixa que o mpegts.js ignora
const MPEG = 'mpeg';
const AC3_WORDS = [64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 640, 768, 896, 1024, 1152, 1280]; // a 48 kHz, por trama
const AC3_KBPS = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640];
const LAYER2_KBPS = { 1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
const LAYER3_KBPS = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: LAYER2_KBPS[2] };

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit++) crc = crc < 0 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
  }
  return crc >>> 0;
}

// Tamanho (bytes) e duração (segundos) da trama que começa em `at`; null se não for uma trama.
export function mpegFrame(data, at) {
  if (data[at] !== 0xff || (data[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (data[at + 1] >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const layer = 4 - ((data[at + 1] >> 1) & 3);
  const rate = [44100, 48000, 32000][(data[at + 2] >> 2) & 3] / { 3: 1, 2: 2, 0: 4 }[version];
  const kbps = { 2: LAYER2_KBPS, 3: LAYER3_KBPS }[layer]?.[version === 3 ? 1 : 2][data[at + 2] >> 4];
  if (!rate || !kbps) return null;
  const samples = layer === 3 && version !== 3 ? 576 : 1152;
  return { size: Math.floor(samples * kbps * 125 / rate) + ((data[at + 2] >> 1) & 1), duration: samples / rate };
}

export function dolbyFrame(data, at) {
  if (data[at] !== 0x0b || data[at + 1] !== 0x77) return null;
  if (data[at + 5] >> 3 > 10) { // E-AC-3
    const code = data[at + 4] >> 6;
    const rate = code === 3 ? [24000, 22050, 16000][(data[at + 4] >> 4) & 3] : [48000, 44100, 32000][code];
    const blocks = code === 3 ? 6 : [1, 2, 3, 6][(data[at + 4] >> 4) & 3];
    if (!rate) return null;
    const dependent = (data[at + 2] >> 6) === 1; // canais extra da trama anterior
    return { size: 2 * ((((data[at + 2] & 7) << 8) | data[at + 3]) + 1), duration: dependent ? 0 : blocks * 256 / rate, dependent, enhanced: true };
  }
  const rate = [48000, 44100, 32000][data[at + 4] >> 6];
  const code = data[at + 4] & 0x3f;
  if (!rate || code > 37) return null;
  const words = rate === 48000 ? AC3_WORDS[code >> 1] : rate === 32000 ? AC3_WORDS[code >> 1] * 1.5 : Math.floor(AC3_KBPS[code >> 1] * 96000 / 44100) + (code & 1);
  return { size: words * 2, duration: 1536 / rate };
}

function audioCodec(type, descriptors) {
  if (type === 0x0f || type === 0x11) return 'aac';
  if (type === 0x03 || type === 0x04) return MPEG;
  if (type === 0x81) return 'AC3';
  if (type === 0x87) return 'EAC3';
  if (type !== 0x06) return '';
  for (let at = 0; at + 2 <= descriptors.length; at += 2 + descriptors[at + 1]) {
    const tag = descriptors[at];
    const name = descriptors.toString('latin1', at + 2, at + 6);
    if (tag === 0x6a || (tag === 0x05 && name === 'AC-3')) return 'AC3';
    if (tag === 0x7a || (tag === 0x05 && name === 'EAC3')) return 'EAC3';
  }
  return '';
}

export class TransportProbe {
  constructor(id) {
    Object.assign(this, { id, pmt: -1, pid: -1, codec: '', ready: false, frames: new TrackProbe(), pending: Buffer.alloc(0), time: null, last: null });
  }

  // Uma ligação do leitor: recebe os bytes e devolve os que seguem para o browser.
  connection() {
    let rest = Buffer.alloc(0);
    this.pending = Buffer.alloc(0);
    this.time = null;
    return chunk => {
      const data = Buffer.concat([rest, chunk]);
      let at = 0;
      while (at + PACKET <= data.length) {
        // Só conta como início de pacote se o seguinte também estiver no sítio.
        if (data[at] !== 0x47 || (at + PACKET < data.length && data[at + PACKET] !== 0x47)) { at += 1; continue; }
        this.packet(data.subarray(at, at + PACKET));
        at += PACKET;
      }
      rest = Buffer.from(data.subarray(at));
      return data.subarray(0, at);
    };
  }

  packet(packet) {
    const pid = ((packet[1] & 0x1f) << 8) | packet[2];
    if (pid !== 0 && pid !== this.pmt && pid !== this.pid) return;
    const from = 4 + (packet[3] & 0x20 ? 1 + packet[4] : 0);
    if (!(packet[3] & 0x10) || from >= PACKET) return;
    const start = Boolean(packet[1] & 0x40);
    const payload = packet.subarray(from);
    if (pid === this.pid) this.audio(payload, start);
    else if (start) this.table(payload.subarray(1 + payload[0]), pid);
  }

  table(section, pid) {
    const end = 3 + (((section[1] & 0x0f) << 8) | section[2]);
    if (section.length < end || end < 16) return; // tabela partida por vários pacotes: segue sem alterações
    if (pid === 0) {
      for (let at = 8; at + 4 <= end - 4; at += 4) {
        if (section.readUInt16BE(at)) { this.pmt = section.readUInt16BE(at + 2) & 0x1fff; return; } // o programa 0 é a tabela de rede
      }
      return;
    }
    if (section[0] !== 0x02) return;
    const streams = [];
    for (let at = 12 + (section.readUInt16BE(10) & 0x0fff); at + 5 <= end - 4;) {
      const size = section.readUInt16BE(at + 3) & 0x0fff;
      const codec = audioCodec(section[at], section.subarray(at + 5, at + 5 + size));
      if (codec) streams.push({ at, codec, pid: section.readUInt16BE(at + 1) & 0x1fff });
      at += 5 + size;
    }
    this.ready = true;
    const [first] = streams;
    const own = first && first.codec !== 'aac';
    if ((own ? first.pid : -1) !== this.pid) {
      this.pending = Buffer.alloc(0);
      this.time = null;
    }
    this.pid = own ? first.pid : -1;
    this.codec = own ? first.codec : '';
    if (!own) return;
    this.frames.audio = [{ id: 1, codec: this.codec }];
    streams.forEach(({ at }) => { section[at] = NOT_AUDIO; });
    section.writeUInt32BE(crc32(section.subarray(0, end - 4)), end - 4);
  }

  audio(payload, start) {
    let data = payload;
    let stamp = null;
    if (start) {
      if (payload.length < 14 || payload.readUIntBE(0, 3) !== 1) return;
      if (payload[7] & 0x80) {
        const low = (payload[9] & 0x0e) * 2 ** 29 + ((payload.readUInt16BE(10) >> 1) << 15) + (payload.readUInt16BE(12) >> 1);
        stamp = low / 90000;
      }
      data = payload.subarray(9 + payload[8]);
    }
    if (this.time === null && stamp === null) return; // à espera do primeiro tempo
    const carried = this.pending.length; // o tempo indicado é o da primeira trama que começa neste bloco
    this.pending = carried ? Buffer.concat([this.pending, data]) : Buffer.from(data);
    if (this.time === null) this.time = stamp;
    const measure = this.codec === MPEG ? mpegFrame : dolbyFrame;
    let at = 0;
    while (at + 8 <= this.pending.length) {
      const frame = measure(this.pending, at);
      if (!frame) { at += 1; continue; }
      if (at + frame.size > this.pending.length) break;
      if (stamp !== null && at >= carried) { this.time = stamp; stamp = null; }
      const bytes = this.pending.subarray(at, at + frame.size);
      if (frame.enhanced) this.frames.audio[0].codec = 'EAC3';
      if (frame.dependent && this.last) this.last.data = Buffer.concat([this.last.data, bytes]);
      else this.add(bytes);
      this.time += frame.duration;
      at += frame.size;
    }
    if (stamp !== null && at >= carried) this.time = stamp;
    this.pending = Buffer.from(this.pending.subarray(at));
  }

  add(bytes) {
    this.frames.addDolby(1, this.time, bytes);
    this.last = this.frames.dolbyQueue[this.frames.dolbyQueue.length - 1];
  }

  read() { return { ready: this.ready, codec: this.codec }; }
}

// MPEG Layer II e III, com a mesma resposta do DolbyDecoder do Windows.
export class MpegDecoder {
  constructor() {
    this.queue = Promise.resolve();
    this.expected = null;
    this.source = null;
  }

  read(probe, track, from) {
    const work = this.queue.then(() => this.decode(probe, track, from));
    this.queue = work.catch(() => {});
    return work;
  }

  async decode(probe, track, from) {
    const { frames, before } = probe.dolbyFrames(track, from, 0.5);
    if (!frames.length) return null;
    if (!this.decoder) {
      this.decoder = new MPEGDecoder({ enableGapless: false });
      await this.decoder.ready;
    }
    const follows = this.source === probe && this.expected !== null && Math.abs(from - this.expected) < 0.001;
    if (!follows) {
      await this.decoder.reset();
      this.source = probe;
      if (before) this.decoder.decodeFrame(before.data);
    }
    const { channelData: [left, right = left], samplesDecoded, sampleRate } = this.decoder.decodeFrames(frames.map(frame => frame.data));
    if (!samplesDecoded) { this.expected = null; return { start: from, skip: frames[frames.length - 1].time + 0.02 - from }; }
    const start = follows && Math.abs(frames[0].time - from) < 0.012 ? from : frames[0].time;
    this.expected = start + samplesDecoded / sampleRate;
    return { start, sampleRate, left, right, next: this.expected };
  }
}
