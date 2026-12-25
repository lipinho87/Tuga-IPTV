const test = require("node:test");
const assert = require("node:assert/strict");
const {
  chooseEngine, hlsFailure, transportFailure, moreUseful, describeFailure, liveCandidates, mimeType, identifyVideo
} = require("../media.js");

const simulator = { nativeHls: false, nativeTs: false, hlsJs: true, mpegtsJs: true };
const tv = { nativeHls: true, nativeTs: true, hlsJs: true, mpegtsJs: true };

test("uses JavaScript players when the device has no native HLS or MPEG-TS", () => {
  assert.equal(chooseEngine("http://a.example/live/u/p/1.m3u8?t=1", true, simulator), "hls");
  assert.equal(chooseEngine("http://a.example/live/u/p/1.ts", true, simulator), "mpegts");
  assert.equal(chooseEngine("http://a.example/play/a02z", true, simulator), "mpegts");
});

test("keeps the native TV player when it supports the format", () => {
  assert.equal(chooseEngine("http://a.example/1.m3u8", true, tv), "native");
  assert.equal(chooseEngine("http://a.example/1.ts", true, tv), "native");
});

test("plays films natively and falls back to native without JavaScript players", () => {
  assert.equal(chooseEngine("http://a.example/movie/1.mp4", false, simulator), "native");
  assert.equal(chooseEngine("http://a.example/movie/1", false, simulator), "native");
  assert.equal(chooseEngine("http://a.example/1.m3u8", true,
    { nativeHls: false, nativeTs: false, hlsJs: false, mpegtsJs: false }), "native");
});

test("reports the HTTP status sent by the server", () => {
  const hls = hlsFailure({ type: "networkError", details: "manifestLoadError", response: { code: 513 } });
  assert.deepEqual(hls, { kind: "http", status: 513 });
  assert.match(describeFailure(hls), /HTTP 513/);
  assert.match(describeFailure(transportFailure("NetworkError", "HttpStatusCodeInvalid", { code: 403 })), /acesso \(HTTP 403\)/);
});

test("separates connection, codec, format and timeout failures", () => {
  assert.equal(hlsFailure({ type: "networkError", details: "manifestLoadError", response: { code: 0 } }).kind, "network");
  assert.equal(hlsFailure({ type: "networkError", details: "manifestLoadTimeOut" }).kind, "timeout");
  assert.equal(hlsFailure({ type: "networkError", details: "manifestParsingError" }).kind, "format");
  assert.equal(hlsFailure({ type: "mediaError", details: "manifestIncompatibleCodecsError" }).kind, "codec");
  assert.equal(transportFailure("NetworkError", "Exception", { code: -1 }).kind, "network");
  assert.equal(transportFailure("MediaError", "FormatUnsupported").kind, "format");
});

test("keeps the most useful reason across the addresses tried", () => {
  const missing = { kind: "http", status: 404 };
  const refused = { kind: "http", status: 513 };
  assert.equal(moreUseful(null, missing), missing);
  assert.equal(moreUseful(missing, refused), refused);
  assert.equal(moreUseful(refused, missing), refused);
  assert.equal(moreUseful(refused, { kind: "unknown" }), refused);
});

test("tries the other live format only in automatic mode", () => {
  assert.deepEqual(liveCandidates("http://a.example/live/u/p/1.ts?t=1", true),
    ["http://a.example/live/u/p/1.ts?t=1", "http://a.example/live/u/p/1.m3u8?t=1"]);
  assert.deepEqual(liveCandidates("http://a.example/live/u/p/1.m3u8", false), ["http://a.example/live/u/p/1.m3u8"]);
  assert.deepEqual(liveCandidates("http://a.example/play/1", true), ["http://a.example/play/1"]);
});

test("declares the type of the formats the TV player opens", () => {
  assert.equal(mimeType("http://a.example/1.TS?x=1.mp4"), "video/mp2t");
  assert.equal(mimeType("http://a.example/play/1"), "");
});

test("names the container and codecs of a video the player refused", () => {
  const bytes = text => Uint8Array.from(Buffer.from(text, "latin1"));
  const mkv = identifyVideo(bytes("\x1a\x45\xdf\xa3 matroska V_MPEGH/ISO/HEVC A_EAC3 A_EAC3"));
  assert.equal(mkv, "MKV, HEVC, E-AC-3");
  assert.equal(identifyVideo(bytes("\0\0\0\x20ftypisom avc1 mp4a")), "MP4, H.264, AAC");
  assert.equal(identifyVideo(bytes("<html>erro</html>")), "");
  assert.match(describeFailure({ kind: "unsupported", detail: mkv }), /\(MKV, HEVC, E-AC-3\)/);
});
