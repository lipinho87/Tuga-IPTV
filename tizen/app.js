(function(root) {
  "use strict";
  function chooseEngine(url, live, support) {
    var path = String(url || "").split(/[?#]/)[0].toLowerCase();
    if (/\.m3u8?$/.test(path)) return !support.nativeHls && support.hlsJs ? "hls" : "native";
    var transport = /\.ts$/.test(path) || live && !/\.(mp4|m4v|mkv|webm|avi|mov|mp3|aac)$/.test(path);
    return transport && !support.nativeTs && support.mpegtsJs ? "mpegts" : "native";
  }
  function hlsFailure(data) {
    var status = data.response && Number(data.response.code);
    if (status >= 400) return { kind: "http", status };
    if (/codec/i.test(data.details)) return { kind: "codec" };
    if (/timeout/i.test(data.details)) return { kind: "timeout" };
    if (data.details === "manifestParsingError") return { kind: "format" };
    if (data.type === "networkError") return { kind: "network" };
    return { kind: data.type === "mediaError" ? "codec" : "unknown" };
  }
  function transportFailure(type, detail, info) {
    var status = info && Number(info.code);
    if (detail === "HttpStatusCodeInvalid") return { kind: "http", status };
    if (/timeout/i.test(detail)) return { kind: "timeout" };
    if (/codec/i.test(detail)) return { kind: "codec" };
    if (/format/i.test(detail)) return { kind: "format" };
    if (type === "NetworkError") return { kind: "network" };
    return { kind: type === "MediaError" ? "codec" : "unknown" };
  }
  function elementFailure(video) {
    var code = video.error && video.error.code;
    if (code === 2) return { kind: "network" };
    if (code === 3) return { kind: "codec" };
    return { kind: "unknown" };
  }
  function moreUseful(current, next) {
    function rank(failure) {
      if (!failure) return -1;
      if (failure.kind === "http") return failure.status === 404 ? 2 : 5;
      return { unknown: 0, format: 1, timeout: 3, network: 3, codec: 4, unsupported: 4 }[failure.kind];
    }
    return rank(next) > rank(current) ? next : current;
  }
  function describeFailure(failure) {
    var kind = failure && failure.kind;
    if (kind === "http") {
      var status = failure.status;
      if (status === 401 || status === 403) {
        return "O servidor recusou o acesso (HTTP " + status + "). Confirma os dados e a validade da conta.";
      }
      if (status === 404) return "O servidor não encontrou este canal (HTTP 404).";
      if (status === 429) return "Demasiados pedidos ao servidor (HTTP 429). Aguarda um pouco e tenta de novo.";
      if (status >= 500) return "O servidor do fornecedor respondeu com erro (HTTP " + status + ").";
      return "O servidor recusou o pedido (HTTP " + status + ").";
    }
    if (kind === "unsupported") {
      return "O servidor enviou o vídeo, mas este aparelho não o conseguiu abrir (" + failure.detail + ").";
    }
    if (kind === "codec") return "Este aparelho não conseguiu descodificar o vídeo ou o áudio do canal.";
    if (kind === "format") return "O servidor respondeu, mas não enviou um vídeo num formato reconhecido.";
    if (kind === "timeout") return "O canal não começou a tempo. O servidor pode estar lento ou parado.";
    if (kind === "network") return "Não foi possível ligar ao servidor do canal, ou este bloqueou o acesso da app.";
    return "O canal não abriu: formato não suportado ou resposta de erro do servidor.";
  }
  function detectSupport(video) {
    return {
      nativeHls: !!(video.canPlayType("application/vnd.apple.mpegurl") || video.canPlayType("application/x-mpegURL")),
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
    var engine = new root.Hls({ enableWorker: false });
    var recovered = false;
    video.tugaEngine = engine;
    engine.on(root.Hls.Events.ERROR, function(_event, data) {
      if (!data.fatal || video.tugaEngine !== engine) return;
      if (data.type === root.Hls.ErrorTypes.MEDIA_ERROR && !recovered && !/codec/i.test(data.details)) {
        recovered = true;
        engine.recoverMediaError();
        return;
      }
      onError(hlsFailure(data));
    });
    engine.loadSource(url);
    engine.attachMedia(video);
  }
  function openTransport(video, url, live, onError) {
    var engine = root.mpegts.createPlayer({ type: "mpegts", url, isLive: live }, {
      enableWorker: false,
      lazyLoad: !live,
      autoCleanupSourceBuffer: true
    });
    video.tugaEngine = engine;
    engine.on(root.mpegts.Events.ERROR, function(type, detail, info) {
      if (video.tugaEngine === engine) onError(transportFailure(type, detail, info));
    });
    engine.attachMediaElement(video);
    engine.load();
  }
  function identifyVideo(bytes) {
    var text = "";
    for (var i = 0; i < bytes.length; i += 4096) {
      text += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
    }
    var container = text.indexOf("Eß£") === 0 ? "MKV" : text.slice(4, 8) === "ftyp" ? "MP4" : text.slice(0, 4) === "RIFF" ? "AVI" : text.charAt(0) === "G" && text.charAt(188) === "G" ? "MPEG-TS" : "";
    if (!container) return "";
    var codecs = {
      MKV: [
        ["V_MPEGH/ISO/HEVC", "HEVC"],
        ["V_MPEG4/ISO/AVC", "H.264"],
        ["V_AV1", "AV1"],
        ["V_VP9", "VP9"],
        ["A_AAC", "AAC"],
        ["A_AC3", "AC-3"],
        ["A_EAC3", "E-AC-3"],
        ["A_DTS", "DTS"],
        ["A_TRUEHD", "TrueHD"]
      ],
      MP4: [
        ["hvc1", "HEVC"],
        ["hev1", "HEVC"],
        ["dvh1", "Dolby Vision"],
        ["avc1", "H.264"],
        ["av01", "AV1"],
        ["mp4a", "AAC"],
        ["ac-3", "AC-3"],
        ["ec-3", "E-AC-3"],
        ["dtsc", "DTS"]
      ]
    }[container] || [];
    return codecs.reduce(function(names, codec) {
      return text.indexOf(codec[0]) >= 0 && names.indexOf(codec[1]) < 0 ? names.concat(codec[1]) : names;
    }, [container]).join(", ");
  }
  function probe(url) {
    var SIZE = 256 * 1024;
    var controller = api.probing = new root.AbortController();
    var timer = root.setTimeout(function() {
      controller.abort();
    }, 1e4);
    var bytes = new Uint8Array(SIZE);
    var length = 0;
    function read(reader) {
      return reader.read().then(function(part) {
        if (part.done) return;
        var value = part.value.subarray(0, SIZE - length);
        bytes.set(value, length);
        length += value.length;
        if (length < SIZE) return read(reader);
      });
    }
    return root.fetch(url, { headers: { Range: "bytes=0-" + (SIZE - 1) }, signal: controller.signal }).then(function(response) {
      if (!response.ok) return { kind: "http", status: response.status };
      return read(response.body.getReader()).catch(function() {
      }).then(function() {
        if (!length) return { kind: "network" };
        var detail = identifyVideo(bytes.subarray(0, length));
        return detail ? { kind: "unsupported", detail } : { kind: "format" };
      });
    }, function() {
      return { kind: controller.signal.aborted ? "timeout" : "network" };
    }).then(function(failure) {
      root.clearTimeout(timer);
      controller.abort();
      return failure;
    });
  }
  function mimeType(url) {
    var path = String(url || "").split(/[?#]/)[0].toLowerCase();
    return {
      m3u8: "application/x-mpegURL",
      m3u: "application/x-mpegURL",
      ts: "video/mp2t",
      mp4: "video/mp4",
      m4v: "video/mp4",
      mkv: "video/x-matroska"
    }[path.slice(path.lastIndexOf(".") + 1)] || "";
  }
  function liveCandidates(url, alternate) {
    var other = String(url).replace(/\.(ts|m3u8)(?=[?#]|$)/i, function(_match, extension) {
      return extension.toLowerCase() === "ts" ? ".m3u8" : ".ts";
    });
    return alternate && other !== url ? [url, other] : [url];
  }
  function openNative(video, url, type) {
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
  var api = {
    chooseEngine,
    mimeType,
    liveCandidates,
    open,
    close,
    hlsFailure,
    transportFailure,
    elementFailure,
    moreUseful,
    describeFailure,
    identifyVideo,
    probe
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TugaMedia = api;
})(this);
;
(function(root) {
  "use strict";
  function nextIndex(rects, current, direction) {
    var from = rects[current];
    var horizontal = direction === "left" || direction === "right";
    var forward = direction === "right" || direction === "down";
    var start = horizontal ? "left" : "top";
    var end = horizontal ? "right" : "bottom";
    var sideStart = horizontal ? "top" : "left";
    var sideEnd = horizontal ? "bottom" : "right";
    var best = -1;
    var bestScore = Infinity;
    if (!from) return -1;
    rects.forEach(function(rect, index) {
      if (index === current) return;
      var distance = forward ? rect[start] - from[end] : from[start] - rect[end];
      if (distance < -1) return;
      var gap = Math.max(0, rect[sideStart] - from[sideEnd], from[sideStart] - rect[sideEnd]);
      var offset = Math.abs(rect[sideStart] + rect[sideEnd] - (from[sideStart] + from[sideEnd])) / 2;
      var score = distance + gap * 3 + offset * 0.1;
      if (score < bestScore) {
        bestScore = score;
        best = index;
      }
    });
    return best;
  }
  var api = { nextIndex };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TugaNavigation = api;
})(this);
;
((root) => {
  const OFFLINE_GRACE_MS = 72 * 60 * 60 * 1e3;
  const CLOCK_SKEW_MS = 5 * 60 * 1e3;
  const bytesFrom = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
  async function stableDeviceId(tvId) {
    const text = new TextEncoder().encode(`tugaiptv-device-id-v1:${tvId.toLowerCase()}`);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", text)).slice(0, 16);
    hash[6] = hash[6] & 15 | 64;
    hash[8] = hash[8] & 63 | 128;
    return [...hash].map((value) => value.toString(16).padStart(2, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  }
  async function readEnvelope(envelope, deviceId, publicKey) {
    if (!envelope || !envelope.payload || !envelope.signature) throw new Error("A resposta de licença não tem assinatura.");
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const key = await crypto.subtle.importKey("spki", bytesFrom(publicKey), algorithm, false, ["verify"]);
    const payload = bytesFrom(envelope.payload);
    if (!await crypto.subtle.verify(algorithm, key, bytesFrom(envelope.signature), payload)) {
      throw new Error("A assinatura da resposta de licença não é válida.");
    }
    const license = JSON.parse(new TextDecoder().decode(payload));
    if (String(license.device_id).toLowerCase() !== deviceId) throw new Error("A resposta de licença pertence a outro dispositivo.");
    if (license.status !== "active" && license.status !== "inactive") throw new Error("O servidor devolveu um estado de licença inválido.");
    return license;
  }
  function createLicenseClient({ publicKey, store, tvId, post }) {
    let deviceIdPromise;
    async function loadDeviceId() {
      const saved = store.read().deviceId;
      if (saved) return saved;
      const id = await tvId().catch(() => "");
      const deviceId = id ? await stableDeviceId(id) : crypto.randomUUID();
      store.write({ deviceId });
      return deviceId;
    }
    const getDeviceId = () => deviceIdPromise || (deviceIdPromise = loadDeviceId());
    const result = (deviceId, license, offline, error = "") => {
      const expiresAt = Number(license == null ? void 0 : license.expires_at) || 0;
      const expired = expiresAt > 0 && expiresAt <= Date.now();
      return {
        deviceId,
        offline,
        error,
        expiresAt,
        status: !license ? "" : expired ? "inactive" : license.status,
        trial: Boolean(license == null ? void 0 : license.trial)
      };
    };
    async function request(route, base, body) {
      const url = new URL(base + route);
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
        throw new Error("A verificação da licença exige uma ligação HTTPS.");
      }
      const deviceId = await getDeviceId();
      const envelope = await post(url.href, { device_id: deviceId, ...body });
      const license = await readEnvelope(envelope, deviceId, publicKey);
      store.write({ envelope });
      return result(deviceId, license, false);
    }
    return {
      async check({ base, mac, key }) {
        try {
          return await request("/api/device/check", base, { legacy_mac: mac, legacy_key: key });
        } catch (error) {
          const deviceId = await getDeviceId();
          try {
            const license = await readEnvelope(store.read().envelope, deviceId, publicKey);
            const age = Date.now() - Number(license.server_time);
            if (age <= OFFLINE_GRACE_MS && age >= -CLOCK_SKEW_MS) return result(deviceId, license, true);
          } catch {
          }
          return result(deviceId, null, false, error.message);
        }
      },
      async activate({ base, code }) {
        try {
          return await request("/api/device/activate", base, { activation_code: String(code || "").trim() });
        } catch (error) {
          return result(await getDeviceId(), null, false, error.message);
        }
      }
    };
  }
  const api = { createLicenseClient, readEnvelope, stableDeviceId };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TugaLicense = api;
})(this);
;
(() => {
  const define = (target, name, value) => {
    if (!target[name]) Object.defineProperty(target, name, { value, configurable: true, writable: true });
  };
  define(String.prototype, "replaceAll", function replaceAll(search, replacement) {
    return this.split(search).join(replacement);
  });
  define(Array.prototype, "flat", function flat() {
    return [].concat(...this);
  });
  define(Element.prototype, "replaceChildren", function replaceChildren(...nodes) {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.append(...nodes);
  });
  define(crypto, "randomUUID", () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = bytes[6] & 15 | 64;
    bytes[8] = bytes[8] & 63 | 128;
    return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  });
  const probe = document.createElement("div");
  probe.style.cssText = "display:flex;flex-direction:column;row-gap:1px;position:absolute";
  probe.append(document.createElement("div"), document.createElement("div"));
  document.documentElement.append(probe);
  if (probe.scrollHeight !== 1) document.documentElement.classList.add("no-flex-gap");
  probe.remove();
})();
;
((root) => {
  const SEEK_TIMEOUT_MS = 15e3;
  function parseInfo(text) {
    try {
      return JSON.parse(text) || {};
    } catch {
    }
    const info = {};
    String(text || "").replace(/"?(\w+)"?\s*:\s*"([^"]*)"/g, (_match, name, value) => {
      info[name] = value;
    });
    return info;
  }
  const subtitleText = (text) => String(text || "").replace(/<br\s*\/?>|\\n/gi, "\n").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
  function failureFrom(name, status, started) {
    if (status >= 400) return { kind: "http", status };
    if (/NOT_SUPPORTED_F/.test(name)) return { kind: "codec" };
    if (!started) return { kind: "unknown" };
    if (/CONNECTION|NO_SUCH_FILE/.test(name)) return { kind: "network" };
    return { kind: "unknown" };
  }
  function chooseBitrate(list) {
    const rates = (String(list || "").match(/\d+/g) || []).map(Number).filter((rate) => rate > 0).sort((a, b) => a - b);
    if (new Set(rates).size < 2) return 0;
    const limit = rates[rates.length - 1] < 1e5 ? 6e3 : 6e6;
    return rates.filter((rate) => rate <= limit).pop() || rates[0];
  }
  function createGate(avplay, afterPaint) {
    let pending = false;
    let turn = 0;
    function flush() {
      turn += 1;
      if (!pending) return;
      pending = false;
      try {
        if (avplay.getState() === "IDLE") avplay.stop();
      } catch {
      }
      try {
        avplay.close();
      } catch {
      }
    }
    return {
      flush,
      release() {
        pending = true;
        const own = ++turn;
        afterPaint(() => {
          if (own === turn) flush();
        });
      },
      hold() {
        turn += 1;
      }
      // outro canal vai abrir já a seguir e trata do fecho
    };
  }
  function createAvPlayer(avplay, { emit, onSubtitle, place, gate = createGate(avplay, (action) => action()) }) {
    let attempt = 0;
    let source = null;
    let ready = false;
    let started = false;
    let ended = false;
    let failure = null;
    let wantPlay = false;
    let position = 0;
    let length = 0;
    let seeking = false;
    let nextSeek = null;
    let seekTimer = 0;
    let httpStatus = 0;
    let size = { width: 0, height: 0 };
    let subtitle = null;
    let audio = null;
    let tracksReady = false;
    let suspended = "";
    const attemptTo = (action) => {
      try {
        return action();
      } catch {
        return void 0;
      }
    };
    const stateName = () => attemptTo(() => avplay.getState()) || "NONE";
    function shutDown() {
      attempt += 1;
      clearTimeout(seekTimer);
      gate.release();
      ready = started = seeking = tracksReady = false;
      nextSeek = subtitle = audio = null;
      httpStatus = 0;
      size = { width: 0, height: 0 };
      onSubtitle("", 0);
    }
    function close() {
      if (!source) return;
      shutDown();
      source = failure = null;
      wantPlay = ended = false;
      position = length = 0;
      suspended = "";
    }
    function pinQuality() {
      if (source.bitrate !== void 0) return false;
      const video = streams("VIDEO", "getCurrentStreamInfo")[0];
      if (!video || !/hevc|hvc1|hev1|h\.?265/i.test(video.extra_info)) return false;
      const bitrate = chooseBitrate(attemptTo(() => avplay.getStreamingProperty("AVAILABLE_BITRATE")));
      if (!bitrate) return false;
      source.bitrate = bitrate;
      reopen();
      return true;
    }
    function reopen() {
      const from = position;
      shutDown();
      start(from);
    }
    function fail(name) {
      if (failure) return;
      if (source.bitrate && !started) {
        source.bitrate = 0;
        reopen();
        return;
      }
      failure = failureFrom(name, httpStatus, started);
      wantPlay = false;
      emit("pause");
      source.onError(failure);
    }
    function readSize() {
      const video = (attemptTo(() => avplay.getCurrentStreamInfo()) || []).find((stream) => stream.type === "VIDEO");
      const info = video ? parseInfo(video.extra_info) : {};
      const [width, height] = [Number(info.Width) || 0, Number(info.Height) || 0];
      if (!height || width === size.width && height === size.height) return;
      size = { width, height };
      emit("loadedmetadata");
    }
    const streams = (type, getter = "getTotalTrackInfo") => (ready ? attemptTo(() => avplay[getter]()) || [] : []).filter((stream) => stream.type === type);
    function showSubtitle(index) {
      subtitle = index;
      onSubtitle("", 0);
      if (index !== null) attemptTo(() => avplay.setSelectTrack("TEXT", index));
      attemptTo(() => avplay.setSilentSubtitle(index === null));
    }
    function chooseSubtitle() {
      tracksReady = true;
      const wanted = streams("TEXT").find(({ extra_info: info }) => source.languages.includes(String(parseInfo(info).track_lang || "").trim().toLowerCase()));
      showSubtitle(wanted ? wanted.index : null);
    }
    function sync() {
      if (!ready || seeking || failure || suspended) return;
      const current = stateName();
      if (wantPlay && (current === "READY" || current === "PAUSED")) avplay.play();
      else if (!wantPlay && current === "PLAYING") avplay.pause();
    }
    function runSeek() {
      if (!ready || seeking || nextSeek === null) return;
      const target = nextSeek;
      const own = attempt;
      let finished = false;
      nextSeek = null;
      seeking = true;
      const done = () => {
        if (finished || own !== attempt) return;
        finished = true;
        clearTimeout(seekTimer);
        seeking = false;
        if (nextSeek !== null) runSeek();
        else attemptTo(sync);
      };
      seekTimer = setTimeout(done, SEEK_TIMEOUT_MS);
      try {
        avplay.seekTo(Math.round(target * 1e3), done, done);
      } catch {
        done();
      }
    }
    function start(from = 0) {
      const own = ++attempt;
      const mine = (action) => (...values) => {
        if (own === attempt) action(...values);
      };
      failure = null;
      ended = false;
      position = from;
      nextSeek = from > 0 ? from : null;
      try {
        gate.flush();
        avplay.open(source.url);
        avplay.setListener({
          onbufferingstart() {
          },
          onbufferingprogress() {
          },
          onbufferingcomplete() {
          },
          ondrmevent() {
          },
          oncurrentplaytime: mine((milliseconds) => {
            if (!started) return;
            if (!seeking && nextSeek === null) position = milliseconds / 1e3;
            if (!tracksReady && !seeking) chooseSubtitle();
            if (!size.height) readSize();
            emit("timeupdate");
            emit("progress");
          }),
          onevent: mine((name, data) => {
            var _a;
            if (name === "PLAYER_MSG_HTTP_ERROR_CODE") httpStatus = Number((_a = /\b[45]\d\d\b/.exec(String(data))) == null ? void 0 : _a[0]) || 0;
            if (name === "PLAYER_MSG_RESOLUTION_CHANGED") readSize();
          }),
          onerror: mine((name) => fail(String(name))),
          onsubtitlechange: mine((duration2, text) => {
            if (subtitle !== null) onSubtitle(subtitleText(text), Number(duration2) || 0);
          }),
          onstreamcompleted: mine(() => {
            if (source.broadcast) {
              fail("PLAYER_ERROR_CONNECTION_FAILED");
              return;
            }
            const end = duration() || position;
            shutDown();
            ended = true;
            wantPlay = false;
            position = end;
            emit("timeupdate");
            emit("pause");
            emit("ended");
          })
        });
        attemptTo(() => avplay.setDisplayMethod("PLAYER_DISPLAY_MODE_LETTER_BOX"));
        if (source.bitrate) attemptTo(() => avplay.setStreamingProperty("ADAPTIVE_INFO", `BITRATES=${source.bitrate}`));
        if (source.userAgent) attemptTo(() => avplay.setStreamingProperty("USER_AGENT", source.userAgent));
        place();
        avplay.prepareAsync(mine(() => {
          ready = true;
          if (pinQuality()) return;
          readSize();
          try {
            if (nextSeek !== null) runSeek();
            else sync();
          } catch (error) {
            fail(error.name);
            return;
          }
          started = true;
          emit("loadeddata");
        }), mine((error) => fail(`${error == null ? void 0 : error.name} ${error == null ? void 0 : error.message}`)));
      } catch (error) {
        setTimeout(mine(() => fail(`${error.name} ${error.message}`)), 0);
      }
    }
    function open(url, options) {
      if (source) shutDown();
      source = { broadcast: false, userAgent: "", languages: [], ...options, url };
      wantPlay = false;
      length = 0;
      suspended = "";
      start();
    }
    function duration() {
      if (ready && !source.broadcast) length = (Number(attemptTo(() => avplay.getDuration())) || 0) / 1e3;
      return length;
    }
    function play() {
      if (!source || failure) return;
      wantPlay = true;
      if (ended) start();
      else sync();
      emit("play");
    }
    function pause() {
      if (!source) return;
      wantPlay = false;
      attemptTo(sync);
      emit("pause");
    }
    function seek(seconds) {
      if (!source || source.broadcast || failure) return;
      position = Math.max(0, seconds);
      if (ended) {
        start(position);
        emit("timeupdate");
        return;
      }
      nextSeek = position;
      runSeek();
      emit("timeupdate");
    }
    function suspend() {
      if (!source || ended || failure || suspended) return;
      if (!source.broadcast && ready && !seeking && attemptTo(() => {
        avplay.suspend();
        return true;
      })) {
        suspended = "paused";
        return;
      }
      const resumeAt = position;
      shutDown();
      gate.flush();
      position = resumeAt;
      suspended = "closed";
    }
    function resume() {
      const mode = suspended;
      suspended = "";
      if (!mode) return;
      if (mode === "paused" && attemptTo(() => {
        avplay.restore();
        return true;
      })) {
        attemptTo(sync);
        return;
      }
      if (mode === "paused") {
        const resumeAt = position;
        shutDown();
        position = resumeAt;
      }
      start(source.broadcast ? 0 : position);
    }
    return {
      open,
      close,
      play,
      pause,
      seek,
      suspend,
      resume,
      duration,
      canMove: () => Boolean(source) && !seeking && !suspended && !ended && stateName() !== "NONE",
      canSeek: () => duration() > 0,
      paused: () => !wantPlay,
      ended: () => ended,
      started: () => started,
      ready: () => ready || ended,
      failure: () => failure,
      position: () => position,
      size: () => size,
      audioTracks() {
        var _a;
        const current = audio === null ? (_a = streams("AUDIO", "getCurrentStreamInfo")[0]) == null ? void 0 : _a.index : audio;
        return streams("AUDIO").map(({ index, extra_info: extra }) => ({ index, language: (parseInfo(extra).language || "").trim(), selected: index === current }));
      },
      selectAudio(index) {
        audio = index;
        attemptTo(() => avplay.setSelectTrack("AUDIO", index));
      },
      subtitleTracks: () => streams("TEXT").map(({ index, extra_info: extra }) => ({ index, language: (parseInfo(extra).track_lang || "").trim(), selected: index === subtitle })),
      showSubtitle
    };
  }
  const api = { chooseBitrate, createAvPlayer, createGate, parseInfo, subtitleText, failureFrom };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TugaAvPlay = api;
})(this);
;
const TUGA_VERSION = "0.1.6";
const LICENSE_PUBLIC_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsPfgUyyad8D5fUEMQmAJFr93MEVgQqknjkNX7aEExZDW5zP/KfzuMmtXy7gwrHwlVGTpMUtO3Gr2EyuCGYgh40SuepeqI+wx7w+nQmV4j4F7CxbGHHRBQg05p5dhefkCiHJ3kZxCgKZikmYRPo3vi1bSQW6WROYR31mFH+FjUkvX3HCBCS0qYPfuodp3xyzm6cRNDK+ojWZ2fvTmtXQrkDP2AngMgHmn9auHm/oYrTpcpBjbVObR/sR9kPMdGrMqY28+8RPejQn8/aaOwr0Eb29xE+W9bYMbLxr+rzDaZfOvdBNkhJ2fGl/qm3NOx16qSHQ03c8ECcy7+SNPw06r5wIDAQAB";
(() => {
  const SETTINGS_KEY = "tugaiptv.tizen.v1";
  const OLD_SETTINGS_KEY = "tugaiptv.webos.v1";
  const LICENSE_KEY = "tugaiptv.tizen.license";
  const CATALOG_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1e3;
  const RELEASES = "https://api.github.com/repos/lipinho87/Tuga-IPTV/releases?per_page=100";
  const downloadListeners = [];
  const readJson = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key) || "null");
    } catch {
      return null;
    }
  };
  async function readSettings() {
    const saved = readJson(SETTINGS_KEY);
    if (saved) return saved;
    const old = readJson(OLD_SETTINGS_KEY);
    if (!old || !Array.isArray(old.playlists)) return {};
    const settings = migrateSettings(old);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    indexedDB.deleteDatabase("tugaiptv-webos");
    return settings;
  }
  function migrateSettings(old) {
    var _a;
    const playlists = old.playlists.map(({ id, name, type, url, server, username, password }) => ({ id, name, type, url, server, username, password, source: "local" }));
    const favorites = [];
    for (const favorite of old.favorites || []) {
      const playlist = playlists.find((item) => item.type === "xtream" && String(favorite).startsWith(`${item.id}-`));
      const match = playlist && /^(live|movie|series)-(.+)$/.exec(favorite.slice(playlist.id.length + 1));
      if (match) favorites.push(match[1] === "live" ? match[2] : `${match[1]}:${match[2]}`);
    }
    return { playlists, activeId: old.activeId || ((_a = playlists[0]) == null ? void 0 : _a.id) || "", favorites };
  }
  let database;
  const openDatabase = () => database || (database = new Promise((resolve, reject) => {
    const request2 = indexedDB.open("tugaiptv-catalogs", 1);
    request2.onupgradeneeded = () => request2.result.createObjectStore("catalogs");
    request2.onsuccess = () => resolve(request2.result);
    request2.onerror = () => reject(request2.error);
  }));
  async function catalogStore(mode, action) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("catalogs", mode);
      const request2 = action(transaction.objectStore("catalogs"));
      transaction.oncomplete = () => resolve(request2.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }
  const catalogKeyFor = (source, kind) => `${source}
${kind}`;
  const pruneCatalogs = () => catalogStore("readwrite", (store) => {
    const request2 = store.openCursor();
    request2.onsuccess = () => {
      const cursor = request2.result;
      if (!cursor) return;
      if (Date.now() - cursor.value.savedAt > CATALOG_MAX_AGE_MS) cursor.delete();
      cursor.continue();
    };
    return request2;
  });
  async function readBody(response, progressId) {
    if (!progressId || !response.body) return new Uint8Array(await response.arrayBuffer());
    const total = response.headers.get("content-encoding") ? 0 : Number(response.headers.get("content-length")) || 0;
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    let last = 0;
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (Date.now() - last < 150) continue;
      last = Date.now();
      downloadListeners.forEach((listener) => listener({ id: progressId, received, total }));
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }
  async function gunzip(body) {
    if (typeof DecompressionStream === "undefined") throw new Error("Esta TV não consegue abrir ficheiros EPG comprimidos (.gz).");
    const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function request(address, { method = "GET", headers = {}, body, timeout = 45e3, progressId = "" } = {}) {
    if (!/^https?:\/\//i.test(address)) throw new Error("Só são aceites endereços HTTP ou HTTPS.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeout, 18e4));
    try {
      const response = await fetch(address, { method, headers, body, signal: controller.signal, redirect: "follow" });
      let data = await readBody(response, progressId);
      if (data[0] === 31 && data[1] === 139) data = await gunzip(data);
      return { status: response.status, ok: response.ok, text: new TextDecoder().decode(data) };
    } finally {
      clearTimeout(timer);
    }
  }
  const tvId = async () => webapis.productinfo.getDuid() || "";
  async function openExternal(address) {
    if (!/^https?:\/\//i.test(address)) return;
    try {
      await new Promise((resolve, reject) => {
        const view = new tizen.ApplicationControl("http://tizen.org/appcontrol/operation/view", address);
        tizen.application.launchAppControl(view, "org.tizen.browser", resolve, reject);
      });
    } catch {
      showMessage("Abrir no browser", `Abre este endereço no telemóvel ou no computador:

${address}`);
    }
  }
  const license = TugaLicense.createLicenseClient({
    publicKey: LICENSE_PUBLIC_KEY,
    store: {
      read: () => readJson(LICENSE_KEY) || {},
      write: (changes) => localStorage.setItem(LICENSE_KEY, JSON.stringify({ ...readJson(LICENSE_KEY), ...changes }))
    },
    tvId,
    async post(url, body) {
      let response;
      try {
        response = await request(url, { method: "POST", timeout: 2e4, headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(body) });
      } catch {
        throw new Error("Não foi possível contactar o serviço para verificar a licença. Confirma a ligação à Internet.");
      }
      let data = {};
      try {
        data = JSON.parse(response.text);
      } catch {
      }
      if (!response.ok) throw new Error(data.error || `O servidor recusou a verificação (HTTP ${response.status}).`);
      return data;
    }
  });
  const newer = (first, second) => {
    const [left, right] = [first, second].map((version) => version.split(".").map(Number));
    const index = left.findIndex((value, position) => value !== right[position]);
    return index >= 0 && left[index] > right[index];
  };
  async function checkUpdate() {
    var _a;
    let response;
    try {
      response = await request(RELEASES, { timeout: 2e4 });
    } catch {
      return { error: "Não foi possível verificar atualizações." };
    }
    if (!response.ok) return { error: `O GitHub respondeu com o erro HTTP ${response.status}.` };
    let best = null;
    let releases = [];
    try {
      releases = JSON.parse(response.text);
    } catch {
      return { error: "O GitHub devolveu dados inválidos." };
    }
    for (const release of releases) {
      const version = (_a = /^tizen-v(\d+\.\d+\.\d+)$/.exec(release.tag_name)) == null ? void 0 : _a[1];
      if (!version || release.draft || release.prerelease || !newer(version, (best == null ? void 0 : best.version) || TUGA_VERSION)) continue;
      best = { version, title: release.name || `TugaIPTV ${version}`, notes: (release.body || "").trim() };
    }
    return { update: best };
  }
  window.tuga = {
    readSettings,
    writeSettings: async (value) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(value));
      return true;
    },
    request,
    onDownload: (listener) => downloadListeners.push(listener),
    readTracks: async () => null,
    // as faixas são lidas pelo próprio leitor da TV
    checkUpdate,
    installUpdate: async () => ({ error: "A TV não deixa a aplicação atualizar-se sozinha. Instala o novo ficheiro .wgt a partir do computador." }),
    onUpdateProgress: () => {
    },
    openExternal,
    checkLicense: (options) => license.check(options),
    activateLicense: (options) => license.activate(options),
    version: async () => TUGA_VERSION,
    readCatalog: (source, kind) => catalogStore("readonly", (store) => store.get(catalogKeyFor(source, kind))).then((saved) => saved || null, () => null),
    writeCatalog: (source, kind, text) => catalogStore("readwrite", (store) => store.put({ text, savedAt: Date.now() }, catalogKeyFor(source, kind)))
  };
  pruneCatalogs().catch(() => {
  });
})();
;
const ENGLISH = {
  "Definições": "Settings",
  "Listas de reprodução": "Playlists",
  "Conta e dispositivo": "Account and device",
  "Atualizar agora": "Update now",
  "Formato de transmissão": "Stream format",
  "TV ao vivo": "Live TV",
  "Versão da aplicação": "App version",
  "Ajuda e FAQ": "Help and FAQ",
  "Idioma": "Language",
  "Idioma da aplicação": "App language",
  "Automático (recomendado)": "Automatic (recommended)",
  "Escolhe como a aplicação pede o vídeo aos canais.\nAutomático mantém o endereço original da lista.": "Choose how the app requests channel video.\nAutomatic keeps the playlist's original address.",
  "Sincronização": "Sync",
  "Atualizações": "Updates",
  "Já tens a versão ": "You already have version ",
  "Nova versão disponível": "New version available",
  "A verificar atualizações…": "Checking for updates…",
  "Transferir e instalar": "Download and install",
  "Cancelar": "Cancel",
  "Sair": "Exit",
  "Desejas sair da aplicação?": "Do you want to exit the app?",
  "Sim": "Yes",
  "Não": "No",
  "Notificações": "Notifications",
  "Sem notificações.": "No notifications.",
  "Atualizar": "Update",
  "Limpar notificações": "Clear notifications",
  "Instalação completa": "Installation complete",
  "A versão ": "Version ",
  " foi instalada com sucesso.": " was installed successfully.",
  "Versão ": "Version ",
  "Nova versão disponível: ": "New version available: ",
  "Ver atualizações": "View updates",
  "Ativação do dispositivo": "Device activation",
  "Trial gratuito de 10 dias; depois, 4,99 €/mês. Copia o ID ou introduz um código de ativação.": "10-day free trial; then €4.99/month. Copy the ID or enter an activation code.",
  "Ativar com código": "Activate with code",
  "Verificar licença": "Check license",
  "Dispositivo ativado.": "Device activated.",
  "Para assinar no portal: MAC ": "To subscribe on the portal: MAC ",
  "Abrir portal": "Open portal",
  "Adiciona a tua primeira lista": "Add your first playlist",
  "Acede ao website de gestão e introduz os dados abaixo para associares a tua lista.": "Open the management website and enter the details below to link your playlist.",
  "Endereço MAC": "MAC address",
  "Chave do dispositivo": "Device key",
  "Continuar": "Continue",
  "Recarregar": "Reload",
  "Abrir website de gestão": "Open management website",
  "Configurar website": "Configure website",
  "＋  Adicionar lista pela aplicação": "＋  Add playlist in the app",
  "↻  Atualizar": "↻  Refresh",
  "＋  Adicionar lista": "＋  Add playlist",
  "A sincronizar…": "Syncing…",
  "Listas do portal atualizadas.": "Portal playlists updated.",
  "Usar": "Use",
  "Ativa": "Active",
  "URL M3U": "M3U URL",
  "Que tipo de lista queres adicionar?": "What type of playlist do you want to add?",
  "Ainda não tens listas. Toca em ‘Adicionar lista’ para começar.": "You don't have any playlists yet. Tap ‘Add playlist’ to get started.",
  "Formato: ": "Format: ",
  ". Aplica-se ao próximo canal.": ". Applies to the next channel.",
  "Escolhe o idioma da aplicação. A alteração aplica-se aos ecrãs da app.": "Choose the app language. The change applies to the app screens.",
  "Lista de reprodução atual: ": "Current playlist: ",
  "Nenhuma lista selecionada": "No playlist selected",
  "Filmes": "Movies",
  "Série": "Series",
  "Séries": "Series",
  "Favoritos": "Favorites",
  "Catch Up": "Catch-up",
  "Pesquisar": "Search",
  "Todos": "All",
  "Todas": "All",
  "Voltar": "Back",
  "Adiciona a tua lista ou toca Atualizar para importar uma lista guardada no portal. As listas existentes mantêm-se quando atualizas a app.": "Add your playlist or tap Refresh to import one saved in the portal. Existing playlists are kept when you update the app.",
  "Editar": "Edit",
  "Remover": "Remove",
  "Remover lista": "Remove playlist",
  "Queres remover esta lista deste dispositivo?": "Remove this playlist from this device?",
  "Adicionar lista de reprodução": "Add playlist",
  "Editar lista de reprodução": "Edit playlist",
  "Nome da lista": "Playlist name",
  "Ex.: A minha lista": "E.g. My playlist",
  "Endereço do servidor": "Server address",
  "https://servidor:porta": "https://server:port",
  "https://servidor/lista.m3u": "https://server/playlist.m3u",
  "Utilizador": "Username",
  "Utilizador Xtream": "Xtream username",
  "Palavra-passe": "Password",
  "Palavra-passe Xtream": "Xtream password",
  "Guardar alterações": "Save changes",
  "As alterações serão sincronizadas com o serviço TugaIPTV.": "Changes will be synced with the TugaIPTV service.",
  "Os dados são guardados localmente neste dispositivo.": "Data is stored locally on this device.",
  "Escreve um nome para a lista": "Enter a name for the playlist",
  "Introduz um endereço HTTP ou HTTPS válido": "Enter a valid HTTP or HTTPS address",
  "O servidor deve começar por http:// ou https://": "The server must start with http:// or https://",
  "Introduz o utilizador": "Enter the username",
  "Introduz a palavra-passe": "Enter the password",
  "A lista já não existe neste dispositivo.": "This playlist no longer exists on this device.",
  "Lista atualizada.": "Playlist updated.",
  "Lista guardada; a carregar canais, filmes e séries…": "Playlist saved; loading channels, movies and series…",
  "Lista ativa: ": "Active playlist: ",
  "A preparar a lista…": "Preparing the playlist…",
  "A carregar canais de TV ao vivo…": "Loading live TV channels…",
  "A carregar filmes…": "Loading movies…",
  "A carregar séries…": "Loading series…",
  "Na primeira carga, o catálogo completo pode demorar alguns minutos.": "The first time, loading the full catalogue can take a few minutes.",
  "Mais tarde": "Later",
  "Melhorias e correções.": "Improvements and fixes.",
  "A nova versão ainda não tem um instalador disponível.": "The new version does not have an installer available yet.",
  "Não foi possível verificar atualizações.": "Could not check for updates.",
  "Não foi possível descarregar a atualização.": "Could not download the update.",
  "Não há espaço livre suficiente no disco para a atualização.": "There is not enough free disk space for the update.",
  "Não foi possível abrir o instalador.": "Could not open the installer.",
  "A descarregar a versão ": "Downloading version ",
  "O GitHub respondeu com o erro HTTP ": "GitHub responded with HTTP error ",
  "Fechar": "Close",
  "Guardar": "Save",
  "Todo": "All",
  "Ordenar por nome  ⌄": "Sort by name  ⌄",
  "Ordenar por número  ⌄": "Sort by number  ⌄",
  "Carregar mais títulos  ·  ": "Load more titles  ·  ",
  "Ainda não tens conteúdos nesta lista.": "There is no content in this playlist yet.",
  "‹  Voltar": "‹  Back",
  "Ainda não há detalhes de conteúdo carregados.": "No content details are loaded yet.",
  "TEMPORADA": "SEASON",
  "EPISÓDIO": "EPISODE",
  "A carregar temporadas e episódios…": "Loading seasons and episodes…",
  "Não foi possível carregar episódios.": "Could not load episodes.",
  "Esta série não tem episódios disponíveis.": "This series has no episodes available.",
  "Guia de programação": "TV guide",
  "A carregar mais canais…  ": "Loading more channels…  ",
  "A carregar pré-visualização…": "Loading preview…",
  "A carregar programação…": "Loading programme guide…",
  "Atualizar EPG": "Refresh EPG",
  "Pesquisar categoria": "Search categories",
  "Pesquisar canais": "Search channels",
  "Pesquisar filmes": "Search movies",
  "Pesquisar série": "Search series",
  "A lista está vazia.": "The playlist is empty.",
  "Nenhum canal encontrado.": "No channels found.",
  "Sem informação de programação": "No programme information",
  "Qualidade indisponível": "Quality unavailable",
  "AO VIVO": "LIVE",
  "A carregar…": "Loading…",
  "A reproduzir": "Playing",
  "Continuar a ver": "Continue watching",
  "Recentemente vistos": "Recently viewed",
  "Favorito": "Favorites",
  "Filme": "Movie",
  "Retomar para assistir": "Continue watching",
  "Visualizado recentemente": "Recently viewed",
  "A carregar o catálogo…": "Loading catalogue…",
  "Não há títulos nesta categoria da lista ativa.": "There are no titles in this category.",
  "Reproduzir": "Play",
  "Nos favoritos": "In favorites",
  "Detalhes deste conteúdo indisponíveis.": "Details are not available for this title.",
  "Não há trailer disponível para este título.": "No trailer is available for this title.",
  "Reprodução": "Playback",
  "Especiais": "Specials",
  "Programas anteriores": "Past programmes",
  "A carregar canais com programas anteriores…": "Loading channels with past programmes…",
  "Seleciona um canal para ver os programas que já deram.": "Select a channel to see past programmes.",
  "Não há canais nesta categoria.": "There are no channels in this category.",
  "A carregar a programação…": "Loading programme guide…",
  "Não há programas anteriores disponíveis para este canal.": "No past programmes are available for this channel.",
  "Programas guardados: ": "Saved programmes: ",
  "A minha coleção": "My collection",
  "Histórico": "History",
  "Ainda não tens favoritos. Adiciona canais no ecrã TV ao vivo.": "No favorites yet. Add channels on the Live TV screen.",
  "O histórico aparece aqui quando abrires canais ou conteúdos.": "History appears here once you open channels or titles.",
  "Áudio": "Audio",
  "Legendas": "Subtitles",
  "Automático": "Automatic",
  "Desativadas": "Off",
  "Faixa atualizada": "Track updated",
  "Sem som: não foi possível descodificar o áudio deste vídeo.": "No sound: this video's audio could not be decoded.",
  "A ligação ao servidor falhou a meio do vídeo. Tenta de novo.": "The connection to the server failed during the video. Try again.",
  "Esta TV não conseguiu descodificar a imagem deste vídeo.": "This TV could not decode this video's picture.",
  "Esta TV não consegue abrir vídeos HEVC (H.265). Procura outra versão deste vídeo.": "This TV cannot open HEVC (H.265) videos. Look for another version of this video.",
  "Esta TV não consegue abrir vídeos AV1. Procura outra versão deste vídeo.": "This TV cannot open AV1 videos. Look for another version of this video.",
  "Este vídeo não disponibiliza legendas.": "This video has no subtitles.",
  "Este vídeo não disponibiliza outras faixas de áudio.": "This video has no other audio tracks.",
  "O vídeo ainda está a carregar as faixas. Tenta novamente dentro de momentos.": "The video is still loading its tracks. Try again in a moment.",
  "Adicionado aos favoritos": "Added to favorites",
  "Removido dos favoritos": "Removed from favorites",
  "Programação": "TV guide",
  "A programação ainda não foi carregada ou não está disponível para este canal.": "The guide has not loaded yet or is not available for this channel.",
  "Não foi possível reproduzir este conteúdo.": "This content could not be played.",
  "Não foi possível reproduzir este canal.": "This channel could not be played.",
  "A detetar qualidade…": "Detecting quality…",
  "Canal anterior": "Previous channel",
  "Canal seguinte": "Next channel",
  "Ecrã inteiro": "Full screen",
  "Canais e programação": "Channels and guide",
  "Catálogo e pesquisa": "Catalogue and search",
  "Temporadas e episódios": "Seasons and episodes",
  "Lista guardada neste dispositivo": "Playlist saved on this device",
  "Adiciona a tua lista ou sincroniza com o portal": "Add your playlist or sync with the portal",
  "Copiar": "Copy",
  "Copiado!": "Copied!",
  "Adicionar lista pela aplicação": "Add playlist in the app",
  "Adicionar lista": "Add playlist",
  "O Windows não disponibiliza o MAC físico; este é um identificador próprio da app.": "Windows does not expose the physical MAC; this is the app's own identifier.",
  "A verificar a licença…": "Checking licence…",
  "Formato alterado. Aplica-se ao próximo canal.": "Format changed. Applies to the next channel.",
  "Idioma alterado para Português.": "Idioma alterado para Português.",
  "Voltar ao canal": "Back to channel",
  "A carregar canais…": "Loading channels…",
  "Não foram encontrados canais.": "No channels found.",
  "Programação do canal": "Channel guide",
  "Trial gratuito: ": "Free trial: ",
  "Licença ativa": "Licence active",
  "Licença ativa até ": "Licence active until ",
  "Temporada ": "Season ",
  "NO AR  ·  ": "ON AIR  ·  ",
  "A SEGUIR  ·  ": "NEXT  ·  "
};
Object.assign(ENGLISH, {
  "A TV não disponibiliza o MAC físico; este é um identificador próprio da app.": "The TV does not expose the physical MAC; this is the app's own identifier.",
  "Trial gratuito de 10 dias; depois, 4,99 €/mês. Assina no portal com o MAC e a chave, ou introduz um código de ativação.": "Free 10-day trial; then €4.99/month. Subscribe on the portal with the MAC and key, or enter an activation code.",
  "Abre no telemóvel ou no computador:": "Open on your phone or computer:",
  "Abrir no browser": "Open in browser",
  "Abre este endereço no telemóvel ou no computador:\n\n": "Open this address on your phone or computer:\n\n ",
  "Não foi possível reproduzir este conteúdo.": "Could not play this content.",
  "Não foi possível reproduzir este canal.": "Could not play this channel.",
  "O servidor recusou o acesso (HTTP #). Confirma os dados e a validade da conta.": "The server refused access (HTTP #). Check the account details and expiry date.",
  "O servidor não encontrou este canal (HTTP #).": "The server could not find this channel (HTTP #).",
  "O servidor não encontrou este vídeo (HTTP #).": "The server could not find this video (HTTP #).",
  "Demasiados pedidos ao servidor (HTTP #). Aguarda um pouco e tenta de novo.": "Too many requests to the server (HTTP #). Wait a moment and try again.",
  "O servidor do fornecedor respondeu com erro (HTTP #).": "The provider's server returned an error (HTTP #).",
  "O servidor recusou o pedido (HTTP #).": "The server refused the request (HTTP #).",
  "Este aparelho não conseguiu descodificar o vídeo ou o áudio do canal.": "This device could not decode the channel's video or audio.",
  "Este aparelho não conseguiu descodificar o vídeo ou o áudio do vídeo.": "This device could not decode the video or its audio.",
  "O servidor enviou o vídeo, mas este aparelho não o conseguiu abrir (*).": "The server sent the video, but this device could not open it (*).",
  "O servidor respondeu, mas não enviou um vídeo num formato reconhecido.": "The server answered, but did not send video in a recognised format.",
  "O canal não começou a tempo. O servidor pode estar lento ou parado.": "The channel did not start in time. The server may be slow or down.",
  "O vídeo não começou a tempo. O servidor pode estar lento ou parado.": "The video did not start in time. The server may be slow or down.",
  "Não foi possível ligar ao servidor do canal, ou este bloqueou o acesso da app.": "Could not connect to the channel's server, or it blocked the app.",
  "Não foi possível ligar ao servidor do vídeo, ou este bloqueou o acesso da app.": "Could not connect to the video's server, or it blocked the app.",
  "O canal não abriu: formato não suportado ou resposta de erro do servidor.": "The channel did not open: unsupported format or server error.",
  "O vídeo não abriu: formato não suportado ou resposta de erro do servidor.": "The video did not open: unsupported format or server error."
});
const ENGLISH_PREFIXES = Object.keys(ENGLISH).filter((key) => /\s$/.test(key)).sort((a, b) => b.length - a.length);
function englishText(value) {
  const loaded = /^(Carregamento parcial\. )?Carregados (\d+) canais, (\d+) filmes e (\d+) séries\.(.*)$/.exec(value);
  if (loaded) return `${loaded[1] ? "Partially loaded. " : ""}Loaded ${loaded[2]} channels, ${loaded[3]} movies and ${loaded[4]} series.${loaded[5]}`;
  const huge = /^Este vídeo é 8K \((.+)\) e (este computador|esta TV) não o conseguiu abrir\./.exec(value);
  if (huge) return `This video is 8K (${huge[1]}) and this ${huge[2] === "esta TV" ? "TV" : "computer"} could not open it. Look for the 4K or Full HD version.`;
  const [, before, text, after] = /^([^\p{L}\p{N}]*)([\s\S]*?)((?:\s+⌕|\s)*)$/u.exec(value);
  if (ENGLISH[value] !== void 0) return ENGLISH[value];
  const exact = ENGLISH[text];
  if (exact !== void 0) return before + exact + after;
  const prefix = ENGLISH_PREFIXES.find((key) => text.startsWith(key));
  return prefix ? before + ENGLISH[prefix] + text.slice(prefix.length) + after : value;
}
const translatedOriginals = /* @__PURE__ */ new Map();
const languageObserver = new MutationObserver((records) => {
  for (const { type, target, addedNodes } of records) {
    if (type === "characterData") translateNode(target);
    else addedNodes.forEach(translateNode);
  }
});
function translateNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = englishText(node.nodeValue);
    if (text !== node.nodeValue) node.nodeValue = text;
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE || node.translate === false || /^(SCRIPT|STYLE)$/.test(node.tagName)) return;
  for (const name of ["placeholder", "title"]) {
    const value = node.getAttribute(name);
    const text = value && englishText(value);
    if (!text || text === value) continue;
    if (node.closest("#player-overlay")) translatedOriginals.set(node, [name, value]);
    node.setAttribute(name, text);
  }
  node.childNodes.forEach(translateNode);
}
function applyLanguage(language) {
  languageObserver.disconnect();
  document.documentElement.lang = language === "en" ? "en" : "pt-PT";
  if (language !== "en") {
    for (const [node, [name, value]] of translatedOriginals) node.setAttribute(name, value);
    translatedOriginals.clear();
    return;
  }
  translateNode(document.body);
  languageObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
}
;
const SERVICE_DEFAULT = "https://tugaiptv-portal.tugaiptv.workers.dev";
const $ = (selector) => document.querySelector(selector);
const app = $("#app");
const state = {
  settings: {},
  route: "home",
  playlists: [],
  active: null,
  liveCategories: [],
  liveChannels: [],
  selectedCategory: "Todas",
  selectedChannel: null,
  epg: [],
  movies: [],
  movieCategories: [],
  selectedMovieCategory: "Todos",
  series: [],
  seriesCategories: [],
  selectedSeriesCategory: "Todos",
  catchupChannels: [],
  catchupCategories: [],
  selectedCatchupCategory: "Todos",
  selectedCatchupChannel: null,
  catchupPrograms: [],
  playback: null,
  previewPlayer: null,
  playerEngine: null,
  hlsEngine: null,
  lastModal: null,
  // Live TV Android parity
  liveFilteredChannels: [],
  liveRenderedCount: 0,
  liveLoading: false,
  liveChannelLoadError: "",
  liveShowingGuide: false,
  liveEpgProgrammes: [],
  liveEpgLoading: false,
  liveEpgError: "",
  liveEpgRequest: null,
  CHANNEL_PAGE_SIZE: 120
};
const esc = (value) => String(value != null ? value : "").replace(/[&<>"']/g, (ch) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
})[ch]);
const enc = (value) => encodeURIComponent(String(value != null ? value : ""));
const activePlaylist = () => state.playlists.find((item) => item.id === state.settings.activeId) || null;
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("O servidor devolveu dados inválidos.");
  }
}
async function sendRequest(url, options) {
  try {
    return await window.tuga.request(url, options);
  } catch {
    throw new Error("Não foi possível contactar o servidor. Confirma o endereço e a ligação à Internet.");
  }
}
async function requestJson(url, options = {}) {
  const response = await sendRequest(url, options);
  const data = parseJson(response.text);
  if (!response.ok) throw Object.assign(new Error(data.error || `Erro HTTP ${response.status}`), { status: response.status });
  return data;
}
async function requestText(url, options = {}) {
  const response = await sendRequest(url, options);
  if (!response.ok) throw new Error(`O servidor respondeu com erro HTTP ${response.status}.`);
  return response.text;
}
function xtreamSource(playlist = activePlaylist()) {
  if (!playlist) throw new Error("Adiciona ou ativa uma lista primeiro.");
  if (playlist.server && playlist.username && playlist.password) {
    return { server: playlist.server.replace(/\/+$/, ""), username: playlist.username, password: playlist.password };
  }
  if (playlist.url) {
    const url = new URL(playlist.url);
    const username = url.searchParams.get("username");
    const password = url.searchParams.get("password");
    const format = (url.searchParams.get("type") || "").toLowerCase();
    if (username && password && ["m3u_plus", "m3u"].includes(format)) {
      const suffix = url.pathname.replace(/\/get\.php$/i, "").replace(/\/+$/, "");
      return { server: `${url.origin}${suffix}`, username, password };
    }
  }
  return null;
}
function apiBase(source) {
  return `${source.server}/player_api.php?username=${enc(source.username)}&password=${enc(source.password)}`;
}
async function xtreamAction(action, params = {}, playlist = activePlaylist(), progressId = "") {
  const source = xtreamSource(playlist);
  if (!source) throw new Error("Esta função precisa de uma lista Xtream Codes.");
  const query = new URLSearchParams({ action, ...params });
  return requestJson(`${apiBase(source)}&${query.toString()}`, { timeout: 9e4, progressId });
}
const DAY_MS = 864e5;
const expiryChecks = /* @__PURE__ */ new Map();
function expirySource(playlist) {
  try {
    return xtreamSource(playlist);
  } catch {
    return null;
  }
}
function parseExpiry(user) {
  var _a;
  if (!user || user.exp_date === void 0) return 0;
  const value = String((_a = user.exp_date) != null ? _a : "").trim();
  if (!value || value === "null") return String(user.auth) === "1" ? -1 : 0;
  return /^\d+$/.test(value) ? Number(value) * 1e3 : 0;
}
function playlistExpiry(playlist) {
  var _a;
  const source = playlist && expirySource(playlist);
  return source && ((_a = playlist.expiry) == null ? void 0 : _a.source) === apiBase(source) ? playlist.expiry.at : 0;
}
function describeExpiry(at, now = Date.now(), english = state.settings.language === "en") {
  if (!at) return "";
  if (at < 0) return english ? "No end date" : "Sem data de fim";
  const pad = (value) => String(value).padStart(2, "0");
  const end = new Date(at);
  const date = `${pad(end.getDate())}/${pad(end.getMonth() + 1)}/${end.getFullYear()}`;
  const left = at - now;
  if (left <= 0) return (english ? "Expired on " : "Expirou em ") + date;
  const until = (english ? "Valid until " : "Válida até ") + date;
  if (left < DAY_MS) return `${until} ${english ? "at" : "às"} ${pad(end.getHours())}:${pad(end.getMinutes())}`;
  const days = Math.floor(left / DAY_MS);
  if (english) return `${until} · ${days} ${days === 1 ? "day" : "days"} left`;
  return `${until} · ${days === 1 ? "falta 1 dia" : `faltam ${days} dias`}`;
}
function expiryClass(at, now = Date.now()) {
  if (at <= 0) return "";
  if (at <= now) return "expired";
  return at - now < 7 * DAY_MS ? "expiring" : "";
}
function showExpiry() {
  document.querySelectorAll("[data-expiry]").forEach((element) => {
    const at = playlistExpiry(state.playlists.find((item) => item.id === element.dataset.expiry));
    if (!at) return;
    element.translate = false;
    element.textContent = describeExpiry(at);
    element.className = expiryClass(at);
  });
}
async function refreshExpiry(playlists) {
  showExpiry();
  await Promise.all(playlists.map(async (playlist) => {
    var _a;
    const source = expirySource(playlist);
    const address = source && apiBase(source);
    if (!address || Date.now() - (expiryChecks.get(address) || 0) < 6e4) return;
    expiryChecks.set(address, Date.now());
    try {
      const at = parseExpiry((await requestJson(address, { timeout: 3e4 })).user_info);
      const current = state.playlists.find((item) => item.id === playlist.id);
      if (!at || !current) return;
      const changed = ((_a = current.expiry) == null ? void 0 : _a.source) !== address || current.expiry.at !== at;
      current.expiry = { source: address, at };
      showExpiry();
      if (changed) await saveSettings();
    } catch {
      expiryChecks.delete(address);
    }
  }));
}
function m3uAttributes(line) {
  const result = {};
  const pattern = /([\w-]+)="([^"]*)"/g;
  let match;
  while (match = pattern.exec(line)) result[match[1].toLowerCase()] = match[2];
  return result;
}
function parseM3u(text) {
  const entries = [];
  let current = null;
  let epgUrl = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#EXTM3U")) {
      const attrs = m3uAttributes(line);
      epgUrl = attrs["url-tvg"] || attrs["x-tvg-url"] || attrs["tvg-url"] || "";
    } else if (line.startsWith("#EXTINF:")) {
      const comma = line.indexOf(",");
      const attrs = m3uAttributes(line);
      current = {
        title: comma >= 0 ? line.slice(comma + 1).trim() : attrs["tvg-name"] || "Canal",
        category: attrs["group-title"] || "Outros",
        logo: attrs["tvg-logo"] || "",
        epgId: attrs["tvg-id"] || "",
        catchupDays: parseInt(attrs["catchup-days"] || attrs["archive-days"] || "0", 10) || 0,
        hasArchive: Boolean(attrs.catchup && attrs.catchup !== "disabled")
      };
    } else if (line.startsWith("#EXTVLCOPT:") && current) {
      const opt = line.slice("#EXTVLCOPT:".length);
      const ix = opt.indexOf(":");
      if (ix > 0) {
        current.headers || (current.headers = {});
        const key = opt.slice(0, ix).replace(/^http-/, "").toLowerCase();
        if (key === "user-agent") current.headers["User-Agent"] = opt.slice(ix + 1);
        if (key === "referrer") current.headers.Referer = opt.slice(ix + 1);
      }
    } else if (!line.startsWith("#") && current && /^https?:\/\//i.test(line)) {
      const categoryLower = current.category.toLowerCase();
      const urlLower = line.toLowerCase();
      let kind = "live";
      if (categoryLower.includes("series") || categoryLower.includes("série") || urlLower.includes("/series/")) kind = "series";
      else if (categoryLower.includes("movie") || categoryLower.includes("filme") || categoryLower.includes("vod") || urlLower.includes("/movie/")) kind = "movie";
      entries.push({ ...current, url: line, kind });
      current = null;
    }
  }
  return { entries, epgUrl };
}
function decodeEpg(value) {
  if (!value) return "";
  const text = String(value).trim();
  if (text.length < 8 || !/^[A-Za-z0-9+/=\r\n]+$/.test(text)) return text;
  try {
    const decoded = atob(text.replace(/\s/g, ""));
    const bytes = Uint8Array.from(decoded, (char) => char.charCodeAt(0));
    const result = new TextDecoder().decode(bytes).trim();
    return result && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(result) ? result : text;
  } catch {
    return text;
  }
}
function getEpoch(item, epochKey, dateKey) {
  const direct = Number(item[epochKey]);
  if (Number.isFinite(direct) && direct > 0) return direct < 1e10 ? direct * 1e3 : direct;
  const parsed = Date.parse(item[dateKey] || "");
  return Number.isNaN(parsed) ? 0 : parsed;
}
function formatTime(ms, withDate = false) {
  if (!ms) return "--:--";
  return new Intl.DateTimeFormat("pt-PT", withDate ? { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
}
function debounce(action, delay = 150) {
  let timer = 0;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(action, delay);
  };
}
function categoryCounts(items) {
  const map = /* @__PURE__ */ new Map();
  for (const item of items) map.set(item.category || "Outros", (map.get(item.category || "Outros") || 0) + 1);
  return map;
}
function topbar(title, search = "") {
  return `<header class="topbar"><button class="back-button" data-action="home">‹</button><div class="brand"><div class="brand-mark">T</div><span class="page-title">${esc(title)}</span></div>${search ? `<input id="page-search" class="search" placeholder="${esc(search)}">` : ""}<div class="spacer"></div><button class="toolbar-button" data-action="playlists" title="Listas">☷</button><button class="toolbar-button" data-action="pairing" title="Dispositivo">⚙</button></header>`;
}
function shell(title, body, search = "") {
  releasePreview();
  app.innerHTML = `<main class="app-shell">${topbar(title, search)}${body}</main>`;
  app.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", () => routeAction(button.dataset.action)));
}
function routeAction(action) {
  if (action === "home") return showHome();
  if (action === "playlists") return showPlaylists();
  if (action === "pairing") return showPairing();
}
const BRAND_MARK = '<svg class="brand-tv" viewBox="0 0 256 256" aria-hidden="true"><g fill="none" stroke="#29d59a" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"><path d="M72 79 52 45M184 79l20-34"/><rect x="38" y="80" width="180" height="149" rx="31"/></g><circle cx="49" cy="39" r="13" fill="#29d59a"/><circle cx="207" cy="39" r="13" fill="#f44750"/><path fill="#29d59a" d="m101 119 57 29-57 29z"/><path fill="#f44750" d="m158 148-57 29v-29z"/></svg>';
const brandLockup = (className = "") => `<div class="brand-lockup ${className}" role="img" aria-label="TugaIPTV">${BRAND_MARK}<span><b>Tuga</b><i>IPTV</i></span></div>`;
const icon = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  live: icon('<rect x="2.5" y="6.5" width="19" height="13" rx="2.5"/><path d="m8 2.5 4 4 4-4M10 10.2v5.6l4.8-2.8z"/>'),
  movies: icon('<path d="M3 10h18v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10l-.6-3.2a1.5 1.5 0 0 1 1.2-1.7l14.8-2.7a1 1 0 0 1 1.2.8l.5 2.8zM7.6 4.4l2.6 4.2M12.9 3.400l2.6 4.2"/>'),
  series: icon('<rect x="6.5" y="3.5" width="15" height="11.5" rx="2"/><path d="M4 7v9a2 2 0 0 0 2 2h12M2 10v8.500a2 2 0 0 0 2 2h11M12.3 6.900v4.700l4-2.350z"/>'),
  playlists: icon('<path d="M4 6h16M4 12h10M4 18h10M17.5 14v5l3.5-2.500z"/>'),
  catchup: icon('<path d="M3.5 12a8.5 8.5 0 1 0 2.8-6.3L3.5 8M3.5 3.5V8H8M12 7.5V12l3 2"/>'),
  favorites: icon('<path d="M12 20s-7.5-4.6-7.5-10.200A4.3 4.3 0 0 1 12 7.200a4.3 4.3 0 0 1 7.5 2.600C19.5 15.4 12 20 12 20z"/>')
};
function homeCard(section, title, subtitle, unit) {
  var _a, _b;
  const count = (_b = (_a = activePlaylist()) == null ? void 0 : _a.counts) == null ? void 0 : _b[section];
  const detail = count ? `${count.toLocaleString("pt-PT")} ${unit}` : subtitle;
  return `<button class="home-card ${section}" data-open="${section}"><span class="home-card-icon">${ICONS[section]}</span><span class="home-card-title">${title}</span><span class="home-card-detail">${detail}</span></button>`;
}
const homeShortcut = (section, title) => `<button class="home-shortcut" data-open="${section}">${ICONS[section]}<span>${title}</span></button>`;
function updateHomeClock() {
  const now = /* @__PURE__ */ new Date();
  const time = $("#home-time");
  if (!time) return;
  time.textContent = now.toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" });
  $("#home-date").textContent = now.toLocaleDateString("pt-PT");
}
function showHome() {
  state.route = "home";
  releasePreview();
  const playlist = activePlaylist();
  app.innerHTML = `<main class="home-page">
    <header class="home-header">${brandLockup()}
      <nav class="home-toolbar">
        <button data-open="notifications">Notificações</button><button data-open="portal">Portal</button><button data-open="update">Atualizar</button><button data-open="settings">Definições</button><button data-open="exit">Sair</button>
        <span class="home-online" title="Online">●</span>
      </nav>
    </header>
    ${licenseBannerHtml("home-license")}
    <section class="home-grid">
      ${homeCard("live", "TV ao vivo", "Canais e programação", "canais")}
      <div class="home-column">
        ${homeCard("movies", "Filmes", "Catálogo e pesquisa", "filmes")}
        ${homeShortcut("playlists", "Listas de reprodução")}
      </div>
      <div class="home-column">
        ${homeCard("series", "Séries", "Temporadas e episódios", "séries")}
        <div class="home-shortcuts">${homeShortcut("catchup", "Catch Up")}${homeShortcut("favorites", "Favoritos")}</div>
      </div>
    </section>
    <footer class="home-footer">
      <div><strong>Lista de reprodução atual: ${esc((playlist == null ? void 0 : playlist.name) || "Nenhuma")}</strong><span data-expiry="${esc((playlist == null ? void 0 : playlist.id) || "")}">${playlist ? "Lista guardada neste dispositivo" : "Adiciona a tua lista ou sincroniza com o portal"}</span></div>
      <div class="home-clock"><strong id="home-time"></strong><span id="home-date"></span></div>
    </footer>
  </main>`;
  updateHomeClock();
  if (playlist) refreshExpiry([playlist]);
  const open = {
    live: showLive,
    movies: () => showCatalog("Filmes"),
    series: () => showCatalog("Séries"),
    playlists: () => showPlaylists(),
    catchup: showCatchup,
    favorites: () => showSaved("favorites"),
    notifications: showNotifications,
    portal: showPairing,
    update: () => checkForUpdates(true),
    settings: showSettings,
    exit: () => {
      showExit();
    }
  };
  app.querySelectorAll("[data-open]").forEach((button) => {
    button.onclick = () => open[button.dataset.open]();
  });
}
setInterval(updateHomeClock, 1e4);
function showSplash(next) {
  app.innerHTML = `<main class="splash">${brandLockup("large")}<div class="spinner"></div></main>`;
  setTimeout(next, 1500);
}
function showPairing() {
  state.route = "pairing";
  releasePreview();
  const html = `<section class="content pairing-content">
    <header class="pair-header">
      ${brandLockup()}
      <span class="pair-online" title="Online" aria-label="Online">●</span>
    </header>
    ${licenseBannerHtml("pair-banner")}
    <div class="pair-columns">
      <div class="pair-col pair-col-left">
        <h2 class="pair-title">Adiciona a tua primeira lista</h2>
        <p class="pair-instructions">Acede ao website de gestão e introduz os dados abaixo para associares a tua lista.</p>
        <div class="pair-field-row" id="pair-mac-row">
          <span class="pair-field-icon" aria-hidden="true">▣</span>
          <div class="pair-field-content">
            <span class="pair-field-label">Endereço MAC</span>
            <span class="pair-field-value" id="pair-mac">${esc(state.settings.mac)}</span>
          </div>
          <button class="pair-copy-btn" data-copy="${esc(state.settings.mac)}" data-item="Endereço MAC" title="Copiar MAC">⧉ Copiar</button>
        </div>
        <div class="pair-field-row" id="pair-key-row">
          <span class="pair-field-icon" aria-hidden="true">▣</span>
          <div class="pair-field-content">
            <span class="pair-field-label">Chave do dispositivo</span>
            <span class="pair-field-value" id="pair-key">${esc(state.settings.key)}</span>
          </div>
          <button class="pair-copy-btn" data-copy="${esc(state.settings.key)}" data-item="Chave do dispositivo" title="Copiar chave">⧉ Copiar</button>
        </div>
        <p class="pair-mac-note">A TV não disponibiliza o MAC físico; este é um identificador próprio da app.</p>
        <div class="pair-buttons">
          <button id="pair-continue" class="pair-btn outline">Continuar</button>
          <button id="pair-refresh" class="pair-btn outline">Recarregar</button>
          <button id="pair-cancel" class="pair-btn outline">Cancelar</button>
        </div>
      </div>
      <div class="pair-col pair-col-right">
        <button id="pair-website" class="pair-website-btn">⌁  Abrir website de gestão</button>
        <button id="pair-local" class="pair-btn outline pair-local-btn">＋  Adicionar lista pela aplicação</button>
        <div class="pair-qr-placeholder" aria-label="Endereço do portal"><span>Abre no telemóvel ou no computador:</span><b translate="no">${esc(serviceBase().replace(/^https?:\/\//, ""))}</b></div>
      </div>
    </div>
    <p id="pair-status" class="status-text"></p>
  </section>`;
  app.innerHTML = `<main class="app-shell">${html}</main>`;
  app.querySelectorAll(".pair-copy-btn").forEach((btn) => {
    btn.onclick = () => {
      navigator.clipboard.writeText(btn.dataset.copy);
      const originalText = btn.textContent;
      btn.textContent = "Copiado!";
      setTimeout(() => btn.textContent = originalText, 1500);
    };
    btn.onfocus = () => {
      btn.style.background = "#283531";
      btn.style.borderColor = "var(--gold)";
      btn.style.borderWidth = "2px";
    };
    btn.onblur = () => {
      btn.style.background = "";
      btn.style.borderColor = "";
      btn.style.borderWidth = "";
    };
  });
  $("#pair-website").onclick = () => window.tuga.openExternal(serviceBase());
  $("#pair-local").onclick = () => leavePairing(() => showPlaylists(showPairing));
  $("#pair-continue").onclick = () => leavePairing(showHome);
  $("#pair-refresh").onclick = () => syncWebsite(true);
  $("#pair-cancel").onclick = () => leavePairing(showHome);
}
function randomDeviceIdentity() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  bytes[0] = bytes[0] & 254 | 2;
  const mac = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join(":").toUpperCase();
  const key = String(Math.floor(Math.random() * 1e6)).padStart(6, "0");
  return { mac, key };
}
async function saveSettings() {
  state.settings.playlists = state.playlists;
  await window.tuga.writeSettings(state.settings);
}
async function portalLogin(base) {
  var _a;
  (_a = state.settings).trialInstallAt || (_a.trialInstallAt = Date.now());
  const login = await requestJson(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mac: state.settings.mac, key: state.settings.key, trial_started_at: state.settings.trialInstallAt })
  });
  if (!login.token) throw new Error("O serviço não devolveu uma sessão válida.");
  state.settings.serviceToken = login.token;
}
async function portalRequest(path, method = "GET", body = null) {
  const base = (state.settings.serviceUrl || SERVICE_DEFAULT).replace(/\/+$/, "");
  const send = () => requestJson(`${base}${path}`, {
    method,
    headers: { Authorization: `Bearer ${state.settings.serviceToken}`, ...body ? { "Content-Type": "application/json" } : {} },
    ...body ? { body: JSON.stringify(body) } : {}
  });
  if (!state.settings.serviceToken) await portalLogin(base);
  try {
    return await send();
  } catch (error) {
    if (error.status === 402) recheckLicense().catch(() => {
    });
    if (error.status !== 401) throw error;
    await portalLogin(base);
    return send();
  }
}
async function syncPortalPlaylists() {
  var _a;
  const result = await portalRequest("/api/app/playlists");
  const previous = new Map(state.playlists.map((item) => [item.id, item]));
  const local = state.playlists.filter((item) => item.source !== "site");
  const remote = (result.playlists || []).map((item) => {
    const old = previous.get(item.id);
    const sameSource = old && ["type", "url", "server", "username", "password"].every((key) => (old[key] || "") === (item[key] || ""));
    return sameSource ? { ...old, ...item, source: "site" } : { ...item, source: "site" };
  });
  state.playlists = [...remote, ...local];
  const activeRemote = remote.find((item) => item.active);
  if (activeRemote) state.settings.activeId = activeRemote.id;
  else if (!activePlaylist()) state.settings.activeId = ((_a = state.playlists[0]) == null ? void 0 : _a.id) || "";
  await saveSettings();
  recheckLicense().catch(() => {
  });
  return remote.length;
}
async function syncWebsite(showStatus = false) {
  const status = $("#pair-status");
  if (status) status.textContent = "A sincronizar…";
  try {
    const count = await syncPortalPlaylists();
    if (status) status.textContent = "Listas sincronizadas com o portal.";
    if (showStatus) setTimeout(() => {
      if ($("#pair-status")) $("#pair-status").textContent = `${count} listas sincronizadas.`;
    }, 250);
    return true;
  } catch (error) {
    if (status) status.textContent = error.message || "Falha ao sincronizar.";
    return false;
  }
}
function streamFormat(url) {
  const target = { hls: ".m3u8", mpegts: ".ts" }[state.settings.streamFormat];
  return target ? url.replace(/\.(ts|m3u8)(?=[?#]|$)/i, target) : url;
}
function liveItemUrl(item) {
  if (item.url) return streamFormat(item.url);
  const s = xtreamSource();
  return streamFormat(`${s.server}/live/${enc(s.username)}/${enc(s.password)}/${enc(item.stream_id)}.${enc(item.container_extension || "ts")}`);
}
function vodItemUrl(item) {
  if (item.url) return item.url;
  const s = xtreamSource();
  return `${s.server}/movie/${enc(s.username)}/${enc(s.password)}/${enc(item.stream_id)}.${enc(item.container_extension || "mp4")}`;
}
const CATALOG_TTL_MS = 6 * 60 * 60 * 1e3;
const CATALOG_KINDS = ["live", "movies", "series"];
const XTREAM_ACTIONS = {
  live: ["get_live_categories", "get_live_streams", "live"],
  movies: ["get_vod_categories", "get_vod_streams", "movie"],
  series: ["get_series_categories", "get_series", "series"]
};
const catalogs = /* @__PURE__ */ new Map();
const catalogRequests = /* @__PURE__ */ new Map();
const catalogSource = (playlist) => JSON.stringify([playlist.type, playlist.url, playlist.server, playlist.username, playlist.password, 2]);
const catalogKey = (playlist, kind) => `${catalogSource(playlist)}
${kind}`;
function catalogItems(kind, playlist = activePlaylist()) {
  var _a;
  return playlist && ((_a = catalogs.get(catalogKey(playlist, kind))) == null ? void 0 : _a.items) || [];
}
function normalized(item, kind) {
  const result = {
    id: String(item.stream_id || item.series_id || item.id || crypto.randomUUID()),
    title: item.name || item.title || "Sem título",
    category: item.category_name || item.category || "Outros",
    logo: item.stream_icon || item.cover || item.logo || "",
    kind
  };
  for (const field of ["stream_id", "container_extension", "url", "headers", "epgId", "catchupDays", "hasArchive", "tv_archive", "tv_archive_duration", "rating"]) {
    if (item[field]) result[field] = item[field];
  }
  return result;
}
const currentPlaylist = (playlist) => state.playlists.find((item) => item.id === playlist.id) || playlist;
function storeCatalog(playlist, kind, items) {
  const source = catalogSource(playlist);
  const active = activePlaylist();
  for (const key of catalogs.keys()) if (active && !key.startsWith(`${catalogSource(active)}
`)) catalogs.delete(key);
  catalogs.set(`${source}
${kind}`, { items, savedAt: Date.now() });
  const current = currentPlaylist(playlist);
  current.counts = { ...current.counts, [kind]: items.length };
  setTimeout(() => window.tuga.writeCatalog(source, kind, JSON.stringify(items)).catch(() => {
  }), 1e3);
}
async function fetchCatalog(playlist, kind) {
  if (playlist.type === "m3u" && !xtreamSource(playlist)) {
    const { entries, epgUrl } = parseM3u(await requestText(playlist.url, { timeout: 18e4, progressId: catalogRequestKey(playlist, kind) }));
    currentPlaylist(playlist).epgUrl = epgUrl;
    const groups = { live: [], movie: [], series: [] };
    for (const entry of entries) groups[entry.kind].push(normalized({ ...entry, id: entry.url }, entry.kind));
    storeCatalog(playlist, "live", groups.live);
    storeCatalog(playlist, "movies", groups.movie);
    storeCatalog(playlist, "series", groups.series);
  } else {
    const [categoriesAction, itemsAction, itemKind] = XTREAM_ACTIONS[kind];
    const [categories, items] = await Promise.all([xtreamAction(categoriesAction, {}, playlist), xtreamAction(itemsAction, {}, playlist, catalogRequestKey(playlist, kind))]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const names = new Map((Array.isArray(categories) ? categories : []).map((row) => [String(row.category_id), row.category_name]));
    storeCatalog(playlist, kind, (Array.isArray(items) ? items : []).map((item) => normalized({ ...item, category_name: names.get(String(item.category_id)) || "Outros" }, itemKind)));
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  await saveSettings();
}
function catalogRequestKey(playlist, kind) {
  return playlist.type === "m3u" && !xtreamSource(playlist) ? catalogSource(playlist) : catalogKey(playlist, kind);
}
function refreshCatalog(playlist, kind) {
  const key = catalogRequestKey(playlist, kind);
  if (!catalogRequests.has(key)) {
    catalogRequests.set(key, fetchCatalog(playlist, kind).finally(() => catalogRequests.delete(key)));
  }
  return catalogRequests.get(key);
}
async function loadCatalog(kind) {
  const playlist = activePlaylist();
  if (!playlist) throw new Error("Adiciona uma lista de reprodução primeiro.");
  const key = catalogKey(playlist, kind);
  if (!catalogs.has(key)) {
    const saved = await window.tuga.readCatalog(catalogSource(playlist), kind);
    if (saved && !catalogs.has(key)) {
      try {
        catalogs.set(key, { items: JSON.parse(saved.text), savedAt: saved.savedAt });
      } catch {
      }
    }
  }
  const current = catalogs.get(key);
  if (!current) await refreshCatalog(playlist, kind);
  else if (Date.now() - current.savedAt > CATALOG_TTL_MS) refreshCatalog(playlist, kind).catch(() => {
  });
  return catalogItems(kind, playlist);
}
const LIVE_ALL = "Todas";
function showLive() {
  state.route = "live";
  releasePreview();
  const channels = catalogItems("live");
  Object.assign(state, {
    liveChannels: channels,
    selectedCategory: LIVE_ALL,
    selectedChannel: channels[0] || null,
    liveShowingGuide: false,
    liveEpgProgrammes: [],
    liveEpgError: "",
    liveEpgLoading: false,
    liveLoading: !channels.length,
    liveChannelLoadError: ""
  });
  app.innerHTML = `<main class="live-page">
    <header class="live-header"><button class="live-back" id="live-back" title="Voltar">‹</button><h1>TV ao vivo</h1><span class="live-dot">●</span></header>
    <section class="live-layout">
      <div class="live-col"><input id="live-category-search" class="live-search" placeholder="Pesquisar categoria     ⌕"><div class="live-scroll" id="live-categories"></div></div>
      <div class="live-col"><input id="live-channel-search" class="live-search" placeholder="Pesquisar canais     ⌕"><div class="live-scroll" id="live-channels"></div></div>
      <div class="live-col live-preview" id="live-preview"></div>
    </section></main>`;
  $("#live-back").onclick = showHome;
  $("#live-category-search").oninput = renderLiveCategories;
  $("#live-channel-search").oninput = debounce(renderLiveChannels);
  $("#live-categories").onclick = (event) => {
    const row = event.target.closest("[data-category]");
    if (!row) return;
    state.selectedCategory = row.dataset.category;
    renderLiveCategories();
    renderLiveChannels();
  };
  const list = $("#live-channels");
  list.onclick = (event) => {
    const row = event.target.closest("[data-index]");
    if (row) selectLiveChannel(state.liveFilteredChannels[Number(row.dataset.index)]);
  };
  list.onscroll = () => {
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 160) appendLiveChannelPage();
  };
  renderLiveScreen();
  loadCatalog("live").then(() => updateLiveChannels(""), (error) => updateLiveChannels(error.message));
}
function renderLiveScreen() {
  renderLiveCategories();
  renderLiveChannels();
  renderLivePreview();
  if (state.selectedChannel) loadLiveEpg();
}
function updateLiveChannels(error) {
  if (state.route !== "live") return;
  const channels = catalogItems("live");
  const unchanged = channels === state.liveChannels && channels.length > 0;
  state.liveLoading = false;
  if (unchanged) return;
  state.liveChannels = channels;
  state.liveChannelLoadError = error || (activePlaylist() && !channels.length ? "A lista foi carregada, mas não contém canais de TV ao vivo." : "");
  state.selectedChannel = channels[0] || null;
  state.liveEpgProgrammes = [];
  state.liveEpgError = "";
  state.liveEpgLoading = false;
  renderLiveScreen();
}
function renderLiveCategories() {
  const root = $("#live-categories");
  if (!root) return;
  const query = $("#live-category-search").value.toLowerCase();
  const rows = [[LIVE_ALL, state.liveChannels.length], ...categoryCounts(state.liveChannels)];
  const scroll = root.scrollTop;
  root.innerHTML = rows.filter(([name]) => name.toLowerCase().includes(query)).map(([name, count]) => `<button class="live-row ${name === state.selectedCategory ? "selected" : ""}" data-category="${esc(name)}">${esc(name)}&nbsp;&nbsp; ${count}</button>`).join("");
  root.scrollTop = scroll;
}
function renderLiveChannels() {
  const root = $("#live-channels");
  if (!root) return;
  const query = $("#live-channel-search").value.toLowerCase();
  state.liveFilteredChannels = state.liveChannels.filter((channel) => (state.selectedCategory === LIVE_ALL || channel.category === state.selectedCategory) && channel.title.toLowerCase().includes(query));
  state.liveRenderedCount = 0;
  root.innerHTML = "";
  root.scrollTop = 0;
  if (!state.liveFilteredChannels.length) {
    const message = state.liveLoading ? "A carregar canais…" : state.liveChannelLoadError || (state.liveChannels.length ? "Não foram encontrados canais." : "Sem canais. Adiciona ou ativa uma lista IPTV.");
    root.innerHTML = `<div class="live-empty">${esc(message)}</div>`;
    return;
  }
  appendLiveChannelPage();
}
function appendLiveChannelPage() {
  var _a;
  const root = $("#live-channels");
  const channels = state.liveFilteredChannels;
  const start = state.liveRenderedCount;
  if (!root || start >= channels.length) return;
  const end = Math.min(start + state.CHANNEL_PAGE_SIZE, channels.length);
  (_a = root.querySelector(".live-more")) == null ? void 0 : _a.remove();
  let html = channels.slice(start, end).map((channel, offset) => `<button class="live-row ${channel === state.selectedChannel ? "selected" : ""}" data-index="${start + offset}">▮&nbsp; ${esc(channel.title)}</button>`).join("");
  if (end < channels.length) html += `<div class="live-more">A carregar mais canais…&nbsp; ${end} / ${channels.length}</div>`;
  root.insertAdjacentHTML("beforeend", html);
  state.liveRenderedCount = end;
}
function selectLiveChannel(channel) {
  if (!channel) return;
  setLiveChannel(channel);
  renderLivePreview();
}
function setLiveChannel(channel) {
  state.selectedChannel = channel;
  state.liveShowingGuide = false;
  state.liveEpgProgrammes = [];
  state.liveEpgError = "";
  state.liveEpgLoading = false;
  addHistory(channel.id);
  document.querySelectorAll("#live-channels [data-index]").forEach((row) => row.classList.toggle("selected", state.liveFilteredChannels[Number(row.dataset.index)] === channel));
  loadLiveEpg();
}
let historyTimer = 0;
function addHistory(id) {
  state.settings.history = [id, ...(state.settings.history || []).filter((item) => item !== id)].slice(0, 100);
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => saveSettings().catch(() => {
  }), 1500);
}
function releasePreview() {
  const release = state.previewPlayer;
  state.previewPlayer = null;
  if (release) release();
}
function renderLivePreview() {
  releasePreview();
  const root = $("#live-preview");
  if (!root) return;
  if (state.liveShowingGuide) {
    renderLiveGuide(root);
    return;
  }
  const channel = state.selectedChannel;
  if (!channel) {
    const message = state.liveLoading ? "A carregar canais da lista…" : state.liveChannelLoadError || "Ainda não há canais nesta lista.\nAdiciona uma lista IPTV para começar.";
    root.innerHTML = `<div class="live-no-channel">${esc(message)}</div><button id="live-add" class="live-action-btn live-add">＋&nbsp; Adicionar lista</button>`;
    $("#live-add").onclick = () => showPlaylists(showLive);
    return;
  }
  const favorite = (state.settings.favorites || []).includes(channel.id);
  root.innerHTML = `<div class="live-preview-frame" id="live-frame" title="Abrir o canal em ecrã inteiro"><tuga-video id="live-video"></tuga-video><span id="live-status" class="live-preview-status">A carregar pré-visualização…</span></div>
    <div class="live-preview-details">
      <div class="live-channel-title">▶&nbsp; ${esc(channel.title)}</div>
      <div class="live-programme"><p id="live-programme"></p></div>
      <div class="live-actions">
        <button class="live-action-btn" id="live-epg">EPG</button>
        <button class="live-action-btn" id="live-favorite">${favorite ? "♥" : "♡"}&nbsp; Favoritos</button>
        <button class="live-action-btn" id="live-fullscreen">⛶&nbsp; Ecrã inteiro</button>
      </div>
    </div>`;
  updateLiveProgramme();
  $("#live-frame").onclick = openLivePlayer;
  $("#live-fullscreen").onclick = openLivePlayer;
  $("#live-epg").onclick = () => {
    state.liveShowingGuide = true;
    if (!state.liveEpgProgrammes.length && !state.liveEpgLoading) loadLiveEpg();
    else renderLivePreview();
  };
  $("#live-favorite").onclick = async () => {
    const added = await toggleFavorite(channel);
    $("#live-favorite").innerHTML = added ? "♥&nbsp; Nos favoritos" : "♡&nbsp; Favoritos";
  };
  const video = $("#live-video");
  const status = $("#live-status");
  video.onloadeddata = () => status.classList.add("hidden");
  state.previewPlayer = attachStream(video, liveItemUrl(channel), channel.headers, (failure) => {
    status.textContent = playbackError("Não foi possível reproduzir este canal.", failure);
    if (state.sharedVideo) $("#player-error").textContent = status.textContent;
    status.classList.remove("hidden");
  });
}
function renderLiveGuide(root) {
  var _a;
  const { liveEpgProgrammes: programmes, liveEpgLoading: loading, liveEpgError: error } = state;
  const empty = !programmes.length && !loading ? `<div class="live-guide-empty">${esc(error || "Ainda não há informação EPG para este canal. Clica em atualizar para tentar novamente.")}</div>` : "";
  root.innerHTML = `<div class="live-guide-header">${esc(((_a = state.selectedChannel) == null ? void 0 : _a.title) || "Guia de programação")}</div>
    <div class="live-guide-sub">${esc(loading ? "A carregar programação…" : error || "Programação do canal")}</div>
    <div class="live-guide-scroll">${empty}${programmes.map((item) => `<article class="live-guide-item"><div class="live-guide-title">${esc(item.title)}</div><div class="live-guide-time">${liveProgrammeTime(item)}</div>${item.desc ? `<div class="live-guide-desc">${esc(item.desc)}</div>` : ""}</article>`).join("")}</div>
    <button class="live-action-btn live-guide-btn" id="live-guide-back">‹&nbsp; Voltar ao canal</button>
    <button class="live-action-btn live-guide-btn" id="live-guide-refresh">↻&nbsp; Atualizar EPG</button>`;
  $("#live-guide-back").onclick = () => {
    state.liveShowingGuide = false;
    renderLivePreview();
  };
  $("#live-guide-refresh").onclick = () => {
    m3uEpgCache = null;
    loadLiveEpg();
  };
}
const liveProgrammeTime = (item) => `${formatTime(item.start)} – ${formatTime(item.end)}`;
function liveProgrammeText() {
  if (state.liveEpgLoading) return "A carregar programação…";
  const [current, next] = state.liveEpgProgrammes;
  if (!current) return state.liveEpgError || "Ainda não há informação EPG para este canal.";
  const onAir = current.start <= Date.now();
  let text = `${onAir ? "NO AR" : "A SEGUIR"}  ·  ${liveProgrammeTime(current)}  ·  ${current.title}`;
  if (next && onAir) text += `
A seguir: ${liveProgrammeTime(next)}  ·  ${next.title}`;
  return text;
}
function updateLiveProgramme() {
  var _a;
  const element = $("#live-programme");
  if (element) element.textContent = liveProgrammeText();
  if ((_a = state.playback) == null ? void 0 : _a.isLive) $("#player-epg").textContent = liveProgrammeText();
}
async function loadLiveEpg() {
  const channel = state.selectedChannel;
  if (!channel || state.liveEpgLoading) return;
  const request = state.liveEpgRequest = {};
  state.liveEpgLoading = true;
  state.liveEpgError = "";
  updateLiveProgramme();
  if (state.liveShowingGuide) renderLivePreview();
  let programmes = [];
  let error = "";
  try {
    programmes = xtreamSource() ? await loadXtreamEpg(channel) : await loadM3uEpg(channel);
    if (!programmes.length) error = "O EPG não contém programas futuros para este canal.";
  } catch (failure) {
    error = failure.message || "Não foi possível carregar a programação.";
  }
  if (state.liveEpgRequest !== request || state.selectedChannel !== channel) return;
  state.liveEpgLoading = false;
  state.liveEpgProgrammes = programmes;
  state.liveEpgError = error;
  if (state.liveShowingGuide) renderLivePreview();
  else updateLiveProgramme();
}
async function loadXtreamEpg(channel) {
  const data = await xtreamAction("get_short_epg", { stream_id: channel.stream_id, limit: "20" });
  const entries = Array.isArray(data) ? data : data.epg_listings || data.data || [];
  const now = Date.now();
  return entries.map((item) => ({
    title: decodeEpg(item.title),
    desc: decodeEpg(item.description),
    start: getEpoch(item, "start_timestamp", "start"),
    end: getEpoch(item, "stop_timestamp", "end")
  })).filter((item) => item.title && (!item.end || item.end > now)).sort((a, b) => a.start - b.start).slice(0, 100);
}
function showMessage(title, message) {
  const modal = document.createElement("div");
  modal.className = "modal-backdrop";
  modal.innerHTML = `<div class="modal"><h2>${esc(title)}</h2><p class="modal-text">${esc(message)}</p><div class="modal-actions"><button class="primary">OK</button></div></div>`;
  modal.querySelector("button").onclick = () => modal.remove();
  (document.fullscreenElement || document.body).append(modal);
  modal.querySelector("button").focus();
}
function parseXmlTvTime(value) {
  const match = String(value || "").trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?/);
  if (!match) return 0;
  const offset = match[7] ? `${match[7]}${match[8]}:${match[9]}` : "";
  return Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${offset}`) || 0;
}
let m3uEpgCache = null;
async function m3uEpgDocument(address) {
  if ((m3uEpgCache == null ? void 0 : m3uEpgCache.address) === address && Date.now() - m3uEpgCache.at < 18e5) return m3uEpgCache.xml;
  const xml = new DOMParser().parseFromString(await requestText(address, { timeout: 18e4 }), "application/xml");
  if (xml.querySelector("parsererror")) throw new Error("O ficheiro EPG não é XML válido.");
  m3uEpgCache = { address, xml, at: Date.now() };
  return xml;
}
async function loadM3uEpg(channel) {
  var _a;
  const address = (_a = activePlaylist()) == null ? void 0 : _a.epgUrl;
  if (!address) throw new Error("Esta lista M3U não informa um endereço EPG (url-tvg).");
  if (!channel.epgId) throw new Error("Este canal não tem tvg-id para o associar ao EPG.");
  const xml = await m3uEpgDocument(address);
  const now = Date.now();
  return [...xml.querySelectorAll(`programme[channel="${CSS.escape(channel.epgId)}"]`)].map((node) => {
    var _a2, _b, _c, _d;
    return {
      title: ((_b = (_a2 = node.querySelector("title")) == null ? void 0 : _a2.textContent) == null ? void 0 : _b.trim()) || "",
      desc: ((_d = (_c = node.querySelector("desc")) == null ? void 0 : _c.textContent) == null ? void 0 : _d.trim()) || "",
      start: parseXmlTvTime(node.getAttribute("start")),
      end: parseXmlTvTime(node.getAttribute("stop"))
    };
  }).filter((item) => item.title && (!item.end || item.end > now)).sort((a, b) => a.start - b.start).slice(0, 100);
}
function showError(message) {
  app.innerHTML = `<main class="splash"><div class="brand-mark large">T</div><h1>Tuga IPTV</h1><p>${esc(message)}</p><button id="retry" class="primary">Tentar novamente</button></main>`;
  $("#retry").onclick = boot;
}
const LICENSE_RECHECK_MS = 60 * 60 * 1e3;
const serviceBase = () => (state.settings.serviceUrl || SERVICE_DEFAULT).replace(/\/+$/, "");
function licenseBanner() {
  if (!state.license) return { kind: "trial", text: "A verificar a licença…" };
  const { trial, expiresAt = 0, status } = state.license;
  if (status !== "active") return { kind: "problem", text: licenseProblem() };
  if (trial) {
    const days = Math.max(0, Math.ceil((expiresAt - Date.now()) / 864e5));
    return { kind: "trial", text: `Trial gratuito: ${days === 1 ? "falta 1 dia" : `faltam ${days} dias`} · depois, 4,99 €/mês` };
  }
  return { kind: "active", text: expiresAt ? `Licença ativa até ${new Date(expiresAt).toLocaleDateString("pt-PT")}` : "Licença ativa" };
}
function licenseBannerHtml(className) {
  const { kind, text } = licenseBanner();
  return `<div id="license-status" class="${className} ${kind}">${esc(text)}</div>`;
}
async function checkLicense() {
  state.license = await window.tuga.checkLicense({ base: serviceBase(), mac: state.settings.mac, key: state.settings.key });
  return state.license;
}
async function recheckLicense() {
  if (state.route === "activation" || state.route === "splash") return;
  const license = await checkLicense();
  if (state.route === "activation" || state.route === "splash") return;
  if (license.status !== "active" && state.route !== "pairing") {
    showActivation();
    return;
  }
  updateLicenseBanner();
}
function updateLicenseBanner() {
  const element = $("#license-status");
  if (!element) return;
  const { kind, text } = licenseBanner();
  element.classList.remove("trial", "active", "problem");
  element.classList.add(kind);
  element.textContent = text;
}
function startApp() {
  state.route = "splash";
  state.license = null;
  state.licenseCheck = checkLicense().then((license) => {
    updateLicenseBanner();
    if (license.status === "active" && activePlaylist()) loadCatalog("live").catch(() => {
    });
  });
  showSplash(() => {
    showPairing();
    confirmCompletedUpdate().then(() => checkForUpdates(false)).catch(() => {
    });
  });
}
async function leavePairing(next) {
  if (!state.license) {
    $("#pair-status").textContent = "A verificar a licença…";
    await state.licenseCheck;
    if (state.route !== "pairing") return;
  }
  if (state.license.status !== "active") {
    showActivation();
    return;
  }
  state.settings.setupDone = true;
  await saveSettings();
  next();
}
function licenseProblem() {
  const { status, error, expiresAt } = state.license;
  if (error) return error;
  if (status === "inactive" && expiresAt && expiresAt <= Date.now()) return "O período de teste ou a licença terminou. Ativa a assinatura para continuares.";
  return "Este dispositivo não tem uma licença ativa.";
}
function showActivation() {
  state.route = "activation";
  releasePreview();
  closePlayer();
  document.querySelectorAll(".modal-backdrop").forEach((modal) => modal.remove());
  const id = state.license.deviceId;
  app.innerHTML = `<main class="activation">
    ${brandLockup()}
    <h1>Ativação do dispositivo</h1>
    <p>Trial gratuito de 10 dias; depois, 4,99 €/mês. Assina no portal com o MAC e a chave, ou introduz um código de ativação.</p>
    <div class="pair-field-row activation-id"><span class="pair-field-icon" aria-hidden="true">▣</span><div class="pair-field-content"><span class="pair-field-label">ID do dispositivo (UUID)</span><span class="pair-field-value">${esc(id)}</span></div><button class="pair-copy-btn" id="activation-copy">⧉ Copiar</button></div>
    <p class="activation-portal">Para assinar no portal: MAC ${esc(state.settings.mac)} · Chave ${esc(state.settings.key)}</p>
    <input id="activation-code" placeholder="Código de ativação" autocomplete="off" spellcheck="false">
    <p id="activation-status" role="status">${esc(licenseProblem())}</p>
    <div class="activation-actions"><button class="pair-btn outline" id="activation-submit">Ativar com código</button><button class="pair-btn outline" id="activation-retry">Verificar licença</button><button class="pair-btn outline" id="activation-portal">Abrir portal</button></div>
  </main>`;
  const status = $("#activation-status");
  const submit = $("#activation-submit");
  $("#activation-copy").onclick = async (event) => {
    await navigator.clipboard.writeText(id);
    event.target.textContent = "Copiado!";
  };
  submit.onclick = async () => {
    const code = $("#activation-code").value.trim();
    if (!code) {
      status.textContent = "Introduz o código de ativação.";
      return;
    }
    submit.disabled = true;
    status.textContent = "A validar o código…";
    const license = await window.tuga.activateLicense({ base: serviceBase(), code });
    submit.disabled = false;
    if (license.status === "active") {
      state.license = license;
      showPairing();
    } else status.textContent = license.error || "Não foi possível ativar o dispositivo.";
  };
  $("#activation-code").onkeydown = (event) => {
    if (event.key === "Enter") submit.click();
  };
  $("#activation-retry").onclick = async () => {
    status.textContent = "A verificar a licença…";
    if ((await checkLicense()).status === "active") showPairing();
    else if (state.route === "activation") status.textContent = licenseProblem();
  };
  $("#activation-portal").onclick = () => window.tuga.openExternal(serviceBase());
  portalRequest("/api/app/access").then(saveSettings).catch(() => {
  });
}
async function boot() {
  try {
    state.settings = await window.tuga.readSettings();
    state.playlists = state.settings.playlists || [];
    if (!state.settings.mac || !state.settings.key) {
      Object.assign(state.settings, randomDeviceIdentity());
      await saveSettings();
    }
    applyLanguage(state.settings.language);
    startApp();
  } catch (error) {
    showError(error.message || "Não foi possível iniciar a aplicação.");
  }
}
setInterval(() => recheckLicense().catch(() => {
}), LICENSE_RECHECK_MS);
window.addEventListener("DOMContentLoaded", boot);
;
const PLAY_ERROR = "Não foi possível reproduzir este conteúdo.";
const UNSUPPORTED_AUDIO = { AC3: "AC-3", EAC3: "E-AC-3", DTS: "DTS", TRUEHD: "TrueHD", "ac-3": "AC-3", "ec-3": "E-AC-3", dtsc: "DTS", dtsh: "DTS", dtsl: "DTS" };
const unsupportedAudio = (codec) => UNSUPPORTED_AUDIO[codec] || UNSUPPORTED_AUDIO[String(codec).split("/")[0]] || "";
const playerVideo = () => $("#player-video");
const playerOpen = () => !$("#player-overlay").classList.contains("hidden");
function showPlayerOverlay(playback) {
  state.playback = playback;
  const overlay = $("#player-overlay");
  overlay.classList.remove("hidden");
  overlay.classList.toggle("live", Boolean(playback.isLive));
  $("#player-title").textContent = playback.title;
  $("#player-epg").textContent = playback.subtitle || "";
  $("#player-error").textContent = "";
  $("#player-live-badge").textContent = playback.isLive ? "● LIVE" : "● VOD";
  $("#player-quality").textContent = "A detetar qualidade…";
  showTvVolume();
  updatePlayerFavorite();
  updatePlayerTimeline();
  showPlayerControls();
}
function updatePlayerFavorite() {
  const { item } = state.playback;
  const button = $("#player-favorite");
  button.classList.toggle("hidden", !item);
  if (item) button.textContent = isFavorite(item) ? "♥" : "♡";
}
function showPlayerQuality(video) {
  const { videoWidth: width, videoHeight: height } = video;
  $("#player-quality").textContent = !height ? "Qualidade indisponível" : isBeyond4K(video) ? "8K" : width >= 3800 || height >= 2160 ? "4K" : `${height}p`;
}
const isBeyond4K = ({ videoWidth, videoHeight }) => videoWidth > 4400 || videoHeight > 2400;
function playErrorMessage(video) {
  var _a, _b, _c, _d;
  const { width: videoWidth = video.videoWidth, height: videoHeight = video.videoHeight, codec = "" } = ((_b = (_a = state.playback) == null ? void 0 : _a.embedded) == null ? void 0 : _b.video) || {};
  if (isBeyond4K({ videoWidth, videoHeight })) return `Este vídeo é 8K (${videoWidth}×${videoHeight}) e esta TV não o conseguiu abrir. Procura a versão 4K ou Full HD.`;
  if (((_c = video.error) == null ? void 0 : _c.code) === 2) return "A ligação ao servidor falhou a meio do vídeo. Tenta de novo.";
  if (video.error && codec === "MPEGH/ISO/HEVC") return "Esta TV não consegue abrir vídeos HEVC (H.265). Procura outra versão deste vídeo.";
  if (video.error && codec === "AV1") return "Esta TV não consegue abrir vídeos AV1. Procura outra versão deste vídeo.";
  if (((_d = video.error) == null ? void 0 : _d.code) === 3) return "Esta TV não conseguiu descodificar a imagem deste vídeo.";
  return PLAY_ERROR;
}
function watchVideoStart(playback, video) {
  playback.startTimer = setTimeout(() => {
    if (state.playback !== playback || video.currentTime > (playback.startAt || 0) + 0.5 || video.paused || !isBeyond4K(video)) return;
    $("#player-error").textContent = playErrorMessage(video);
  }, 2e4);
}
function playMedia(playback) {
  stopPlayback();
  showPlayerOverlay(playback);
  const video = playerVideo();
  video.onloadedmetadata = () => {
    showPlayerQuality(video);
    clearTimeout(playback.startTimer);
    watchVideoStart(playback, video);
  };
  const release = attachStream(video, playback.url, playback.headers, (failure) => {
    if (state.playback === playback) $("#player-error").textContent = playbackError(PLAY_ERROR, failure, Boolean(playback.isLive));
  }, { live: playback.isLive || Boolean(playback.catchup) });
  playback.release = release;
  if (release.direct) watchEmbeddedTracks(playback, video);
  else playback.subtitleChoice = "auto";
}
function stopPlayback() {
  var _a, _b;
  const playback = state.playback;
  clearInterval(playback == null ? void 0 : playback.tracksTimer);
  (_a = playback == null ? void 0 : playback.dolby) == null ? void 0 : _a.stop();
  clearTimeout(playback == null ? void 0 : playback.startTimer);
  (_b = playback == null ? void 0 : playback.release) == null ? void 0 : _b.call(playback);
  clearSubtitles();
  state.playback = null;
}
function closePlayer() {
  if (document.fullscreenElement) document.exitFullscreen();
  document.querySelectorAll(".player-dialog").forEach((dialog) => dialog.remove());
  const wasOpen = playerOpen();
  $("#player-overlay").classList.add("hidden");
  if (returnSharedVideo()) return;
  stopPlayback();
  if (wasOpen && state.route === "live") {
    renderLivePreview();
    revealSelectedChannel();
  }
}
function openLivePlayer() {
  const channel = state.selectedChannel;
  if (!channel) return;
  state.liveQueue = state.liveFilteredChannels.includes(channel) ? state.liveFilteredChannels : state.liveChannels;
  const preview = $("#live-video");
  if (!preview || preview.readyState < 2 || !state.previewPlayer) {
    releasePreview();
    playLiveChannel(channel);
    return;
  }
  stopPlayback();
  showPlayerOverlay({ title: channel.title, isLive: true, item: channel, hls: state.previewPlayer.hls });
  const main = playerVideo();
  state.sharedVideo = { preview, main };
  main.replaceWith(preview);
  preview.id = "player-video";
  preview.volume = main.volume;
  preview.brightness = main.brightness;
  bindPlayerVideo(preview);
  showPlayerQuality(preview);
  preview.play().catch(() => {
  });
  updateLiveProgramme();
}
function playLiveChannel(channel) {
  playMedia({ title: channel.title, url: liveItemUrl(channel), isLive: true, headers: channel.headers || {}, item: channel });
  updateLiveProgramme();
}
function detachSharedVideo() {
  const shared = state.sharedVideo;
  state.sharedVideo = null;
  shared.preview.replaceWith(shared.main);
  shared.main.volume = shared.preview.volume;
  shared.preview.id = "live-video";
  shared.preview.ontimeupdate = shared.preview.onprogress = shared.preview.onplay = shared.preview.onpause = null;
  shared.preview.brightness = 1;
  return shared.preview;
}
function returnSharedVideo() {
  if (!state.sharedVideo) return false;
  const preview = detachSharedVideo();
  state.playback = null;
  const frame = state.route === "live" && $("#live-frame");
  if (!frame || !state.previewPlayer) {
    releasePreview();
    return false;
  }
  frame.prepend(preview);
  preview.play().catch(() => {
  });
  return true;
}
function moveLiveChannel(direction) {
  var _a;
  const queue = state.liveQueue || [];
  if (!((_a = state.playback) == null ? void 0 : _a.isLive) || queue.length < 2) return;
  const index = (queue.indexOf(state.selectedChannel) + direction + queue.length) % queue.length;
  if (state.sharedVideo) detachSharedVideo();
  releasePreview();
  setLiveChannel(queue[index]);
  playLiveChannel(queue[index]);
}
function revealSelectedChannel() {
  var _a;
  const index = state.liveFilteredChannels.indexOf(state.selectedChannel);
  while (index >= state.liveRenderedCount && state.liveRenderedCount < state.liveFilteredChannels.length) appendLiveChannelPage();
  (_a = $(`#live-channels [data-index="${index}"]`)) == null ? void 0 : _a.scrollIntoView({ block: "center" });
}
function showPlayerGuide() {
  const programmes = state.liveEpgProgrammes;
  if (!programmes.length) {
    showMessage("Programação", "A programação ainda não foi carregada ou não está disponível para este canal.");
    return;
  }
  const now = Date.now();
  playerDialog(`Programação — ${state.selectedChannel.title}`, programmes.map((item) => ({
    label: item.title,
    detail: `${liveProgrammeTime(item)}${item.desc ? `  ·  ${item.desc}` : ""}`,
    selected: item.start <= now && item.end > now,
    action: () => showMessage(item.title, `${liveProgrammeTime(item)}

${item.desc || "Sem descrição disponível."}`)
  })));
}
const isEnglish = () => state.settings.language === "en";
const preferredLanguages = () => isEnglish() ? ["en", "eng"] : ["pt", "por", "pob", "pt-pt", "pt-br"];
function trackName(track, fallback) {
  const label = String(track.label || track.name || "").trim();
  const code = String(track.language || track.lang || "").trim();
  let language = "";
  if (code && code !== "und") {
    try {
      language = new Intl.DisplayNames([isEnglish() ? "en" : "pt-PT"], { type: "language" }).of(code);
    } catch {
      language = code;
    }
  }
  const usable = label && !/handler$/i.test(label) ? label : "";
  if (usable && language && usable.toLowerCase() !== language.toLowerCase()) return `${usable} (${language})`;
  return usable || language || fallback;
}
function watchEmbeddedTracks(playback, video) {
  Object.assign(playback, { embedded: { ready: false, audio: [], subtitles: [] }, cues: [], subtitleChoice: "auto" });
  let next = 0;
  let reading = false;
  playback.tracksTimer = setInterval(async () => {
    var _a, _b;
    if (reading) return;
    reading = true;
    const data = await window.tuga.readTracks(next).catch(() => null);
    reading = false;
    if (!data || state.playback !== playback) return;
    next = data.next;
    playback.embedded = data;
    playback.cues.push(...data.cues);
    if (video.error) {
      if (data.video) $("#player-error").textContent = playErrorMessage(video);
      return;
    }
    showCues(video, data.cues, (_a = activeSubtitle()) == null ? void 0 : _a.id);
    if (playback.dolby || !data.ready || video.readyState < 1 || ((_b = video.audioTracks) == null ? void 0 : _b.length) !== 0) return;
    const dolby = data.audio.find((track) => track.dolby);
    if (dolby) {
      useDolbyTrack(playback, video, dolby.id);
      return;
    }
    const missing = data.audio.map((track) => unsupportedAudio(track.codec)).find(Boolean);
    if (missing) {
      $("#player-error").textContent = `Sem som: o áudio deste vídeo (${missing}) não é suportado nesta TV.`;
    }
  }, 500);
}
function useDolbyTrack(playback, video, id) {
  var _a, _b;
  if (((_a = playback.dolby) == null ? void 0 : _a.track) === id) return;
  (_b = playback.dolby) == null ? void 0 : _b.stop();
  [...video.audioTracks || []].forEach((track) => {
    track.enabled = false;
  });
  playback.dolby = startDolbyAudio(video, id, () => {
    if (state.playback === playback) $("#player-error").textContent = "Sem som: não foi possível descodificar o áudio deste vídeo.";
  });
}
function activeSubtitle() {
  const { embedded, subtitleChoice } = state.playback || {};
  if (!embedded || subtitleChoice === "off") return null;
  const usable = embedded.subtitles.filter((track) => track.supported);
  if (subtitleChoice !== "auto") return usable.find((track) => track.id === subtitleChoice) || null;
  return usable.find((track) => preferredLanguages().includes(track.language.toLowerCase())) || null;
}
function subtitleTrack(video) {
  video.tugaSubtitles || (video.tugaSubtitles = video.addTextTrack("subtitles", "Legendas"));
  video.tugaSubtitles.mode = "showing";
  return video.tugaSubtitles;
}
function showCues(video, cues, trackId) {
  if (trackId === void 0 || !cues.length) return;
  const track = subtitleTrack(video);
  for (const cue of cues) {
    if (cue.track !== trackId) continue;
    const text = cue.text.replace(/&/g, "&amp;").replace(/<(?!\/?[biu]>)/gi, "&lt;");
    track.addCue(new VTTCue(cue.start, cue.end, text));
  }
}
function clearSubtitles() {
  var _a;
  const track = playerVideo().tugaSubtitles;
  while ((_a = track == null ? void 0 : track.cues) == null ? void 0 : _a.length) track.removeCue(track.cues[0]);
}
const playbackHls = () => {
  var _a, _b, _c;
  return ((_b = (_a = state.playback) == null ? void 0 : _a.release) == null ? void 0 : _b.hls) || ((_c = state.playback) == null ? void 0 : _c.hls) || null;
};
function showAudioDialog() {
  var _a, _b, _c;
  const video = playerVideo();
  const engine = playbackHls();
  const options = [];
  if (engine) {
    engine.audioTracks.forEach((track, index) => options.push({
      label: trackName(track, `Faixa de áudio ${index + 1}`),
      selected: engine.audioTrack === index,
      action: () => {
        engine.audioTrack = index;
      }
    }));
  } else {
    [...video.audioTracks || []].forEach((track, index, tracks) => options.push({
      label: trackName(track, `Faixa de áudio ${index + 1}`),
      selected: track.enabled,
      action: () => {
        var _a2;
        (_a2 = state.playback.dolby) == null ? void 0 : _a2.stop();
        state.playback.dolby = null;
        tracks.forEach((other) => {
          other.enabled = other === track;
        });
      }
    }));
  }
  for (const track of ((_b = (_a = state.playback) == null ? void 0 : _a.embedded) == null ? void 0 : _b.audio) || []) {
    const codec = unsupportedAudio(track.codec);
    const { playback } = state;
    if (track.dolby) {
      options.push({
        label: trackName(track, "Faixa de áudio"),
        detail: codec,
        selected: ((_c = playback.dolby) == null ? void 0 : _c.track) === track.id,
        action: () => useDolbyTrack(playback, video, track.id)
      });
    } else if (codec) options.push({ label: trackName(track, "Faixa de áudio"), detail: `${codec}: não suportado nesta TV`, disabled: true });
  }
  if (options.length < 2) {
    showToast(video.readyState < 2 && !options.length ? "O vídeo ainda está a carregar as faixas. Tenta novamente dentro de momentos." : "Este vídeo não disponibiliza outras faixas de áudio.");
    return;
  }
  playerDialog("Áudio", options, "Faixa atualizada");
}
function showSubtitleDialog() {
  var _a;
  const playback = state.playback;
  const engine = playbackHls();
  const choice = playback.subtitleChoice || "auto";
  let options;
  if (engine) {
    options = engine.subtitleTracks.map((track, index) => ({
      label: trackName(track, `Legenda ${index + 1}`),
      selected: engine.subtitleTrack === index,
      action: () => {
        engine.subtitleDisplay = true;
        engine.subtitleTrack = index;
      }
    }));
    if (options.length) options.unshift({ label: "Desativadas", selected: engine.subtitleTrack < 0, action: () => {
      engine.subtitleTrack = -1;
    } });
  } else {
    const choose = (value) => () => {
      var _a2;
      playback.subtitleChoice = value;
      clearSubtitles();
      showCues(playerVideo(), playback.cues, (_a2 = activeSubtitle()) == null ? void 0 : _a2.id);
    };
    options = (((_a = playback.embedded) == null ? void 0 : _a.subtitles) || []).map((track, index) => ({
      label: trackName(track, `Legenda ${index + 1}`),
      selected: choice === track.id,
      action: choose(track.id),
      ...track.supported ? {} : { disabled: true, detail: "Legenda em imagem: não suportada nesta TV" }
    }));
    if (options.length) options.unshift(
      { label: "Automático", selected: choice === "auto", action: choose("auto") },
      { label: "Desativadas", selected: choice === "off", action: choose("off") }
    );
  }
  if (!options.length) options = nativeSubtitleOptions(playerVideo());
  if (!options.length) {
    showToast(playback.embedded && !playback.embedded.ready && playerVideo().readyState < 2 ? "O vídeo ainda está a carregar as faixas. Tenta novamente dentro de momentos." : "Este vídeo não disponibiliza legendas.");
    return;
  }
  playerDialog("Legendas", options, "Faixa atualizada");
}
function playerDialog(title, options, done = "") {
  const modal = document.createElement("div");
  modal.className = "modal-backdrop player-dialog";
  modal.innerHTML = `<div class="modal"><h2>${esc(title)}</h2><div class="player-options">${options.map((option, index) => `<button data-option="${index}" class="${option.selected ? "selected" : ""}" ${option.disabled ? "disabled" : ""}><span>${option.selected ? "✓" : ""}</span><div><b>${esc(option.label)}</b>${option.detail ? `<small>${esc(option.detail)}</small>` : ""}</div></button>`).join("")}</div>
    <div class="modal-actions"><button class="secondary" data-close>Fechar</button></div></div>`;
  modal.onclick = (event) => {
    const option = event.target.closest("[data-option]");
    if (option) {
      modal.remove();
      options[Number(option.dataset.option)].action();
      if (done) showToast(done);
    } else if (event.target === modal || event.target.closest("[data-close]")) modal.remove();
  };
  (document.fullscreenElement || document.body).append(modal);
  (modal.querySelector(".selected") || modal.querySelector("button:not(:disabled)")).focus();
  return modal;
}
function showToast(message) {
  var _a;
  (_a = document.querySelector(".toast")) == null ? void 0 : _a.remove();
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.setAttribute("role", "status");
  toast.textContent = message;
  (document.fullscreenElement || document.body).append(toast);
  setTimeout(() => toast.remove(), 3500);
}
function playerDuration() {
  const { catchup } = state.playback || {};
  if (catchup) return catchup.program.stop - catchup.program.start;
  const { duration } = playerVideo();
  return Number.isFinite(duration) ? duration : 0;
}
const playerPosition = () => {
  var _a, _b, _c, _d, _e;
  return (((_b = (_a = state.playback) == null ? void 0 : _a.catchup) == null ? void 0 : _b.offset) || 0) + ((_e = (_d = (_c = state.playback) == null ? void 0 : _c.catchup) == null ? void 0 : _d.skipTo) != null ? _e : playerVideo().currentTime);
};
function seekPlayer(seconds) {
  const playback = state.playback;
  const duration = playerDuration();
  if (!playback || playback.isLive || !duration) return;
  const target = Math.max(0, Math.min(duration, seconds));
  const video = playerVideo();
  if (!playback.catchup) {
    video.currentTime = target;
    return;
  }
  const local = target - playback.catchup.offset;
  playback.catchup.skipTo = local;
  if (skipInCatchup()) return;
  const { channel, program, timeZone } = playback.catchup;
  const offset = Math.min(Math.floor(target / 60), Math.ceil(duration / 60) - 1) * 60;
  playCatchup(channel, program, timeZone, offset);
  state.playback.catchup.skipTo = target - offset;
}
function skipInCatchup() {
  var _a;
  const catchup = (_a = state.playback) == null ? void 0 : _a.catchup;
  const video = playerVideo();
  if ((catchup == null ? void 0 : catchup.skipTo) === void 0 || video.readyState < 2) return false;
  const target = catchup.skipTo;
  delete catchup.skipTo;
  if (!video.canSeek || target < 0 || target > video.duration) return false;
  video.currentTime = target;
  return true;
}
function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  return `${hours ? `${hours}:` : ""}${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}
function updatePlayerTimeline() {
  if (!state.playback) return;
  const duration = state.playback.isLive ? 0 : playerDuration();
  const seek = $("#player-seek");
  seek.disabled = !duration;
  if (!seek.matches(":active")) seek.value = duration ? String(Math.round(playerPosition() / duration * 1e3)) : "0";
  $("#player-current-time").textContent = duration ? clock(playerPosition()) : state.playback.isLive ? "AO VIVO" : "00:00";
  $("#player-duration").textContent = duration ? clock(duration) : state.playback.isLive ? "LIVE" : "--:--";
}
let controlsTimer = 0;
let ignoreMovesUntil = 0;
function hidePlayerControls() {
  $("#player-overlay").classList.add("idle");
}
function showPlayerControls() {
  $("#player-overlay").classList.remove("idle");
  clearTimeout(controlsTimer);
  controlsTimer = setTimeout(() => {
    if (!playerOpen()) return;
    if (playerVideo().paused || document.querySelector(".player-dialog") || $("#player-error").textContent) showPlayerControls();
    else hidePlayerControls();
  }, 4e3);
}
function bindPlayerVideo(video) {
  video.ontimeupdate = updatePlayerTimeline;
  video.onprogress = skipInCatchup;
  video.onplay = () => {
    $("#player-play-pause").textContent = "Ⅱ";
  };
  video.onpause = () => {
    $("#player-play-pause").textContent = "▶";
  };
}
const togglePlayback = () => {
  const video = playerVideo();
  if (video.paused) video.play().catch(() => {
  });
  else video.pause();
};
bindPlayerVideo(playerVideo());
$("#player-close").onclick = closePlayer;
$("#player-play-pause").onclick = togglePlayback;
$("#player-previous").onclick = () => moveLiveChannel(-1);
$("#player-next").onclick = () => moveLiveChannel(1);
$("#player-back-15").onclick = () => seekPlayer(playerPosition() - 15);
$("#player-forward-15").onclick = () => seekPlayer(playerPosition() + 15);
$("#player-guide").onclick = showPlayerGuide;
$("#player-audio").onclick = showAudioDialog;
$("#player-subtitles").onclick = showSubtitleDialog;
$("#player-fullscreen").onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else $("#player-overlay").requestFullscreen().catch(() => {
  });
};
$("#player-favorite").onclick = async () => {
  const { item } = state.playback || {};
  if (!item) return;
  const added = await toggleFavorite(item);
  updatePlayerFavorite();
  if ($("#live-favorite") && item === state.selectedChannel) $("#live-favorite").innerHTML = added ? "♥&nbsp; Nos favoritos" : "♡&nbsp; Favoritos";
  showToast(added ? "Adicionado aos favoritos" : "Removido dos favoritos");
};
$("#player-seek").onchange = (event) => seekPlayer(playerDuration() * Number(event.target.value) / 1e3);
$("#volume-slider").oninput = (event) => {
  playerVideo().volume = Number(event.target.value) / 100;
  $("#volume-value").textContent = `${event.target.value}%`;
};
$("#brightness-slider").oninput = (event) => {
  playerVideo().brightness = Number(event.target.value) / 100;
  $("#brightness-value").textContent = `${event.target.value}%`;
};
let lastMouse = "";
$("#player-overlay").onmousemove = (event) => {
  const position = `${event.screenX},${event.screenY}`;
  if (position === lastMouse) return;
  lastMouse = position;
  if (Date.now() > ignoreMovesUntil) showPlayerControls();
};
$("#player-overlay").onclick = (event) => {
  if (event.target.tagName !== "TUGA-VIDEO" && event.target.id !== "player-overlay") return;
  if ($("#player-overlay").classList.contains("idle")) showPlayerControls();
  else {
    hidePlayerControls();
    ignoreMovesUntil = Date.now() + 500;
  }
};
window.addEventListener("keydown", (event) => {
  var _a;
  if (!playerOpen() || event.target.tagName === "INPUT") return;
  const dialog = document.querySelector(".modal-backdrop");
  if (dialog) {
    if (event.key === "Escape") dialog.remove();
    return;
  }
  const live = (_a = state.playback) == null ? void 0 : _a.isLive;
  const actions = {
    Escape: closePlayer,
    " ": togglePlayback,
    ...live ? { PageUp: () => moveLiveChannel(1), PageDown: () => moveLiveChannel(-1), ArrowRight: () => moveLiveChannel(1), ArrowLeft: () => moveLiveChannel(-1) } : { ArrowRight: () => seekPlayer(playerPosition() + 15), ArrowLeft: () => seekPlayer(playerPosition() - 15) }
  };
  if (!actions[event.key]) return;
  event.preventDefault();
  showPlayerControls();
  actions[event.key]();
});
;
const pageHeader = (title, extra = "") => `<header class="live-header"><button class="live-back" id="page-back" title="Voltar">‹</button><h1>${esc(title)}</h1>${extra}<span class="live-dot">●</span></header>`;
function openPage(route, className, html, back) {
  state.route = route;
  releasePreview();
  app.innerHTML = `<main class="live-page ${className}">${html}</main>`;
  $("#page-back").onclick = back;
}
function pagedList(root, items, render, size = 120) {
  let count = 0;
  const more = () => {
    const page = items.slice(count, count + size);
    if (!page.length) return;
    root.insertAdjacentHTML("beforeend", page.map((item, index) => render(item, count + index)).join(""));
    count += page.length;
    if (root.clientHeight && root.scrollHeight <= root.clientHeight) more();
  };
  root.innerHTML = "";
  root.scrollTop = 0;
  root.onscroll = () => {
    if (root.scrollTop + root.clientHeight >= root.scrollHeight - 600) more();
  };
  more();
  return { showUntil(position) {
    while (count < items.length && root.scrollHeight - root.clientHeight < position) more();
    root.scrollTop = position;
  } };
}
const savedKey = (item) => item.kind === "live" ? item.id : `${item.kind}:${item.id}`;
const isFavorite = (item) => (state.settings.favorites || []).includes(savedKey(item));
async function toggleFavorite(item) {
  const ids = new Set(state.settings.favorites || []);
  const added = !ids.delete(savedKey(item));
  if (added) ids.add(savedKey(item));
  state.settings.favorites = [...ids];
  await saveSettings();
  return added;
}
function savedItems(which, items) {
  const keys = state.settings[which] || [];
  if (!keys.length) return [];
  const ids = new Set(keys);
  keys.forEach((key) => ids.add(String(key).slice(String(key).indexOf(":") + 1)));
  const known = /* @__PURE__ */ new Map();
  for (const item of items) if (ids.has(item.id)) known.set(savedKey(item), item);
  return keys.map((key) => known.get(key)).filter(Boolean);
}
const LIBRARY = {
  movie: { catalog: "movies", title: "Filmes", recent: "Retomar para assistir", search: "Pesquisar filmes" },
  series: { catalog: "series", title: "Séries", recent: "Visualizado recentemente", search: "Pesquisar série" }
};
const titleOrder = new Intl.Collator("pt", { sensitivity: "base", numeric: true });
function showCatalog(title, keep = false) {
  var _a;
  const kind = title === "Filmes" ? "movie" : "series";
  const info = LIBRARY[kind];
  const previous = keep && ((_a = state.library) == null ? void 0 : _a.kind) === kind ? state.library : null;
  const library = state.library = previous || { kind, items: [], counts: /* @__PURE__ */ new Map(), category: "Todo", query: "", categoryQuery: "", byName: false, scroll: 0 };
  openPage(kind, "library-page", `${pageHeader(info.title, `<input id="library-search" class="live-search library-search" placeholder="${info.search}     ⌕">`)}
    <section class="library-layout">
      <div class="live-col"><input id="library-category-search" class="live-search" placeholder="Pesquisar categoria     ⌕"><div class="live-scroll" id="library-categories"></div></div>
      <div class="live-col">
        <div class="library-controls"><button id="library-sort"></button><strong id="library-category"></strong></div>
        <div class="live-scroll library-grid" id="library-grid"></div>
      </div>
    </section>`, showHome);
  $("#library-search").value = library.query;
  $("#library-category-search").value = library.categoryQuery;
  $("#library-search").oninput = debounce(() => {
    var _a2;
    library.query = ((_a2 = $("#library-search")) == null ? void 0 : _a2.value) || "";
    renderLibraryGrid();
  });
  $("#library-category-search").oninput = (event) => {
    library.categoryQuery = event.target.value;
    renderLibraryCategories();
  };
  $("#library-sort").onclick = () => {
    library.byName = !library.byName;
    renderLibraryGrid();
  };
  $("#library-categories").onclick = (event) => {
    const row = event.target.closest("[data-category]");
    if (!row) return;
    library.category = row.dataset.category;
    renderLibraryCategories();
    renderLibraryGrid();
  };
  const grid = $("#library-grid");
  grid.addEventListener("error", (event) => event.target.remove(), true);
  grid.onclick = (event) => {
    const card = event.target.closest("[data-index]");
    if (!card) return;
    library.scroll = grid.scrollTop;
    showDetail(library.shown[Number(card.dataset.index)], () => showCatalog(info.title, true));
  };
  const draw = (message) => {
    library.message = message;
    renderLibraryCategories();
    renderLibraryGrid(library.scroll);
  };
  draw(library.items.length ? "" : "A carregar o catálogo…");
  loadCatalog(info.catalog).then((items) => {
    if (state.library !== library || state.route !== kind) return;
    if (items === library.items && items.length) return;
    library.items = items;
    library.counts = categoryCounts(items);
    draw("");
  }, (error) => {
    if (state.library === library && state.route === kind) draw(error.message);
  });
}
function renderLibraryCategories() {
  const { kind, items, counts, category, categoryQuery } = state.library;
  const root = $("#library-categories");
  if (!root) return;
  const rows = [
    [LIBRARY[kind].recent, savedItems("history", items).length],
    ["Todo", items.length],
    ["Favorito", savedItems("favorites", items).length],
    ...counts
  ].filter(([name]) => name.toLowerCase().includes(categoryQuery.toLowerCase()));
  const scroll = root.scrollTop;
  root.innerHTML = rows.map(([name, count]) => `<button class="live-row ${name === category ? "selected" : ""}" data-category="${esc(name)}">${esc(name)}&nbsp;&nbsp; ${count}</button>`).join("");
  root.scrollTop = scroll;
}
function posterCard(item, index) {
  return `<button class="library-card" data-index="${index}"><span class="library-poster"><b>${esc(item.title)}</b>${item.logo ? `<img loading="lazy" decoding="async" src="${esc(item.logo)}" alt="">` : ""}${item.rating ? `<i>★ ${Number(item.rating).toFixed(1)}</i>` : ""}</span><span class="library-title">${esc(item.title)}</span></button>`;
}
function renderLibraryGrid(scroll = 0) {
  const library = state.library;
  const grid = $("#library-grid");
  if (!grid) return;
  const { kind, items, category } = library;
  const query = library.query.toLowerCase();
  const stored = { [LIBRARY[kind].recent]: "history", Favorito: "favorites" }[category];
  let shown = stored ? savedItems(stored, items) : category === "Todo" ? items : items.filter((item) => item.category === category);
  if (query) shown = shown.filter((item) => item.title.toLowerCase().includes(query));
  if (library.byName) shown = [...shown].sort((a, b) => titleOrder.compare(a.title, b.title));
  library.shown = shown;
  $("#library-sort").textContent = library.byName ? "Ordenar por nome  ⌄" : "Ordenar por número  ⌄";
  $("#library-category").textContent = category;
  const list = pagedList(grid, shown, posterCard, 60);
  if (!shown.length) {
    grid.innerHTML = `<div class="live-empty">${esc(library.message || (stored ? "Ainda não tens conteúdos nesta lista." : "Não há títulos nesta categoria da lista ativa."))}</div>`;
  } else if (scroll) list.showUntil(scroll);
}
const NO_DETAILS = "Detalhes deste conteúdo indisponíveis.";
function showDetail(item, back) {
  const series = item.kind === "series";
  addHistory(savedKey(item));
  openPage("detail", "detail-page", `<header class="detail-top"><button class="live-back" id="page-back" title="Voltar">‹</button><strong>${series ? "Série" : "Filme"}</strong></header>
    <section class="detail-hero">
      <div class="detail-poster" id="detail-poster"><b>${esc(item.title.toUpperCase())}</b></div>
      <div class="detail-body">
        <div class="detail-heading"><h1>${esc(item.title)}</h1><span id="detail-rating"></span></div>
        <p id="detail-metadata">${esc(item.category)}</p>
        <div id="detail-synopsis">${NO_DETAILS}</div>
        <div class="detail-actions"><button id="detail-play">▶  Reproduzir</button><button id="detail-trailer">▷  Trailer</button><button id="detail-favorite"></button></div>
      </div>
    </section>
    ${series ? `<section class="detail-episodes" id="detail-episodes"><div class="detail-selects"><label>TEMPORADA<select id="detail-season" disabled></select></label><label>EPISÓDIO<select id="detail-episode" disabled></select></label></div><p id="detail-selected">A carregar temporadas e episódios…</p></section>` : ""}`, back);
  const page = $(".detail-page");
  const current = () => page.isConnected;
  const detail = { episode: null, trailer: "" };
  const favoriteText = () => {
    $("#detail-favorite").textContent = isFavorite(item) ? "♥  Nos favoritos" : "♡  Favoritos";
  };
  const poster = (address) => {
    if (!address) return;
    const image = new Image();
    image.alt = "";
    image.onload = () => {
      if (current()) $("#detail-poster").replaceChildren(image);
    };
    image.src = address;
  };
  const rating = (value) => {
    if (Number(value) > 0) $("#detail-rating").textContent = `★  ${Number(value).toFixed(1)}`;
  };
  favoriteText();
  poster(item.logo);
  rating(item.rating);
  $("#detail-favorite").onclick = async () => {
    await toggleFavorite(item);
    if (current()) favoriteText();
  };
  $("#detail-trailer").onclick = () => {
    if (detail.trailer) window.tuga.openExternal(detail.trailer);
    else showMessage("Trailer", "Não há trailer disponível para este título.");
  };
  $("#detail-play").onclick = () => {
    if (!series) {
      playMedia({ title: item.title, url: vodItemUrl(item), headers: item.headers, item });
      return;
    }
    if (!detail.episode) {
      showMessage("Reprodução", "Seleciona um episódio ou confirma se a lista fornece o endereço de vídeo.");
      return;
    }
    const { code, title, url } = detail.episode;
    playMedia({ title: `${item.title}  ·  ${code}`, subtitle: title, url, headers: item.headers, item });
  };
  if (series && item.url) {
    detail.episode = { code: "S01E01", title: item.title, url: item.url };
    $("#detail-episodes").remove();
    return;
  }
  if (!xtreamSource()) return;
  xtreamAction(series ? "get_series_info" : "get_vod_info", { [series ? "series_id" : "vod_id"]: item.id }).then((data) => {
    if (!current()) return;
    applyDetailInfo(data, item, detail, poster, rating);
    if (series) showEpisodes(data.episodes, detail);
  }, (error) => {
    if (current() && series) $("#detail-episodes").innerHTML = `<p>${esc(error.message)}</p>`;
  });
}
function applyDetailInfo(data, item, detail, poster, rating) {
  const info = Array.isArray(data.info) ? {} : data.info || data;
  const first = (...keys) => {
    var _a;
    for (const key of keys) {
      const value = String((_a = Array.isArray(info[key]) ? info[key][0] : info[key]) != null ? _a : "").trim();
      if (value && value !== "null" && value !== "0") return value;
    }
    return "";
  };
  const director = first("director");
  const metadata = [
    first("genre", "category") || item.category,
    first("releasedate", "releaseDate", "release_date", "year"),
    first("duration", "runtime"),
    director && `Realização: ${director}`
  ].filter(Boolean);
  $("#detail-metadata").textContent = metadata.join("  ·  ");
  const cast = first("cast", "actors");
  $("#detail-synopsis").textContent = (first("plot", "description", "overview") || NO_DETAILS) + (cast ? `

Elenco: ${cast}` : "");
  rating(first("rating", "rating_5based", "tmdb_rating"));
  poster(first("movie_image", "cover_big", "cover", "stream_icon", "poster"));
  const trailer = first("youtube_trailer", "trailer");
  if (/^[\w-]{11}$/.test(trailer)) detail.trailer = `https://www.youtube.com/watch?v=${trailer}`;
  else if (/^https:\/\/(www\.youtube\.com|youtu\.be)\//.test(trailer)) detail.trailer = trailer;
}
function showEpisodes(map, detail) {
  const source = xtreamSource();
  const number = (value, fallback) => {
    const digits = String(value != null ? value : "").replace(/\D/g, "");
    return digits ? Number(digits) : fallback;
  };
  const pad = (value) => String(value).padStart(2, "0");
  const seasons = Object.entries(map || {}).map(([key, episodes]) => {
    var _a;
    const list = Array.isArray(episodes) ? episodes : Object.values(episodes || {});
    const season = number(Array.isArray(map) ? (_a = list[0]) == null ? void 0 : _a.season : key, 0);
    return { season, episodes: list.filter((episode) => episode == null ? void 0 : episode.id).map((episode, index) => {
      const position = number(episode.episode_num, index + 1);
      return {
        code: `S${pad(season)}E${pad(position)}`,
        title: episode.title || `Episódio ${position}`,
        url: `${source.server}/series/${enc(source.username)}/${enc(source.password)}/${enc(episode.id)}.${enc(episode.container_extension || "mp4")}`
      };
    }) };
  }).filter((entry) => entry.episodes.length).sort((a, b) => a.season - b.season);
  if (!seasons.length) {
    $("#detail-episodes").innerHTML = "<p>Esta série não tem episódios disponíveis.</p>";
    return;
  }
  const seasonSelect = $("#detail-season");
  const episodeSelect = $("#detail-episode");
  const chooseEpisode = () => {
    detail.episode = seasons[seasonSelect.selectedIndex].episodes[episodeSelect.selectedIndex];
    $("#detail-selected").textContent = `${detail.episode.code}  ·  ${detail.episode.title}`;
    $("#detail-play").textContent = `▶  ${detail.episode.code}`;
  };
  const chooseSeason = () => {
    episodeSelect.innerHTML = seasons[seasonSelect.selectedIndex].episodes.map((episode) => `<option>${esc(episode.code)}  ·  ${esc(episode.title)}</option>`).join("");
    chooseEpisode();
  };
  seasonSelect.innerHTML = seasons.map(({ season }) => `<option>${season ? `Temporada ${pad(season)}` : "Especiais"}</option>`).join("");
  seasonSelect.disabled = episodeSelect.disabled = false;
  seasonSelect.onchange = chooseSeason;
  episodeSelect.onchange = chooseEpisode;
  chooseSeason();
}
const CATCHUP_ALL = "Todos";
const CATCHUP_PROMPT = "Seleciona um canal para ver os programas que já deram.";
const catchupDays = (channel) => Number(channel.tv_archive_duration || channel.catchupDays) || 0;
function showCatchup() {
  const catchup = state.catchup = { channels: [], counts: /* @__PURE__ */ new Map(), category: CATCHUP_ALL, query: "", channel: null };
  openPage("catchup", "catchup-page", `${pageHeader("Catch Up", '<span class="catchup-status" id="catchup-status">A carregar canais com programas anteriores…</span>')}
    <section class="catchup-layout">
      <div class="live-col catchup-panel"><input id="catchup-category-search" class="live-search" placeholder="Pesquisar categoria     ⌕"><div class="live-scroll" id="catchup-categories"></div></div>
      <div class="live-col catchup-panel"><input id="catchup-search" class="live-search" placeholder="Pesquisar canais     ⌕"><div class="live-scroll" id="catchup-channels"></div></div>
      <div class="live-col catchup-panel"><h2 id="catchup-heading">Programas anteriores</h2><div class="live-scroll" id="catchup-programs"></div></div>
    </section>`, showHome);
  $("#catchup-category-search").oninput = renderCatchupCategories;
  $("#catchup-search").oninput = debounce(renderCatchupChannels);
  $("#catchup-categories").onclick = (event) => {
    const row = event.target.closest("[data-category]");
    if (!row) return;
    Object.assign(catchup, { category: row.dataset.category, channel: null });
    renderCatchupCategories();
    renderCatchupChannels();
    showCatchupMessage(CATCHUP_PROMPT);
  };
  $("#catchup-channels").onclick = (event) => {
    const row = event.target.closest("[data-index]");
    if (row) selectCatchupChannel(catchup.shown[Number(row.dataset.index)]);
  };
  $("#catchup-programs").onclick = (event) => {
    const row = event.target.closest("[data-program]");
    if (row) playCatchup(catchup.channel, catchup.programs[Number(row.dataset.program)], catchup.timeZone);
  };
  const fail = (message) => {
    $("#catchup-status").textContent = message;
    showCatchupMessage(message);
  };
  loadCatalog("live").then((items) => {
    if (state.route !== "catchup" || state.catchup !== catchup) return;
    if (!xtreamSource()) {
      fail("Esta lista não fornece a informação Catch Up do servidor Xtream.");
      return;
    }
    catchup.channels = items.filter((item) => Number(item.tv_archive) > 0).sort((a, b) => titleOrder.compare(a.title, b.title));
    catchup.counts = new Map([...categoryCounts(catchup.channels)].sort((a, b) => titleOrder.compare(a[0], b[0])));
    $("#catchup-status").textContent = `${catchup.channels.length} canais com Catch Up em ${catchup.counts.size} categorias`;
    renderCatchupCategories();
    renderCatchupChannels();
    showCatchupMessage(CATCHUP_PROMPT);
  }, (error) => {
    if (state.route === "catchup" && state.catchup === catchup) fail(error.message);
  });
}
function renderCatchupCategories() {
  const { channels, counts, category } = state.catchup;
  const root = $("#catchup-categories");
  if (!root) return;
  const query = $("#catchup-category-search").value.toLowerCase();
  const scroll = root.scrollTop;
  root.innerHTML = [[CATCHUP_ALL, channels.length], ...counts].filter(([name]) => name.toLowerCase().includes(query)).map(([name, count]) => `<button class="live-row ${name === category ? "selected" : ""}" data-category="${esc(name)}">${esc(name)}&nbsp;&nbsp; ${count}</button>`).join("");
  root.scrollTop = scroll;
}
function renderCatchupChannels() {
  const catchup = state.catchup;
  const root = $("#catchup-channels");
  if (!root) return;
  const query = $("#catchup-search").value.toLowerCase();
  catchup.shown = catchup.channels.filter((channel) => (catchup.category === CATCHUP_ALL || channel.category === catchup.category) && channel.title.toLowerCase().includes(query));
  pagedList(root, catchup.shown, (channel, index) => {
    const days = catchupDays(channel);
    return `<button class="live-row catchup-channel ${channel === catchup.channel ? "selected" : ""}" data-index="${index}">▮&nbsp; ${esc(channel.title)}${days ? `<small>Programas guardados: ${days} ${days === 1 ? "dia" : "dias"}</small>` : ""}</button>`;
  });
  if (!catchup.shown.length) root.innerHTML = '<div class="live-empty">Não há canais nesta categoria.</div>';
}
function showCatchupMessage(message, heading = "Programas anteriores") {
  $("#catchup-heading").textContent = heading;
  $("#catchup-programs").innerHTML = `<div class="live-guide-empty">${esc(message)}</div>`;
}
async function selectCatchupChannel(channel) {
  var _a, _b;
  const catchup = state.catchup;
  catchup.channel = channel;
  document.querySelectorAll("#catchup-channels [data-index]").forEach((row) => row.classList.toggle("selected", catchup.shown[Number(row.dataset.index)] === channel));
  const heading = `${channel.title} — programas anteriores`;
  showCatchupMessage("A carregar a programação…", heading);
  const current = () => state.route === "catchup" && state.catchup === catchup && catchup.channel === channel;
  try {
    const source = xtreamSource();
    catchup.timeZone || (catchup.timeZone = ((_b = (_a = await requestJson(apiBase(source)).catch(() => ({}))) == null ? void 0 : _a.server_info) == null ? void 0 : _b.timezone) || "UTC");
    const data = await xtreamAction("get_simple_data_table", { stream_id: channel.stream_id });
    if (!current()) return;
    const now = Date.now() / 1e3;
    const days = catchupDays(channel);
    const oldest = days ? now - days * 86400 : 0;
    const programs = (Array.isArray(data) ? data : data.epg_listings || []).map((entry) => ({
      title: decodeEpg(entry.title),
      description: decodeEpg(entry.description),
      start: Number(entry.start_timestamp) || 0,
      stop: Number(entry.stop_timestamp) || 0
    })).filter(({ title, start, stop }) => title && start > 0 && stop > start && stop <= now && start >= oldest).sort((a, b) => b.start - a.start);
    if (!programs.length) {
      showCatchupMessage("Não há programas anteriores disponíveis para este canal.", heading);
      return;
    }
    catchup.programs = programs;
    pagedList($("#catchup-programs"), programs, (program, index) => `<button class="live-guide-item catchup-program" data-program="${index}"><span class="live-guide-title">${esc(program.title)}</span><span class="catchup-time">${catchupTime(program)}</span>${program.description ? `<span class="live-guide-desc">${esc(program.description)}</span>` : ""}</button>`);
  } catch (error) {
    if (current()) showCatchupMessage(error.message, heading);
  }
}
const catchupTime = (program) => `${formatTime(program.start * 1e3, true).replace(",", "")} - ${formatTime(program.stop * 1e3)}`;
function timeshiftStart(seconds, timeZone) {
  const format = (zone) => new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(seconds * 1e3));
  let parts;
  try {
    parts = format(timeZone);
  } catch {
    parts = format("UTC");
  }
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}:${get("hour")}-${get("minute")}`;
}
function playCatchup(channel, program, timeZone, offset = 0) {
  const source = xtreamSource();
  const minutes = Math.max(1, Math.ceil((program.stop - program.start - offset) / 60));
  playMedia({
    title: channel.title,
    subtitle: `${program.title}  ·  ${catchupTime(program)}`,
    url: `${source.server}/timeshift/${enc(source.username)}/${enc(source.password)}/${minutes}/${timeshiftStart(program.start + offset, timeZone)}/${enc(channel.stream_id)}.ts`,
    catchup: { channel, program, timeZone, offset }
  });
}
async function showSaved(which) {
  openPage(which, "saved-page", `${pageHeader("A minha coleção")}
    <nav class="saved-tabs"><button data-tab="favorites">♥  Favoritos</button><button data-tab="history">◷  Histórico</button></nav>
    <div class="live-scroll" id="saved-rows"><div class="live-empty">A carregar…</div></div>`, showHome);
  app.querySelectorAll("[data-tab]").forEach((tab) => {
    tab.classList.toggle("selected", tab.dataset.tab === which);
    tab.onclick = () => showSaved(tab.dataset.tab);
  });
  const keys = state.settings[which] || [];
  const needed = [...new Set(keys.map((key) => key.startsWith("movie:") ? "movies" : key.startsWith("series:") ? "series" : "live"))];
  const page = $(".saved-page");
  const groups = await Promise.all(needed.map((kind) => loadCatalog(kind).catch(() => [])));
  if (!page.isConnected) return;
  const items = savedItems(which, groups.flat());
  const rows = $("#saved-rows");
  const names = { live: "TV ao vivo", movie: "Filmes", series: "Séries" };
  pagedList(rows, items, (item, index) => `<div class="saved-row" data-index="${index}" role="button" tabindex="0"><div><b>${esc(item.title)}</b><small>${names[item.kind]}  ·  ${esc(item.category)}</small></div>${which === "favorites" ? '<button data-remove title="Remover dos favoritos">♥</button>' : ""}</div>`);
  if (!items.length) rows.innerHTML = `<div class="live-empty">${which === "favorites" ? "Ainda não tens favoritos. Adiciona canais no ecrã TV ao vivo." : "O histórico aparece aqui quando abrires canais ou conteúdos."}</div>`;
  const open = async (event) => {
    const row = event.target.closest("[data-index]");
    if (!row) return;
    const item = items[Number(row.dataset.index)];
    if (event.target.closest("[data-remove]")) {
      await toggleFavorite(item);
      showSaved(which);
      return;
    }
    if (item.kind !== "live") {
      showDetail(item, () => showSaved(which));
      return;
    }
    state.liveQueue = items.filter((entry) => entry.kind === "live");
    setLiveChannel(item);
    playLiveChannel(item);
  };
  rows.onclick = open;
  rows.onkeydown = (event) => {
    if (event.key === "Enter" && event.target.matches(".saved-row")) open(event);
  };
}
const STREAM_FORMATS = [["auto", "Automático (recomendado)"], ["hls", "HLS"], ["mpegts", "MPEG-TS"]];
function showSettings() {
  const items = [
    ["▤", "Listas de reprodução", () => showPlaylists(showSettings)],
    ["⌂", "Conta e dispositivo", showPairing],
    ["↻", "Atualizar agora", () => checkForUpdates(true)],
    ["⇄", "Formato de transmissão", showStreamFormat],
    ["文", "Idioma", showLanguage],
    ["▶", "TV ao vivo", showLive],
    ["ⓘ", "Versão da aplicação", async () => showSettingsInfo("Versão da aplicação", `TugaIPTV
Versão ${await window.tuga.version()}`)],
    ["?", "Ajuda e FAQ", () => showSettingsInfo("Ajuda e FAQ", "Adiciona ou gere as tuas listas em Listas de reprodução.\n\nO endereço e o código do dispositivo estão em Conta e dispositivo.")]
  ];
  openPage("settings", "settings-page", `${pageHeader("Definições")}
    <section class="settings-grid">${items.map(([symbol, title], index) => `<button data-setting="${index}"><span>${symbol}</span><b>${title}</b></button>`).join("")}</section>`, showHome);
  app.querySelectorAll("[data-setting]").forEach((button) => {
    button.onclick = items[Number(button.dataset.setting)][2];
  });
}
const settingsSubpage = (title, html) => openPage("settings", "settings-page", `${pageHeader(title)}<section class="settings-content">${html}</section>`, showSettings);
const showSettingsInfo = (title, message) => settingsSubpage(title, `<div class="settings-card">${esc(message)}</div>`);
function settingsOptions(title, description, options, selected, choose) {
  settingsSubpage(title, `<p>${esc(description)}</p>${options.map(([value, name]) => `<button class="settings-option ${value === selected ? "selected" : ""}" data-value="${value}"><span>${value === selected ? "✓" : ""}</span><b>${name}</b></button>`).join("")}`);
  app.querySelectorAll("[data-value]").forEach((button) => {
    button.onclick = () => choose(button.dataset.value);
  });
}
function showStreamFormat() {
  settingsOptions(
    "Formato de transmissão",
    "Escolhe como a aplicação pede o vídeo aos canais.\nAutomático mantém o endereço original da lista.",
    STREAM_FORMATS,
    state.settings.streamFormat || "auto",
    async (value) => {
      state.settings.streamFormat = value;
      await saveSettings();
      showStreamFormat();
      showToast("Formato alterado. Aplica-se ao próximo canal.");
    }
  );
}
function showLanguage() {
  settingsOptions(
    "Idioma da aplicação",
    "Escolhe o idioma da aplicação. A alteração aplica-se aos ecrãs da app.",
    [["pt", "Português"], ["en", "English"]],
    isEnglish() ? "en" : "pt",
    async (value) => {
      state.settings.language = value;
      await saveSettings();
      applyLanguage(value);
      showSettings();
      showToast(value === "en" ? "Language changed to English." : "Idioma alterado para Português.");
    }
  );
}
;
const playlistType = (item) => item.type === "xtream" ? "Xtream Codes" : "URL M3U";
function showPlaylists(back = showHome) {
  state.playlistsBack = back;
  renderPlaylists();
  if (activePlaylist()) preloadCatalogs();
  syncPlaylists(false);
}
function renderPlaylists() {
  openPage("playlists", "playlists-page", `
    <header class="playlists-header">
      <button id="page-back" class="playlists-back" title="Voltar">‹</button><h1>Listas de reprodução</h1>
      <button id="sync-playlists" class="outline-button"></button><button id="add-playlist" class="outline-button">＋  Adicionar lista</button>
    </header>
    <p class="playlists-intro">Adiciona a tua lista ou toca Atualizar para importar uma lista guardada no portal. As listas existentes mantêm-se quando atualizas a app.</p>
    <div class="playlists-rows">${state.playlists.map((item) => {
    const active = item.id === state.settings.activeId;
    return `<div class="playlist-row${active ? " active" : ""}" data-id="${esc(item.id)}">
        <span class="playlist-icon">♫</span>
        <div class="playlist-text"><b translate="no">${esc(item.name || "Lista IPTV")}</b><small>${playlistType(item)}${active ? "  •  <span>Ativa</span>" : ""}<span data-expiry="${esc(item.id)}"></span></small></div>
        <button class="outline-button" data-use>${active ? "Ativa" : "Usar"}</button>
        <button class="playlist-action" data-edit title="Editar">✎</button>
        <button class="playlist-action remove" data-delete title="Remover">×</button>
      </div>`;
  }).join("") || '<p class="playlists-empty">Ainda não tens listas. Toca em ‘Adicionar lista’ para começar.</p>'}</div>`, () => state.playlistsBack());
  refreshExpiry(state.playlists);
  updateSyncButton();
  $("#sync-playlists").onclick = () => syncPlaylists(true);
  $("#add-playlist").onclick = choosePlaylistType;
  $(".playlists-rows").onclick = (event) => {
    const button = event.target.closest("button");
    const item = button && state.playlists.find((playlist) => playlist.id === button.closest(".playlist-row").dataset.id);
    if (!item) return;
    if ("edit" in button.dataset) showPlaylistDialog(item);
    else if ("delete" in button.dataset) confirmRemovePlaylist(item);
    else {
      button.disabled = true;
      usePlaylist(item);
    }
  };
}
const refreshPlaylistsPage = () => {
  if (state.route === "playlists") renderPlaylists();
};
function updateSyncButton() {
  const button = $("#sync-playlists");
  if (!button) return;
  button.disabled = Boolean(state.syncingPlaylists);
  button.textContent = state.syncingPlaylists ? "A sincronizar…" : "↻  Atualizar";
}
async function syncPlaylists(notify) {
  if (state.syncingPlaylists) return;
  state.syncingPlaylists = true;
  updateSyncButton();
  const before = activePlaylist();
  let message = "Listas do portal atualizadas.";
  try {
    await syncPortalPlaylists();
    if (!notify && before && before.source !== "site" && state.playlists.some((item) => item.id === before.id)) {
      state.settings.activeId = before.id;
      await saveSettings();
    }
  } catch (error) {
    message = error.message || "Falha ao sincronizar.";
  }
  state.syncingPlaylists = false;
  if (state.route !== "playlists") return;
  renderPlaylists();
  if (notify) showToast(message);
  if (((before == null ? void 0 : before.id) || "") !== (state.settings.activeId || "") && !document.querySelector(".modal-backdrop")) loadActivePlaylist();
}
async function usePlaylist(item) {
  try {
    if (item.source === "site") {
      await portalRequest(`/api/playlists/${enc(item.id)}/active`, "PUT");
      await syncPortalPlaylists();
    } else {
      state.settings.activeId = item.id;
      await saveSettings();
    }
  } catch (error) {
    refreshPlaylistsPage();
    showToast(error.message);
    return;
  }
  if (state.route !== "playlists") return;
  showToast(`Lista ativa: ${item.name}`);
  loadActivePlaylist();
}
function playlistModal(className, html) {
  const modal = document.createElement("div");
  modal.className = "modal-backdrop playlist-modal";
  modal.innerHTML = `<div class="modal ${className}">${html}</div>`;
  modal.onkeydown = (event) => {
    if (event.key === "Escape") modal.remove();
  };
  modal.onclick = (event) => {
    if (event.target.closest("[data-close]")) modal.remove();
  };
  document.body.append(modal);
  return modal;
}
function choosePlaylistType() {
  const modal = playlistModal("playlist-types", `<h2>Que tipo de lista queres adicionar?</h2>
    <button data-type="m3u">URL M3U</button><button data-type="xtream">Xtream Codes API</button>
    <div class="modal-actions"><button class="text-button" data-close>Fechar</button></div>`);
  modal.querySelectorAll("[data-type]").forEach((button) => {
    button.onclick = () => {
      modal.remove();
      showPlaylistDialog(null, button.dataset.type);
    };
  });
  modal.querySelector("[data-type]").focus();
}
const PLAYLIST_FIELDS = {
  m3u: [["name", "Nome da lista", "Ex.: A minha lista"], ["url", "URL M3U", "https://servidor/lista.m3u"]],
  xtream: [
    ["name", "Nome da lista", "Ex.: A minha lista"],
    ["server", "Endereço do servidor", "https://servidor:porta"],
    ["username", "Utilizador", "Utilizador Xtream"],
    ["password", "Palavra-passe", "Palavra-passe Xtream"]
  ]
};
function showPlaylistDialog(existing, type = (existing == null ? void 0 : existing.type) || "m3u") {
  const modal = playlistModal("playlist-dialog", `<h2>${existing ? "Editar lista de reprodução" : "Adicionar lista de reprodução"}</h2>
    <div class="playlist-tabs"><button class="outline-button" data-tab="m3u">URL M3U</button><button class="outline-button" data-tab="xtream">Xtream Codes API</button></div>
    <form class="playlist-form"><div id="playlist-fields"></div>
      <p>${(existing == null ? void 0 : existing.source) === "site" ? "As alterações serão sincronizadas com o serviço TugaIPTV." : "Os dados são guardados localmente neste dispositivo."}</p>
      <button class="outline-button" id="playlist-save">${existing ? "Guardar alterações" : "Adicionar lista"}</button>
      <div id="playlist-error" role="alert"></div></form>
    <div class="modal-actions"><button class="text-button" data-close>Fechar</button></div>`);
  const values = { ...existing };
  const form = modal.querySelector("form");
  const render = (next) => {
    for (const input of form.querySelectorAll("input")) values[input.name] = input.value;
    type = next;
    modal.querySelectorAll("[data-tab]").forEach((tab) => tab.classList.toggle("selected", tab.dataset.tab === type));
    modal.querySelector("#playlist-fields").innerHTML = PLAYLIST_FIELDS[type].map(([name, label, hint]) => `<label>${label}<input name="${name}" ${name === "password" ? 'type="password"' : ""} autocomplete="off" spellcheck="false" placeholder="${hint}" value="${esc(values[name])}"></label>`).join("");
    modal.querySelector("#playlist-error").textContent = "";
    form.querySelector("input").focus();
  };
  modal.querySelectorAll("[data-tab]").forEach((tab) => {
    tab.onclick = () => render(tab.dataset.tab);
  });
  form.onsubmit = async (event) => {
    event.preventDefault();
    const save = modal.querySelector("#playlist-save");
    save.disabled = true;
    try {
      await savePlaylist(existing, readPlaylistForm(form, type), modal);
    } catch (error) {
      modal.querySelector("#playlist-error").textContent = error.message || "Não foi possível guardar a lista";
      if (error.field) form.elements[error.field].focus();
    }
    save.disabled = false;
  };
  render(type);
}
function readPlaylistForm(form, type) {
  const value = (name) => form.elements[name].value.trim();
  const check = (valid, field, message) => {
    if (!valid) throw Object.assign(new Error(message), { field });
  };
  const item = { name: value("name"), type };
  check(item.name, "name", "Escreve um nome para a lista");
  if (type === "m3u") {
    item.url = value("url");
    check(/^https?:\/\/./i.test(item.url), "url", "Introduz um endereço HTTP ou HTTPS válido");
  } else {
    Object.assign(item, { server: value("server").replace(/\/+$/, ""), username: value("username"), password: form.elements.password.value });
    check(/^https?:\/\/./i.test(item.server), "server", "O servidor deve começar por http:// ou https://");
    check(item.username, "username", "Introduz o utilizador");
    check(item.password, "password", "Introduz a palavra-passe");
  }
  return item;
}
async function savePlaylist(existing, item, modal) {
  if ((existing == null ? void 0 : existing.source) === "site") {
    await portalRequest(`/api/playlists/${enc(existing.id)}`, "PUT", item);
    await syncPortalPlaylists();
  } else if (existing) {
    const index = state.playlists.findIndex((playlist) => playlist.id === existing.id);
    if (index < 0) throw new Error("A lista já não existe neste dispositivo.");
    state.playlists[index] = { ...item, id: existing.id, source: existing.source || "local" };
    await saveSettings();
  } else {
    const id = crypto.randomUUID().replaceAll("-", "");
    state.playlists.push({ ...item, id, source: "local" });
    state.settings.activeId = id;
    await saveSettings();
  }
  modal.remove();
  if (state.route !== "playlists") return;
  renderPlaylists();
  showToast(existing ? "Lista atualizada." : "Lista guardada; a carregar canais, filmes e séries…");
  if (!existing || existing.id === state.settings.activeId) loadActivePlaylist();
}
function confirmRemovePlaylist(item) {
  const modal = playlistModal("playlist-remove", `<h2>Remover lista</h2><p><span>Queres remover esta lista deste dispositivo?</span><br><b translate="no">${esc(item.name)}</b></p>
    <div class="modal-actions"><button class="text-button" data-close>Cancelar</button><button class="text-button" id="playlist-remove">Remover</button></div>`);
  modal.querySelector("[data-close]").focus();
  modal.querySelector("#playlist-remove").onclick = async () => {
    var _a;
    modal.remove();
    try {
      if (item.source === "site") {
        await portalRequest(`/api/playlists/${enc(item.id)}`, "DELETE");
        await syncPortalPlaylists();
      } else {
        state.playlists = state.playlists.filter((playlist) => playlist.id !== item.id);
        if (state.settings.activeId === item.id) state.settings.activeId = ((_a = state.playlists[0]) == null ? void 0 : _a.id) || "";
        await saveSettings();
      }
    } catch (error) {
      showToast(error.message);
    }
    refreshPlaylistsPage();
  };
}
const LOADING_STAGES = [
  { kind: "live", from: 5, to: 25, message: "A carregar canais de TV ao vivo…" },
  { kind: "movies", from: 25, to: 60, message: "A carregar filmes…" },
  { kind: "series", from: 60, to: 95, message: "A carregar séries…" }
];
let loadingRun = 0;
let loadingStage = null;
let loadingPercent = 0;
async function preloadCatalogs() {
  for (const { kind } of LOADING_STAGES) await loadCatalog(kind).catch(() => {
  });
}
async function loadActivePlaylist() {
  var _a;
  const playlist = activePlaylist();
  if (!playlist) return;
  const run = ++loadingRun;
  const visible = () => run === loadingRun && state.route === "playlist-loading";
  showLoadingScreen();
  const items = {};
  let failure = "";
  for (const stage of LOADING_STAGES) {
    if (run !== loadingRun || ((_a = activePlaylist()) == null ? void 0 : _a.id) !== playlist.id) return;
    loadingStage = { ...stage, key: catalogRequestKey(playlist, stage.kind) };
    if (visible()) updateLoadingScreen(stage.from, stage.message);
    try {
      items[stage.kind] = await loadCatalog(stage.kind);
    } catch (error) {
      failure || (failure = error.message);
    }
    if (visible()) updateLoadingScreen(stage.to, stage.message);
  }
  if (run === loadingRun) loadingStage = null;
  if (!visible()) return;
  const count = (kind) => {
    var _a2;
    return ((_a2 = items[kind]) == null ? void 0 : _a2.length) || 0;
  };
  const summary = `Carregados ${count("live")} canais, ${count("movies")} filmes e ${count("series")} séries.`;
  const message = failure ? `Carregamento parcial. ${summary} ${failure}` : summary;
  updateLoadingScreen(100, message);
  setTimeout(() => {
    if (!visible()) return;
    renderPlaylists();
    showToast(message);
  }, 1200);
}
function showLoadingScreen() {
  loadingPercent = 0;
  openPage("playlist-loading", "loading-page", `<button id="page-back" class="playlists-back" title="Voltar">‹</button>
    <section class="loading-box">${BRAND_MARK}<h1>Tuga IPTV</h1>
      <div class="loading-ring"><i></i><b id="loading-percent">0%</b></div>
      <p id="loading-message" aria-live="polite">A preparar a lista…</p><small id="loading-size"></small>
      <div class="loading-bar"><i id="loading-bar"></i></div>
      <small>Na primeira carga, o catálogo completo pode demorar alguns minutos.</small>
    </section>`, renderPlaylists);
}
function updateLoadingScreen(percent, message) {
  loadingPercent = Math.max(loadingPercent, Math.min(100, Math.round(percent)));
  $("#loading-percent").textContent = `${loadingPercent}%`;
  $("#loading-bar").style.width = `${loadingPercent}%`;
  if (message === void 0) return;
  $("#loading-message").textContent = message;
  $("#loading-size").textContent = "";
}
window.tuga.onDownload(({ id, received, total }) => {
  if (state.route !== "playlist-loading" || (loadingStage == null ? void 0 : loadingStage.key) !== id) return;
  const { from, to } = loadingStage;
  const megabytes = received / 1048576;
  updateLoadingScreen(from + (to - from) * (total ? Math.min(1, received / total) : 1 - Math.exp(-megabytes / 25)) * 0.95);
  if (megabytes >= 1) $("#loading-size").textContent = `${Math.round(megabytes)} MB`;
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.route === "playlist-loading") renderPlaylists();
});
;
const NOTIFICATION_LIMIT = 30;
let checkingUpdates = false;
function updateDialog(title, message, buttons, progress = false) {
  var _a, _b;
  (_a = document.querySelector(".update-dialog")) == null ? void 0 : _a.remove();
  const modal = document.createElement("div");
  modal.className = "modal-backdrop update-dialog";
  modal.innerHTML = `<div class="modal"><h2>${esc(title)}</h2><p class="modal-text">${esc(message)}</p>${progress ? '<div class="loading-bar"><i></i></div>' : ""}
    <div class="modal-actions">${buttons.map(([label], index) => `<button class="${index === buttons.length - 1 ? "primary" : "secondary"}">${esc(label)}</button>`).join("")}</div></div>`;
  modal.querySelectorAll("button").forEach((button, index) => {
    button.onclick = () => {
      var _a2, _b2;
      modal.remove();
      (_b2 = (_a2 = buttons[index])[1]) == null ? void 0 : _b2.call(_a2);
    };
  });
  (document.fullscreenElement || document.body).append(modal);
  (_b = modal.querySelector(".primary")) == null ? void 0 : _b.focus();
  return modal;
}
const updateMessage = (message) => updateDialog("Atualizações", message, [["OK"]]);
async function checkForUpdates(manual) {
  if (checkingUpdates) return;
  checkingUpdates = true;
  const progress = manual && updateDialog("Atualizações", "A verificar atualizações…", []);
  const { update, error } = await window.tuga.checkUpdate();
  checkingUpdates = false;
  if (progress) progress.remove();
  if (error) {
    if (manual) updateMessage(error);
    return;
  }
  if (!update) {
    if (manual) updateMessage(`Já tens a versão ${await window.tuga.version()}.`);
    return;
  }
  if (state.settings.lastNotifiedVersion !== update.version) {
    state.settings.lastNotifiedVersion = update.version;
    await addNotification("Nova versão disponível: " + update.version, update.title, true);
  }
  const notes = update.notes.length > 1800 ? `${update.notes.slice(0, 1800)}…` : update.notes || "Melhorias e correções.";
  updateDialog("Nova versão disponível", `Versão ${update.version}

${update.title}

${notes}

Instala o novo ficheiro .wgt a partir do computador.`, [["OK"]]);
}
async function downloadUpdate(update) {
  const modal = updateDialog("Atualizações", `A descarregar a versão ${update.version}…`, [], true);
  const bar = modal.querySelector(".loading-bar i");
  window.tuga.onUpdateProgress(({ received, total }) => {
    if (total) bar.style.width = `${received / total * 100}%`;
  });
  state.settings.pendingUpdate = update.version;
  await saveSettings();
  const { error } = await window.tuga.installUpdate();
  if (!error) return;
  delete state.settings.pendingUpdate;
  await saveSettings();
  modal.remove();
  updateMessage(error);
}
async function confirmCompletedUpdate() {
  const version = await window.tuga.version();
  if (!state.settings.pendingUpdate) return;
  const completed = state.settings.pendingUpdate === version;
  delete state.settings.pendingUpdate;
  if (!completed) {
    await saveSettings();
    return;
  }
  await addNotification("Instalação completa", `Versão ${version}`, false);
  showToast("Instalação completa");
}
function addNotification(title, message, hasUpdate) {
  state.settings.notifications = [{ title, message, hasUpdate }, ...state.settings.notifications || []].slice(0, NOTIFICATION_LIMIT);
  return saveSettings();
}
function showNotifications() {
  const items = state.settings.notifications || [];
  if (!items.length) {
    showMessage("Notificações", "Sem notificações.");
    return;
  }
  const modal = playerDialog("Notificações", items.map((item) => ({
    label: item.title,
    detail: item.message,
    action: () => {
      if (item.hasUpdate) checkForUpdates(true);
    }
  })));
  const clear = document.createElement("button");
  clear.className = "secondary";
  clear.textContent = "Limpar notificações";
  clear.onclick = () => {
    delete state.settings.notifications;
    delete state.settings.lastNotifiedVersion;
    saveSettings();
    modal.remove();
  };
  modal.querySelector(".modal-actions").prepend(clear);
}
;
const ZAP_DELAY_MS = 350;
const LIVE_START_MS = 2e4;
const VOD_START_MS = 6e4;
function playbackError(message, failure, isLive = true) {
  var _a;
  const reason = TugaMedia.describeFailure(failure);
  const status = ((_a = /HTTP (\d+)/.exec(reason)) == null ? void 0 : _a[1]) || "";
  const detail = (failure == null ? void 0 : failure.detail) || "";
  const key = isLive ? reason : reason.replace(/ canal\b/g, " vídeo");
  const text = (value) => (isEnglish() && ENGLISH[value.replace(`HTTP ${status}`, "HTTP #").replace(`(${detail})`, "(*)")] || value).replace("HTTP #", `HTTP ${status}`).replace("(*)", `(${detail})`);
  return `${text(message)} ${text(key)}`;
}
function nativeSubtitleOptions(video) {
  const tracks = [...video.textTracks].filter((track) => track !== video.tugaSubtitles && /^(subtitles|captions)$/.test(track.kind));
  if (!tracks.length) return [];
  const show = (chosen) => () => tracks.forEach((track) => {
    track.mode = track === chosen ? "showing" : "disabled";
  });
  return [
    { label: "Desativadas", selected: tracks.every((track) => track.mode !== "showing"), action: show(null) },
    ...tracks.map((track, index) => ({ label: trackName(track, `Legenda ${index + 1}`), selected: track.mode === "showing", action: show(track) }))
  ];
}
function attachStream(video, url, headers, onError, { live = true } = {}) {
  const addresses = TugaMedia.liveCandidates(url, live && (state.settings.streamFormat || "auto") === "auto");
  let index = 0;
  let closed = false;
  let started = false;
  let failure = null;
  let timer = 0;
  const fail = (reason) => {
    if (closed) return;
    clearTimeout(timer);
    if (failure && reason.kind === "http" && reason.status === 404) reason = { kind: "unknown" };
    failure = TugaMedia.moreUseful(failure, reason);
    if (started || ++index >= addresses.length) {
      if (!started) TugaMedia.close(video);
      onError(failure);
      if (!started && (failure.kind === "unknown" || failure.kind === "codec")) {
        TugaMedia.probe(addresses[0]).then((reason2) => {
          if (!closed) onError(failure.kind === "codec" && /^(unsupported|format)$/.test(reason2.kind) ? reason2 : TugaMedia.moreUseful(failure, reason2));
        });
      }
      return;
    }
    timer = setTimeout(open, 500);
  };
  function open() {
    var _a;
    if (closed) return;
    const attempt = index;
    const failOnce = (reason) => {
      if (attempt === index) fail(reason);
    };
    release.failOnce = failOnce;
    const limit = live && !((_a = state.playback) == null ? void 0 : _a.catchup) ? LIVE_START_MS : VOD_START_MS;
    let waited = 0;
    const wait = () => {
      waited += 1e3;
      if (waited >= limit * (TugaMedia.prepared() ? 2 : 1)) failOnce({ kind: "timeout" });
      else timer = setTimeout(wait, 1e3);
    };
    timer = setTimeout(wait, 1e3);
    const engine = TugaMedia.open(video, addresses[index], { live, headers, onError: failOnce });
    release.hls = engine === "hls" ? video.tugaEngine : void 0;
    release.direct = engine === "native";
    const promise = video.play();
    if (promise) promise.catch((error) => {
      if (error.name === "NotSupportedError") failOnce(TugaMedia.elementFailure(video));
    });
  }
  const onVideoError = () => release.failOnce(TugaMedia.elementFailure(video));
  const onStart = () => {
    started = true;
    clearTimeout(timer);
  };
  const release = () => {
    closed = true;
    clearTimeout(timer);
    video.removeEventListener("error", onVideoError, true);
    video.removeEventListener("loadeddata", onStart);
    TugaMedia.close(video);
  };
  video.addEventListener("error", onVideoError, true);
  video.addEventListener("loadeddata", onStart);
  release.direct = true;
  const zapping = live && Date.now() - (TugaMedia.closedAt || 0) < 1e3;
  if (zapping) {
    TugaMedia.holdClose();
    timer = setTimeout(open, ZAP_DELAY_MS);
  } else open();
  return release;
}
function showExit() {
  updateDialog("Sair", "Desejas sair da aplicação?", [["Cancelar"], ["Sair", () => exitApp()]]);
}
;
const TV_KEYS = ["ChannelUp", "ChannelDown", "MediaPlayPause", "MediaPlay", "MediaPause", "MediaStop", "MediaRewind", "MediaFastForward"];
TV_KEYS.forEach((name) => {
  try {
    tizen.tvinputdevice.registerKey(name);
  } catch {
  }
});
function exitApp() {
  try {
    tizen.application.getCurrentApplication().exit();
  } catch {
    window.close();
  }
}
function tvVolume() {
  try {
    return tizen.tvaudiocontrol.getVolume();
  } catch {
    return 100;
  }
}
function setTvVolume(value) {
  if (value === tvVolume()) return;
  try {
    tizen.tvaudiocontrol.setVolume(value);
  } catch {
  }
}
function showTvVolume() {
  const value = tvVolume();
  $("#volume-slider").value = String(value);
  $("#volume-value").textContent = `${value}%`;
}
try {
  tizen.tvaudiocontrol.setVolumeChangeListener(showTvVolume);
} catch {
}
if (typeof Intl.DisplayNames === "undefined") {
  const NAMES = {
    pt: ["português", "Portuguese", "por", "pob", "pt-pt", "pt-br"],
    en: ["inglês", "English", "eng"],
    es: ["espanhol", "Spanish", "spa"],
    fr: ["francês", "French", "fre", "fra"],
    de: ["alemão", "German", "ger", "deu"],
    it: ["italiano", "Italian", "ita"],
    nl: ["neerlandês", "Dutch", "dut", "nld"],
    pl: ["polaco", "Polish", "pol"],
    ro: ["romeno", "Romanian", "rum", "ron"],
    ru: ["russo", "Russian", "rus"],
    uk: ["ucraniano", "Ukrainian", "ukr"],
    tr: ["turco", "Turkish", "tur"],
    ar: ["árabe", "Arabic", "ara"],
    ja: ["japonês", "Japanese", "jpn"],
    zh: ["chinês", "Chinese", "chi", "zho"],
    hi: ["hindi", "Hindi", "hin"],
    ko: ["coreano", "Korean", "kor"]
  };
  Intl.DisplayNames = class {
    constructor([locale]) {
      this.position = locale.startsWith("en") ? 1 : 0;
    }
    of(code) {
      const wanted = code.toLowerCase();
      const entry = Object.entries(NAMES).find(([short, names]) => short === wanted || names.indexOf(wanted) > 1);
      return entry ? entry[1][this.position] : code;
    }
  };
}
;
(() => {
  const SCREEN_WIDTH = 1920;
  let active = null;
  const setScreenSaver = (on) => {
    try {
      webapis.appcommon.setScreenSaver(on ? 1 : 0);
    } catch {
    }
  };
  const trackLabel = (tracks, position, name) => tracks.filter(({ language }) => language === tracks[position].language).length > 1 ? `${name} ${position + 1}` : "";
  const gate = TugaAvPlay.createGate(webapis.avplay, (action) => requestAnimationFrame(() => setTimeout(action, 0)));
  class TugaVideo extends HTMLElement {
    constructor() {
      super();
      this.lastPlace = "";
      this.level = 1;
      this.captionTimer = 0;
    }
    connectedCallback() {
      if (this.player) this.place();
    }
    get core() {
      if (this.player) return this.player;
      this.veil = document.createElement("div");
      this.veil.className = "tv-veil";
      this.captions = document.createElement("div");
      this.captions.className = "tv-captions";
      this.captions.setAttribute("translate", "no");
      this.append(this.veil, this.captions);
      this.brightness = this.level;
      this.player = TugaAvPlay.createAvPlayer(webapis.avplay, {
        gate,
        emit: (name) => {
          this.dispatchEvent(new Event(name));
          this.place();
        },
        onSubtitle: (text, duration) => this.showCaption(text, duration),
        place: () => {
          this.lastPlace = "";
          this.place();
        }
      });
      return this.player;
    }
    open(url, options) {
      const { core } = this;
      if (active && active !== this) active.close();
      active = this;
      if (!this.hole) {
        this.hole = document.createElement("object");
        this.hole.type = "application/avplayer";
        this.prepend(this.hole);
      }
      core.open(url, options);
      setScreenSaver(false);
    }
    close() {
      if (!this.player) return;
      this.player.close();
      if (this.hole) this.hole.remove();
      this.hole = null;
      if (active !== this) return;
      active = null;
      setScreenSaver(true);
      document.documentElement.classList.remove("tv-video");
    }
    // Acompanha a posição do elemento, que passa da pré-visualização para o ecrã inteiro sem fechar o canal.
    place() {
      if (active !== this || !this.isConnected) return;
      const full = Boolean(this.closest("#player-overlay"));
      document.documentElement.classList.toggle("tv-video", full && this.player.started());
      if (!this.player.canMove()) return;
      const box = this.getBoundingClientRect();
      const scale = SCREEN_WIDTH / window.innerWidth;
      const rect = [box.left, box.top, box.width, box.height].map((value) => Math.round(value * scale));
      if (rect[2] < 1 || rect[3] < 1 || String(rect) === this.lastPlace) return;
      try {
        webapis.avplay.setDisplayRect(...rect);
        this.lastPlace = String(rect);
      } catch {
      }
    }
    showCaption(text, duration) {
      clearTimeout(this.captionTimer);
      this.captions.textContent = "";
      if (!text) return;
      const line = document.createElement("span");
      line.textContent = text;
      this.captions.append(line);
      if (duration > 0) this.captionTimer = setTimeout(() => {
        this.captions.textContent = "";
      }, duration);
    }
    play() {
      this.core.play();
      return Promise.resolve();
    }
    pause() {
      this.core.pause();
    }
    get paused() {
      return !this.player || this.player.paused();
    }
    get ended() {
      return Boolean(this.player) && this.player.ended();
    }
    get readyState() {
      return this.player && this.player.ready() ? 4 : 0;
    }
    get canSeek() {
      return Boolean(this.player) && this.player.canSeek();
    }
    get currentTime() {
      return this.player ? this.player.position() : 0;
    }
    set currentTime(seconds) {
      this.core.seek(seconds);
    }
    get duration() {
      return this.player && this.player.duration() || NaN;
    }
    get videoWidth() {
      return this.player ? this.player.size().width : 0;
    }
    get videoHeight() {
      return this.player ? this.player.size().height : 0;
    }
    get failure() {
      return this.player && this.player.failure() || { kind: "unknown" };
    }
    // O AVPlay não tem volume próprio: o controlo da app mexe no volume da TV.
    get volume() {
      return tvVolume() / 100;
    }
    set volume(value) {
      setTvVolume(Math.round(value * 100));
    }
    // Os filtros do CSS não chegam ao plano do vídeo: escurece ou clareia com uma camada por cima.
    get brightness() {
      return this.level;
    }
    set brightness(value) {
      this.level = value;
      if (this.veil) this.veil.style.background = value < 1 ? `rgba(0,0,0,${(1 - value).toFixed(2)})` : `rgba(255,255,255,${((value - 1) * 0.4).toFixed(2)})`;
    }
    get audioTracks() {
      return this.core.audioTracks().map((track, position, tracks) => ({
        language: track.language,
        label: trackLabel(tracks, position, "Faixa de áudio"),
        get enabled() {
          return track.selected;
        },
        set enabled(on) {
          if (on && active) active.player.selectAudio(track.index);
        }
      }));
    }
    get textTracks() {
      const { core } = this;
      return core.subtitleTracks().map((track, position, tracks) => ({
        kind: "subtitles",
        language: track.language,
        label: trackLabel(tracks, position, "Legenda"),
        get mode() {
          return track.selected ? "showing" : "disabled";
        },
        set mode(mode) {
          if (mode === "showing" === track.selected) return;
          track.selected = mode === "showing";
          core.showSubtitle(track.selected ? track.index : null);
        }
      }));
    }
  }
  customElements.define("tuga-video", TugaVideo);
  Object.assign(TugaMedia, {
    open(video, url, { live, headers, onError }) {
      const userAgent = Object.keys(headers || {}).find((name) => name.toLowerCase() === "user-agent");
      video.open(url, {
        broadcast: live && !(state.playback && state.playback.catchup),
        userAgent: userAgent ? headers[userAgent] : "",
        languages: preferredLanguages(),
        onError
      });
      return "native";
    },
    close(video) {
      if (TugaMedia.probing) TugaMedia.probing.abort();
      video.close();
      TugaMedia.closedAt = Date.now();
    },
    holdClose: gate.hold,
    // A TV já preparou o vídeo, mesmo que a página ainda não tenha recebido a resposta.
    prepared: () => /READY|PLAYING|PAUSED/.test(webapis.avplay.getState()),
    elementFailure: (video) => video.failure
  });
  window.addEventListener("resize", () => {
    if (active) active.place();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) gate.flush();
    if (!active) return;
    if (document.hidden) active.player.suspend();
    else active.player.resume();
  });
})();
;
(() => {
  const KEY = { back: [461, 10009, 27], channelUp: 427, channelDown: 428, play: 415, pause: 19, playPause: 10252, stop: 413, rewind: 412, forward: 417 };
  const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
  const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]';
  const SCROLLABLE = "#detail-synopsis, .live-guide-scroll, .settings-content, .modal-text";
  const DEFAULTS = {
    modal: [".selected:not([disabled])", "[data-type]", "input", ".primary", "[data-close]"],
    page: [
      '[data-open="live"]',
      "#pair-continue",
      "#activation-retry",
      "#live-channels .selected",
      "#live-add",
      "[data-value].selected",
      "[data-setting]",
      "#library-grid [data-index]",
      "#library-categories .selected",
      "#catchup-categories .selected",
      "#detail-play",
      "#saved-rows [data-index]",
      ".saved-tabs .selected",
      ".playlist-row.active [data-use]",
      "[data-use]",
      "#add-playlist",
      "#live-guide-back"
    ]
  };
  const overlay = $("#player-overlay");
  const memory = /* @__PURE__ */ new Map();
  let lastScope = null;
  let editing = null;
  let ignoreBackUntil = 0;
  let pointer = false;
  const isText = (element) => element.tagName === "INPUT" && element.type !== "range";
  const lastModal = () => {
    const all = document.querySelectorAll(".modal-backdrop");
    return all[all.length - 1] || null;
  };
  const scope = () => lastModal() || (playerOpen() ? overlay : app);
  const visible = (element) => element.offsetParent !== null && element.getBoundingClientRect().width > 0;
  const pageKey = () => {
    var _a;
    return `${state.route} ${((_a = app.querySelector("h1")) == null ? void 0 : _a.textContent) || ""}`;
  };
  function describe(element) {
    var _a;
    if (element.id) return `#${CSS.escape(element.id)}`;
    const data = [...element.attributes].find((attribute) => attribute.name.startsWith("data-"));
    const row = !(data == null ? void 0 : data.value) && ((_a = element.parentElement) == null ? void 0 : _a.closest("[data-id], [data-index]"));
    if (row) return `${describe(row)} [${(data == null ? void 0 : data.name) || "button"}]`;
    if (!data) return "";
    const list = element.closest(".live-scroll[id]");
    return `${list ? `#${list.id} ` : ""}[${data.name}="${CSS.escape(data.value)}"]`;
  }
  const find = (root, selector) => {
    const element = selector && root.querySelector(selector);
    return element && !element.disabled && visible(element) ? element : null;
  };
  function focusDefault(root) {
    var _a;
    const selectors = root === app ? [memory.get(pageKey()), ...DEFAULTS.page] : DEFAULTS.modal;
    for (const selector of selectors) {
      const element = find(root, selector);
      if (element) {
        element.focus();
        return;
      }
    }
    const any = [...root.querySelectorAll(FOCUSABLE)].filter(visible);
    (_a = any.find((element) => !/^(page|live)-back$/.test(element.id)) || any[0]) == null ? void 0 : _a.focus();
  }
  function ensureFocus() {
    var _a;
    const root = scope();
    const changed = root !== lastScope;
    const fromModal = Boolean((_a = lastScope == null ? void 0 : lastScope.classList) == null ? void 0 : _a.contains("modal-backdrop"));
    lastScope = root;
    const active = document.activeElement;
    if (root.contains(active) && active !== document.body) return;
    if (root === overlay) {
      if (active !== document.body) active.blur();
      if (changed && fromModal && !overlay.classList.contains("idle")) (find(overlay, memory.get("player")) || $("#player-play-pause")).focus();
      return;
    }
    focusDefault(root);
  }
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      ensureFocus();
    }, 0);
  }).observe(document.body, { childList: true, subtree: true });
  new MutationObserver(ensureFocus).observe(overlay, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("focusin", ({ target }) => {
    if (isText(target) && target !== editing) {
      if (pointer) startEditing(target);
      else target.readOnly = true;
    }
    if (app.contains(target)) memory.set(pageKey(), describe(target));
    else if (overlay.contains(target)) memory.set("player", describe(target));
  });
  document.addEventListener("focusout", ({ target }) => {
    if (target !== editing || target.dataset.reopening) return;
    editing = null;
    target.readOnly = true;
  });
  document.addEventListener("mousedown", (event) => {
    const { target } = event;
    if (target.tagName === "SELECT") {
      event.preventDefault();
      openSelect(target);
      return;
    }
    if (!isText(target)) return;
    pointer = true;
    if (document.activeElement === target) startEditing(target);
    setTimeout(() => {
      pointer = false;
    }, 0);
  }, true);
  function startEditing(input) {
    editing = input;
    input.readOnly = false;
    input.dataset.reopening = "1";
    input.blur();
    input.focus();
    delete input.dataset.reopening;
  }
  function stopEditing() {
    const input = editing;
    editing = null;
    if (!input) return;
    input.readOnly = true;
    input.blur();
    input.focus();
  }
  function openSelect(select) {
    var _a, _b;
    if (select.disabled) return;
    const title = ((_b = (_a = select.closest("label")) == null ? void 0 : _a.firstChild) == null ? void 0 : _b.textContent) || "";
    playerDialog(title, [...select.options].map((option, index) => ({
      label: option.textContent,
      selected: index === select.selectedIndex,
      action: () => {
        select.selectedIndex = index;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    })));
  }
  const listOf = (element) => element.closest(".live-scroll, .playlists-rows, .player-options, .playlist-form");
  function shownIn(element, list) {
    const box = element.getBoundingClientRect();
    const frame = list.getBoundingClientRect();
    return box.bottom > frame.top + 2 && box.top < frame.bottom - 2;
  }
  function scrollInside(element, direction) {
    if (!element.matches(SCROLLABLE) || direction !== "up" && direction !== "down") return false;
    const before = element.scrollTop;
    element.scrollTop += (direction === "down" ? 1 : -1) * Math.max(40, element.clientHeight * 0.4);
    return element.scrollTop !== before;
  }
  function move(direction) {
    const root = scope();
    const current = document.activeElement;
    if (!root.contains(current) || current === document.body) {
      ensureFocus();
      return;
    }
    if (scrollInside(current, direction)) return;
    const inner = direction === "right" ? current.matches(".saved-row") && current.querySelector("button") : direction === "left" && current.parentElement.closest(".saved-row");
    if (inner) {
      inner.focus();
      return;
    }
    const list = listOf(current);
    const vertical = direction === "up" || direction === "down";
    if (vertical && current.matches(".live-row, .catchup-program, .saved-row")) {
      let next2 = direction === "down" ? current.nextElementSibling : current.previousElementSibling;
      while (next2 && !next2.matches(FOCUSABLE)) next2 = direction === "down" ? next2.nextElementSibling : next2.previousElementSibling;
      if (next2) {
        next2.focus();
        next2.scrollIntoView({ block: "nearest" });
        return;
      }
    }
    const choose = (elements) => {
      const index = TugaNavigation.nextIndex([current, ...elements].map((element) => element.getBoundingClientRect()), 0, direction);
      return index > 0 ? elements[index - 1] : null;
    };
    const scrollables = [...root.querySelectorAll(SCROLLABLE)].filter((element) => element.scrollHeight > element.clientHeight + 2);
    scrollables.forEach((element) => {
      element.tabIndex = -1;
    });
    const all = [...root.querySelectorAll(FOCUSABLE), ...scrollables].filter((element) => element !== current && visible(element));
    let next = list && choose(all.filter((element) => listOf(element) === list));
    if (!next) next = choose(all.filter((element) => {
      const own = listOf(element);
      return !own || own !== list && shownIn(element, own);
    }));
    if (!next) return;
    const target = listOf(next);
    if (!vertical && target && target !== list) next = find(target, ".live-row.selected") || next;
    next.focus();
    next.scrollIntoView({ block: "nearest" });
  }
  function goBack() {
    const modal = lastModal();
    if (modal) {
      if (modal.querySelector(".modal-actions button")) modal.remove();
      return;
    }
    if (playerOpen()) {
      closePlayer();
      return;
    }
    if (state.route === "splash") return;
    if (state.route === "pairing" && state.settings.setupDone) {
      $("#pair-cancel").click();
      return;
    }
    const button = $("#live-guide-back") || $("#page-back") || $("#live-back");
    if (button) button.click();
    else if (state.route === "home" || state.route === "activation" || state.route === "pairing") showExit();
  }
  function adjust(range, direction) {
    if (range.id === "player-seek") {
      if (direction !== "left" && direction !== "right") return false;
      seekPlayer(playerPosition() + (direction === "right" ? 15 : -15));
      return true;
    }
    if (direction !== "up" && direction !== "down") return false;
    range.value = Number(range.value) + (direction === "up" ? 5 : -5);
    range.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  function playerKey(event) {
    var _a;
    const code = event.keyCode;
    const video = playerVideo();
    const live = (_a = state.playback) == null ? void 0 : _a.isLive;
    const direction = ARROWS[event.key];
    const media = {
      [KEY.channelUp]: () => moveLiveChannel(1),
      [KEY.channelDown]: () => moveLiveChannel(-1),
      [KEY.play]: () => video.play().catch(() => {
      }),
      [KEY.pause]: () => video.pause(),
      [KEY.playPause]: togglePlayback,
      [KEY.stop]: closePlayer,
      [KEY.rewind]: () => {
        if (!live) seekPlayer(playerPosition() - 15);
      },
      [KEY.forward]: () => {
        if (!live) seekPlayer(playerPosition() + 15);
      }
    }[code];
    if (media) {
      showPlayerControls();
      media();
      return true;
    }
    if (!direction && event.key !== "Enter") return false;
    const active = document.activeElement;
    const focused = !overlay.classList.contains("idle") && overlay.contains(active);
    if (!focused) {
      if (direction === "left" || direction === "right") {
        if (overlay.contains(active)) active.blur();
        return false;
      }
      showPlayerControls();
      $("#player-play-pause").focus();
      return true;
    }
    showPlayerControls();
    if (!direction) return false;
    if (active.type !== "range" || !adjust(active, direction)) move(direction);
    return true;
  }
  window.addEventListener("keydown", (event) => {
    const { target } = event;
    const done = () => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const isBack = KEY.back.includes(event.keyCode) || event.key === "GoBack" || event.key === "Backspace" && !editing;
    if (isBack) {
      done();
      if (event.repeat || Date.now() < ignoreBackUntil) return;
      if (editing) {
        stopEditing();
        return;
      }
      goBack();
      return;
    }
    if (editing && target === editing) {
      if (event.keyCode === 65376 || event.keyCode === 65385) {
        ignoreBackUntil = Date.now() + 400;
        stopEditing();
        if (event.keyCode === 65376 && target.id === "activation-code") $("#activation-submit").click();
        return;
      }
      if (event.key === "Enter") {
        stopEditing();
        if (target.id !== "activation-code") event.preventDefault();
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        stopEditing();
        done();
        move(ARROWS[event.key]);
      }
      return;
    }
    if (!lastModal() && playerOpen()) {
      if (playerKey(event)) done();
      return;
    }
    if (ARROWS[event.key]) {
      done();
      move(ARROWS[event.key]);
      return;
    }
    if (event.key === "Enter" && target.tagName === "SELECT") {
      done();
      openSelect(target);
      return;
    }
    if (isText(target) && (event.key === "Enter" || event.key.length === 1)) {
      startEditing(target);
      if (event.key === "Enter") done();
    }
  }, true);
})();
