// Lê as faixas e as legendas embutidas (MKV e MP4) dos bytes que já passam pelo proxy.
// O leitor do Electron não as mostra, e abrir uma segunda ligação só para isso podia
// ultrapassar o limite de ligações do fornecedor.
const { inflateSync } = require('node:zlib');

const MAX_HEADER = 64 * 1024 * 1024;
const MAX_SUBTITLE_BLOCK = 256 * 1024;
const MAX_EARLY = 8 * 1024 * 1024;
const ID = {
  segment: 0x18538067, cluster: 0x1f43b675, info: 0x1549a966, tracks: 0x1654ae6b,
  timecode: 0xe7, blockGroup: 0xa0, simpleBlock: 0xa3, block: 0xa1, duration: 0x9b,
};
const CLUSTER_BYTES = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);

function plainText(text) {
  return text.replace(/\{\\[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ')
    .replace(/<(?!\/?[biu]>)[^>]*>/gi, '').replace(/\r/g, '').trim();
}

// ----- Matroska -----
function vint(buffer, at, keepMarker) {
  const first = buffer[at];
  if (!first) return null;
  const length = Math.clz32(first) - 23;
  if (at + length > buffer.length) return null;
  let value = keepMarker ? first : first & (0xff >> length);
  let unknown = !keepMarker && value === (0xff >> length);
  for (let i = 1; i < length; i++) {
    value = value * 256 + buffer[at + i];
    if (buffer[at + i] !== 0xff) unknown = false;
  }
  return { value, length, unknown };
}

function* elements(buffer, start = 0, end = buffer.length) {
  for (let at = start; at < end;) {
    const id = vint(buffer, at, true);
    const size = id && vint(buffer, at + id.length, false);
    if (!size) return;
    const from = at + id.length + size.length;
    const to = size.unknown ? end : Math.min(end, from + size.value);
    yield { id: id.value, from, to, data: buffer.subarray(from, to) };
    at = to;
  }
}

const uint = data => data.reduce((total, byte) => total * 256 + byte, 0);
const child = (data, ...path) => path.reduce((current, id) => {
  if (!current) return null;
  for (const element of elements(current)) if (element.id === id) return element.data;
  return null;
}, data);

function readMkvTracks(probe, data) {
  for (const entry of elements(data)) {
    if (entry.id !== 0xae) continue;
    const number = uint(child(entry.data, 0xd7) || []);
    const type = uint(child(entry.data, 0x83) || []);
    const codec = child(entry.data, 0x86)?.toString('latin1').replace(/\0+$/, '') || '';
    const language = (child(entry.data, 0x22b59d) || child(entry.data, 0x22b59c))?.toString('latin1').replace(/\0+$/, '') || 'eng';
    const label = child(entry.data, 0x536e)?.toString('utf8').replace(/\0+$/, '') || '';
    if (type === 2) probe.audio.push({ id: number, codec: codec.replace(/^A_/, ''), language, label });
    if (type !== 17) continue;
    const text = /^S_TEXT\/(UTF8|ASS|SSA)$/.test(codec);
    const encoding = child(entry.data, 0x6d80, 0x6240);
    const compression = encoding && child(encoding, 0x5034);
    probe.subtitles.push({ id: number, language, label, supported: text });
    if (text) {
      probe.textTracks.set(number, {
        ass: codec !== 'S_TEXT/UTF8',
        compression: compression ? uint(child(compression, 0x4254) || []) : -1,
        settings: compression ? child(compression, 0x4255) : null,
        defaultDuration: uint(child(entry.data, 0x23e383) || []) / 1e9,
      });
    }
  }
}

function addMkvBlock(probe, block, clusterTime, duration) {
  const number = vint(block, 0, false);
  const track = number && probe.textTracks.get(number.value);
  if (!track || block.length < number.length + 3) return;
  let data = block.subarray(number.length + 3);
  try {
    if (track.compression === 0) data = inflateSync(data);
    if (track.compression === 3 && track.settings) data = Buffer.concat([track.settings, data]);
  } catch { return; }
  let text = data.toString('utf8').replace(/\0+$/, '');
  if (track.ass) text = text.split(',').slice(8).join(',');
  const start = (clusterTime + block.readInt16BE(number.length)) * probe.timeScale;
  probe.addCue(number.value, start, start + (duration ? duration * probe.timeScale : track.defaultDuration || 4), text);
}

class MkvReader {
  constructor(probe, offset) {
    this.probe = probe;
    this.buffer = Buffer.alloc(0);
    this.skip = 0;
    this.clusterTime = 0;
    this.scanning = offset > 0; // depois de um salto, procura o próximo Cluster
  }

  push(chunk) {
    if (this.skip >= chunk.length) { this.skip -= chunk.length; return; }
    if (this.skip) { chunk = chunk.subarray(this.skip); this.skip = 0; }
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    let at = 0;
    for (;;) {
      if (this.scanning) {
        const found = this.buffer.indexOf(CLUSTER_BYTES, at);
        if (found < 0) { at = Math.max(at, this.buffer.length - 3); break; }
        if (found + 16 > this.buffer.length) { at = found; break; }
        const size = vint(this.buffer, found + 4, false);
        // Confirma que é mesmo um Cluster: começa por Timecode, CRC-32 ou Void.
        if (!size || ![0xe7, 0xbf, 0xec].includes(this.buffer[found + 4 + size.length])) { at = found + 4; continue; }
        at = found;
        this.scanning = false;
      }
      if (at + 12 > this.buffer.length) break;
      const id = vint(this.buffer, at, true);
      const size = id && id.length <= 4 && vint(this.buffer, at + id.length, false);
      if (!size) { at += 1; this.scanning = true; continue; }
      const from = at + id.length + size.length;
      if (id.value === ID.segment || id.value === ID.cluster) { at = from; continue; }
      if (size.unknown) { at += 1; this.scanning = true; continue; }
      const to = from + size.value;
      const wanted = id.value === ID.timecode
        || ((id.value === ID.tracks || id.value === ID.info) && size.value <= MAX_HEADER)
        || ((id.value === ID.blockGroup || id.value === ID.simpleBlock)
          && size.value <= MAX_SUBTITLE_BLOCK && this.probe.textTracks.size > 0);
      if (!wanted) {
        if (to > this.buffer.length) { this.skip = to - this.buffer.length; at = this.buffer.length; break; }
        at = to;
        continue;
      }
      if (to > this.buffer.length) break;
      this.read(id.value, this.buffer.subarray(from, to));
      at = to;
    }
    this.buffer = Buffer.from(this.buffer.subarray(at));
  }

  read(id, data) {
    if (id === ID.timecode) this.clusterTime = uint(data);
    else if (id === ID.info) this.probe.timeScale = (uint(child(data, 0x2ad7b1) || []) || 1e6) / 1e9;
    else if (id === ID.tracks) {
      if (!this.probe.ready) readMkvTracks(this.probe, data);
      this.probe.ready = true;
    } else if (id === ID.simpleBlock) addMkvBlock(this.probe, data, this.clusterTime, 0);
    else {
      const block = child(data, ID.block);
      if (block) addMkvBlock(this.probe, block, this.clusterTime, uint(child(data, ID.duration) || []));
    }
  }
}

// ----- MP4 -----
function* boxes(buffer, start = 0) {
  for (let at = start; at + 8 <= buffer.length;) {
    let size = buffer.readUInt32BE(at);
    let header = 8;
    if (size === 1 && at + 16 <= buffer.length) { size = Number(buffer.readBigUInt64BE(at + 8)); header = 16; }
    if (size === 0) size = buffer.length - at;
    if (size < header) return;
    yield { type: buffer.toString('latin1', at + 4, at + 8), data: buffer.subarray(at + header, at + size) };
    at += size;
  }
}
const box = (data, ...path) => path.reduce((current, type) => {
  if (!current) return null;
  for (const item of boxes(current)) if (item.type === type) return item.data;
  return null;
}, data);

function mp4Samples(table, timescale) {
  const [stts, stsc, stsz] = ['stts', 'stsc', 'stsz'].map(type => box(table, type));
  const wide = box(table, 'co64');
  const offsets = wide || box(table, 'stco');
  if (!stts || !stsc || !stsz || !offsets) return [];
  const count = stsz.readUInt32BE(8);
  const fixed = stsz.readUInt32BE(4);
  const samples = [];
  let time = 0;
  let index = 0;
  for (let i = 0; i < stts.readUInt32BE(4) && index < count; i++) {
    const delta = stts.readUInt32BE(12 + i * 8);
    for (let n = stts.readUInt32BE(8 + i * 8); n > 0 && index < count; n--, index++) {
      samples.push({ size: fixed || stsz.readUInt32BE(12 + index * 4), start: time / timescale, end: (time + delta) / timescale, have: 0 });
      time += delta;
    }
  }
  const runs = stsc.readUInt32BE(4);
  const chunks = offsets.readUInt32BE(4);
  index = 0;
  for (let run = 0; run < runs; run++) {
    const last = run + 1 < runs ? stsc.readUInt32BE(8 + (run + 1) * 12) - 1 : chunks;
    for (let chunk = stsc.readUInt32BE(8 + run * 12); chunk <= last; chunk++) {
      let offset = wide ? Number(offsets.readBigUInt64BE(8 + (chunk - 1) * 8)) : offsets.readUInt32BE(8 + (chunk - 1) * 4);
      for (let n = stsc.readUInt32BE(12 + run * 12); n > 0 && index < samples.length; n--, index++) {
        samples[index].offset = offset;
        offset += samples[index].size;
      }
    }
  }
  return samples.slice(0, index);
}

function readMoov(probe, moov) {
  let number = 0;
  for (const { type, data } of boxes(moov)) {
    if (type !== 'trak') continue;
    number += 1;
    const media = box(data, 'mdia');
    const header = media && box(media, 'mdhd');
    const handler = media && box(media, 'hdlr')?.toString('latin1', 8, 12);
    const table = media && box(media, 'minf', 'stbl');
    if (!header || !table) continue;
    const at = header[0] === 1 ? 20 : 12;
    const timescale = header.readUInt32BE(at) || 1;
    const packed = header.readUInt16BE(at + (header[0] === 1 ? 12 : 8));
    const language = String.fromCharCode(...[10, 5, 0].map(shift => ((packed >> shift) & 31) + 96));
    const codec = box(table, 'stsd')?.toString('latin1', 12, 16) || '';
    if (handler === 'soun') probe.audio.push({ id: number, codec, language, label: '' });
    if (!['sbtl', 'text', 'subt'].includes(handler)) continue;
    const supported = codec === 'tx3g' || codec === 'text';
    probe.subtitles.push({ id: number, language, label: '', supported });
    if (supported) for (const sample of mp4Samples(table, timescale)) if (sample.size > 2) probe.samples.push({ ...sample, track: number });
  }
  probe.samples.sort((a, b) => a.offset - b.offset);
}

// Junta os bytes de `item` (offset, size) que forem passando; true quando está completo.
function collect(item, offset, chunk) {
  const next = item.offset + item.have;
  if (item.have >= item.size || offset > next || offset + chunk.length <= next) return false;
  item.data ||= Buffer.alloc(item.size);
  item.have += chunk.copy(item.data, item.have, next - offset, Math.min(chunk.length, next - offset + item.size - item.have));
  return item.have === item.size;
}

class Mp4Reader {
  constructor(probe) {
    this.probe = probe;
    this.want = { offset: 0, size: 16, have: 0 };
    this.early = [];
    this.earlySize = 0;
  }

  push(offset, chunk) {
    if (this.want) {
      if (this.earlySize < MAX_EARLY) { this.early.push([offset, chunk]); this.earlySize += chunk.length; }
      while (this.want && collect(this.want, offset, chunk)) this.advance();
      return;
    }
    this.read(offset, chunk);
  }

  advance() {
    const { offset, data, moov } = this.want;
    if (moov) {
      this.want = null;
      readMoov(this.probe, data);
      this.probe.ready = true;
      for (const [at, chunk] of this.early) this.read(at, chunk);
      this.early = [];
      return;
    }
    let size = data.readUInt32BE(0);
    if (size === 1) size = Number(data.readBigUInt64BE(8));
    const header = data.readUInt32BE(0) === 1 ? 16 : 8;
    if (size < header) { this.want = null; this.early = []; return; }
    this.want = data.toString('latin1', 4, 8) === 'moov' && size <= MAX_HEADER
      ? { offset: offset + header, size: size - header, have: 0, moov: true }
      : { offset: offset + size, size: 16, have: 0 };
  }

  read(offset, chunk) {
    const { samples } = this.probe;
    let low = 0;
    for (let high = samples.length; low < high;) {
      const middle = (low + high) >> 1;
      if (samples[middle].offset + samples[middle].size <= offset) low = middle + 1; else high = middle;
    }
    for (; low < samples.length && samples[low].offset < offset + chunk.length; low++) {
      const sample = samples[low];
      if (!collect(sample, offset, chunk)) continue;
      this.probe.addCue(sample.track, sample.start, sample.end, sample.data.toString('utf8', 2, 2 + sample.data.readUInt16BE(0)));
      sample.data = null;
    }
  }
}

class TrackProbe {
  constructor() {
    Object.assign(this, { ready: false, audio: [], subtitles: [], cues: [], samples: [], textTracks: new Map(), timeScale: 0.001, known: new Set(), mp4: null, format: '' });
  }

  addCue(track, start, end, raw) {
    const text = plainText(raw);
    const key = `${track}|${start.toFixed(3)}|${text}`;
    if (!text || end <= start || this.known.has(key)) return;
    this.known.add(key);
    this.cues.push({ track, start, end, text });
  }

  // Uma ligação do leitor, a começar em `offset`; devolve a função que recebe os bytes.
  connection(offset) {
    let mkv = null;
    let head = offset === 0 && !this.format ? Buffer.alloc(0) : null;
    return incoming => {
      let chunk = incoming;
      try {
        if (head) {
          head = Buffer.concat([head, chunk]);
          if (head.length < 12) return;
          chunk = head;
          head = null;
          if (chunk.readUInt32BE(0) === 0x1a45dfa3) this.format = 'mkv';
          else if (chunk.toString('latin1', 4, 8) === 'ftyp') { this.format = 'mp4'; this.mp4 = new Mp4Reader(this); }
          else this.format = 'other';
        }
        if (this.format === 'mkv') (mkv ||= new MkvReader(this, offset)).push(chunk);
        else if (this.format === 'mp4') this.mp4.push(offset, chunk);
        offset += chunk.length;
      } catch {
        this.format = 'other'; // ficheiro fora do normal: o vídeo continua, sem estas legendas
      }
    };
  }

  read(from = 0) {
    return { ready: this.ready, audio: this.audio, subtitles: this.subtitles, cues: this.cues.slice(from), next: this.cues.length };
  }
}

module.exports = { TrackProbe };
