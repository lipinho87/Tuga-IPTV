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

  // Motivos de falha: { kind: "http" | "codec" | "format" | "network" | "timeout" | "unknown", status }.
  function hlsFailure(data) {
    var status = data.response && Number(data.response.code);
    if (status >= 400) return { kind: "http", status: status };
    if (/codec/i.test(data.details)) return { kind: "codec" };
    if (/timeout/i.test(data.details)) return { kind: "timeout" };
    if (data.details === "manifestParsingError") return { kind: "format" };
    if (data.type === "networkError") return { kind: "network" };
    return { kind: data.type === "mediaError" ? "codec" : "unknown" };
  }

  function transportFailure(type, detail, info) {
    var status = info && Number(info.code);
    if (detail === "HttpStatusCodeInvalid") return { kind: "http", status: status };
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
    // O leitor nativo não distingue formato inválido de resposta HTTP de erro.
    return { kind: "unknown" };
  }

  // Entre os vários endereços tentados, guarda o motivo mais esclarecedor.
  // Um 404 costuma ser só um formato que o fornecedor não oferece.
  function moreUseful(current, next) {
    function rank(failure) {
      if (!failure) return -1;
      if (failure.kind === "http") return failure.status === 404 ? 2 : 5;
      return { unknown: 0, format: 1, timeout: 3, network: 3, codec: 4 }[failure.kind];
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
    if (kind === "codec") return "Este aparelho não conseguiu descodificar o vídeo ou o áudio do canal.";
    if (kind === "format") return "O servidor respondeu, mas não enviou um vídeo num formato reconhecido.";
    if (kind === "timeout") return "O canal não começou a tempo. O servidor pode estar lento ou parado.";
    if (kind === "network") return "Não foi possível ligar ao servidor do canal, ou este bloqueou o acesso da app.";
    return "O canal não abriu: formato não suportado ou resposta de erro do servidor.";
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
      if (data.type === root.Hls.ErrorTypes.MEDIA_ERROR && !recovered
          && !/codec/i.test(data.details)) {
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
    var engine = root.mpegts.createPlayer({ type: "mpegts", url: url, isLive: live }, {
      enableWorker: false,
      lazyLoad: !live,
      autoCleanupSourceBuffer: true
    });
    video.tugaEngine = engine;
    engine.on(root.mpegts.Events.ERROR, function (type, detail, info) {
      if (video.tugaEngine === engine) onError(transportFailure(type, detail, info));
    });
    engine.attachMediaElement(video);
    engine.load();
  }

  function mimeType(url) {
    var path = String(url || "").split(/[?#]/)[0].toLowerCase();
    return {
      m3u8: "application/x-mpegURL", m3u: "application/x-mpegURL", ts: "video/mp2t", mp4: "video/mp4", m4v: "video/mp4", mkv: "video/x-matroska"
    }[path.slice(path.lastIndexOf(".") + 1)] || "";
  }

  // Em automático tenta o endereço da lista e, se falhar, o mesmo canal no outro formato.
  function liveCandidates(url, alternate) {
    var other = String(url).replace(/\.(ts|m3u8)(?=[?#]|$)/i, function (_match, extension) {
      return extension.toLowerCase() === "ts" ? ".m3u8" : ".ts";
    });
    return alternate && other !== url ? [url, other] : [url];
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

  var api = {
    chooseEngine: chooseEngine,
    mimeType: mimeType,
    liveCandidates: liveCandidates,
    open: open,
    close: close,
    hlsFailure: hlsFailure,
    transportFailure: transportFailure,
    elementFailure: elementFailure,
    moreUseful: moreUseful,
    describeFailure: describeFailure
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TugaMedia = api;
}(this));
