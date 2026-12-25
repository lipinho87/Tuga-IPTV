const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseM3u,
  classify,
  isHttpUrl,
  xtreamLiveUrls,
  xtreamLiveCandidates,
  videoMimeType
} = require("../playlist.js");

test("parses live channels and preserves group, logo, EPG ID and playlist guide URL", () => {
  const result = parseM3u([
    '#EXTM3U url-tvg="https://guide.example/guide.xml"',
    '#EXTINF:-1 tvg-id="news.pt" tvg-logo="https://img.example/news.png" group-title="Notícias",Canal Notícias',
    "https://stream.example/news.m3u8"
  ].join("\n"));

  assert.equal(result.epgUrl, "https://guide.example/guide.xml");
  assert.deepEqual(result.entries[0], {
    id: "m3u-0",
    name: "Canal Notícias",
    category: "Notícias",
    logo: "https://img.example/news.png",
    epgId: "news.pt",
    url: "https://stream.example/news.m3u8",
    kind: "live"
  });
});

test("classifies common VOD and series entries without treating HLS live streams as VOD", () => {
  assert.equal(classify("Filmes", "https://stream.example/movie/123.mp4"), "movie");
  assert.equal(classify("Séries", "https://stream.example/series/123.mp4"), "series");
  assert.equal(classify("Desporto", "https://stream.example/live/channel.m3u8"), "live");
});

test("rejects empty M3U data and playlists without HTTP stream URLs", () => {
  assert.throws(() => parseM3u(""), /vazia/);
  assert.throws(() => parseM3u("#EXTM3U\n#EXTINF:-1,Local file\nfile:///channel.ts"), /HTTP válidas/);
  assert.equal(isHttpUrl("https://"), false);
  assert.equal(isHttpUrl("https://stream.example/live.m3u8"), true);
});

test("prefers Xtream HLS live streams and provides an encoded TS fallback", () => {
  const urls = xtreamLiveUrls("https://iptv.example/base/", "user name", "p@ss", "42");
  assert.equal(urls.hls, "https://iptv.example/base/live/user%20name/p%40ss/42.m3u8");
  assert.equal(urls.transportStream, "https://iptv.example/base/live/user%20name/p%40ss/42.ts");
  assert.equal(videoMimeType(urls.hls), "application/vnd.apple.mpegurl");
  assert.equal(videoMimeType("https://iptv.example/movie/7.mp4?token=abc"), "video/mp4");
});

test("tries provider direct-source and additional Xtream live URL variants", () => {
  const candidates = xtreamLiveCandidates(
    "https://iptv.example",
    "user",
    "pass",
    21,
    "ts",
    "https://origin.example/channel.m3u8"
  );
  assert.deepEqual(candidates, [
    "https://iptv.example/live/user/pass/21.m3u8",
    "https://origin.example/channel.m3u8",
    "https://iptv.example/live/user/pass/21.ts"
  ]);
});

test("tries HLS first and keeps the Xtream container extension as a fallback", () => {
  const candidates = xtreamLiveCandidates(
    "https://iptv.example/base",
    "user",
    "pass",
    42,
    "ts"
  );
  assert.equal(candidates[0], "https://iptv.example/base/live/user/pass/42.m3u8");
  assert.ok(candidates.includes("https://iptv.example/base/live/user/pass/42.ts"));
});
