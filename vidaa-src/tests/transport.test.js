const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../server/transport.mjs');
const PMT = 0x100;
const AUDIO = 0x102;

function packet(pid, payload) {
  const head = Buffer.from([0x47, 0x40 | (pid >> 8), pid & 0xff, 0x30, 0, 0]);
  const space = 188 - 5 - payload.length;
  head[4] = space;
  return Buffer.concat([head.subarray(0, 5), Buffer.alloc(space, 0xff).fill(0, 0, 1), payload]);
}
const section = (id, body) => Buffer.concat([Buffer.from([0, id, 0xb0, body.length + 4]), body, Buffer.alloc(4)]);
const pat = packet(0, section(0, Buffer.from([0, 1, 0xc1, 0, 0, 0, 1, 0xe0 | (PMT >> 8), PMT & 0xff])));
const pmt = (type, descriptors = []) => packet(PMT, section(2, Buffer.from([0, 1, 0xc1, 0, 0, 0xe1, 0x01, 0xf0, 0,
  0x1b, 0xe1, 0x01, 0xf0, 0, type, 0xe1, AUDIO & 0xff, 0xf0, descriptors.length, ...descriptors])));
const layer2 = Buffer.alloc(144, 0);
layer2.set([0xff, 0xfd, 0x24, 0xc4]); // 48 kbps, 48 kHz
function sound(seconds, data) {
  const stamp = seconds * 90000;
  const time = [0x21 | (Math.floor(stamp / 2 ** 30) << 1), (stamp >> 22) & 0xff, ((stamp >> 14) & 0xfe) | 1, (stamp >> 7) & 0xff, ((stamp << 1) & 0xfe) | 1];
  return packet(AUDIO, Buffer.concat([Buffer.from([0, 0, 1, 0xc0, 0, 0, 0x80, 0x80, 5, ...time]), data]));
}

test('esconde o som MPEG do browser e guarda-o com os tempos certos', async () => {
  const { TransportProbe } = await load();
  const probe = new TransportProbe('a');
  const read = probe.connection();
  const source = Buffer.concat([pat, pmt(0x04), sound(10, layer2), sound(10.024, layer2)]);
  const passed = Buffer.concat([read(Buffer.from(source.subarray(0, 300))), read(Buffer.from(source.subarray(300)))]);
  assert.equal(passed.length, source.length);
  assert.deepEqual(probe.read(), { ready: true, codec: 'mpeg' });
  assert.equal(passed.indexOf(Buffer.from([0x1b, 0xe1, 0x01])) > 0, true); // a imagem fica
  assert.equal(passed.indexOf(Buffer.from([0x04, 0xe1, 0x02])), -1);
  assert.equal(passed.indexOf(Buffer.from([0x7f, 0xe1, 0x02])) > 0, true);
  const frames = probe.frames.dolby.get(1);
  assert.deepEqual(frames.map(frame => Number(frame.time.toFixed(3))), [10, 10.024]);
  assert.deepEqual(frames[0].data, layer2);
});

test('não mexe no som AAC e reconhece o AC-3 pelo descritor', async () => {
  const { TransportProbe } = await load();
  const aac = new TransportProbe('a');
  const source = Buffer.concat([pat, pmt(0x0f)]);
  assert.deepEqual(aac.connection()(Buffer.from(source)), source);
  assert.deepEqual(aac.read(), { ready: true, codec: '' });
  const ac3 = new TransportProbe('b');
  ac3.connection()(Buffer.concat([pat, pmt(0x06, [0x6a, 0])]));
  assert.equal(ac3.read().codec, 'AC3');
});

test('volta a acertar pelo início dos pacotes quando a gravação começa a meio de um', async () => {
  const { TransportProbe } = await load();
  const probe = new TransportProbe('a');
  const source = Buffer.concat([pat, pmt(0x04), sound(1, layer2)]);
  assert.equal(probe.connection()(Buffer.concat([Buffer.alloc(77, 1), source])).length, source.length + 77);
  assert.equal(probe.read().codec, 'mpeg');
});

test('mede as tramas MPEG e Dolby', async () => {
  const { mpegFrame, dolbyFrame } = await load();
  assert.deepEqual(mpegFrame([0xff, 0xfd, 0xe4, 0xc4], 0), { size: 1152, duration: 0.024 });
  assert.equal(mpegFrame([0xff, 0xfd, 0xf4, 0xc4], 0), null);
  assert.deepEqual(dolbyFrame([0x0b, 0x77, 0, 0, 0x1e, 0x40, 0, 0], 0), { size: 1792, duration: 0.032 });
  assert.equal(dolbyFrame([0x0b, 0x77, 0, 0, 0x54, 0x40, 0, 0], 0).size, 834); // 192 kbps a 44,1 kHz
  assert.equal(dolbyFrame([0x0b, 0x77, 0x00, 0xbf, 0x34, 0x86, 0, 0], 0).size, 384);
});
