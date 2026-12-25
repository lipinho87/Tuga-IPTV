(function (root) {
  "use strict";

  // Escolhe quem abre a transmissão. As TVs LG abrem HLS e MPEG-TS no leitor
  // nativo; o simulador (Chromium) não, e precisa de hls.js / mpegts.js.
  function chooseEngine(url, live, support) {
    var path = String(url || "").split(/[?#]/)[0].toLowerCase();
    if (/\.m3u8?$/.test(path)) return !support.nativeHls && support.hlsJs ? "hls" : "native";
    var transport = /\.ts$/.test(path)
      || (live && !/\.(mp4|m4v|mkv|webm|avi|mov|mp3|aac)$/.test(path));
    return transport && !support.nativeTs && support.mpegtsJs ? "mpegts" : "native";
  }

  function detectSupport(video) {
    return {
      nativeHls: !!(video.canPlayType("application/vnd.apple.mpegurl")
        || video.canPlayType("application/x-mpegURL")),
      nativeTs: !!video.canPlayType("video/mp2t"),
      hlsJs: !!(root.Hls && root.Hls.isSupported()),
      mpegtsJs: !!(root.mpegts && root.mpegts.isSupported())
    };
  }

  function close(video) {
    var engine = video.tugaEngine;
    video.tugaEngine = null;
    if (engine) engine.destroy();
    video.pause();
    video.removeAttribute("src");
    while (video.firstChild) video.removeChild(video.firstChild);
    video.load();
  }

  function openHls(video, url, onError) {
    // A CSP da app não permite workers criados a partir de blob:.
    var engine = new root.Hls({ enableWorker: false });
    var recovered = false;
    video.tugaEngine = engine;
    engine.on(root.Hls.Events.ERROR, function (_event, data) {
      if (!data.fatal || video.tugaEngine !== engine) return;
      if (data.type === root.Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
        recovered = true;
        engine.recoverMediaError();
        return;
      }
      onError();
    });
    engine.loadSource(url);
    engine.attachMedia(video);
  }

  function openTransport(video, url, live, onError) {
    var engine = root.mpegts.createPlayer({ type: "mpegts", url: url, isLive: live }, {
      enableWorker: false,
      lazyLoad: !live,
      autoCleanupSourceBuffer: true
    });
    video.tugaEngine = engine;
    engine.on(root.mpegts.Events.ERROR, function () {
      if (video.tugaEngine === engine) onError();
    });
    engine.attachMediaElement(video);
    engine.load();
  }

  function openNative(video, url, type) {
    // O leitor nativo do webOS precisa do tipo MIME declarado num <source>.
    var source = root.document.createElement("source");
    source.src = url;
    if (type) source.type = type;
    video.appendChild(source);
    video.load();
  }

  function open(video, url, options) {
    close(video);
    var engine = chooseEngine(url, options.live, detectSupport(video));
    if (engine === "hls") openHls(video, url, options.onError);
    else if (engine === "mpegts") openTransport(video, url, options.live, options.onError);
    else openNative(video, url, options.type);
    return engine;
  }

  var api = { chooseEngine: chooseEngine, open: open, close: close };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TugaMedia = api;
}(this));
