const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseEngine } = require("../media.js");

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
