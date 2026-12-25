(function (root) {
  "use strict";

  function attribute(line, name) {
    var pattern = new RegExp("(?:^|\\s)" + name + '="((?:\\.|[^"])*)"', "i");
    var match = line.match(pattern);
    return match ? match[1].replace(/\\"/g, '"').trim() : "";
  }

  function classify(category, url) {
    var group = String(category || "").toLowerCase();
    var address = String(url || "").toLowerCase().split("?")[0];
    if (/movie|movies|filme|vod|série|serie|series|season|episód/.test(group)
        || /\/(movie|movies|series|vod)\//.test(address)
        || /\.(mp4|mkv|avi|mov|m4v|wmv|flv)$/.test(address)) {
      return /series|série|serie|season|episód/.test(group) || /\/series\//.test(address)
        ? "series" : "movie";
    }
    return "live";
  }

  function isHttpUrl(value) {
    if (!/^https?:\/\//i.test(String(value || ""))) return false;
    try {
      var url = new URL(value);
      return (url.protocol === "http:" || url.protocol === "https:") && !!url.hostname;
    } catch (error) {
      return false;
    }
  }

  function xtreamLiveUrls(server, username, password, streamId) {
    var base = String(server || "").replace(/\/+$/, "") + "/";
    var credentials = encodeURIComponent(username) + "/" + encodeURIComponent(password);
    var id = encodeURIComponent(String(streamId));
    return {
      hls: new URL("live/" + credentials + "/" + id + ".m3u8", base).toString(),
      transportStream: new URL("live/" + credentials + "/" + id + ".ts", base).toString()
    };
  }

  function xtreamLiveCandidates(server, username, password, streamId, extension, directSource) {
    var urls = xtreamLiveUrls(server, username, password, streamId);
    var base = String(server || "").replace(/\/+$/, "") + "/";
    var id = encodeURIComponent(String(streamId));
    var safeExtension = /^[a-z0-9]{1,8}$/i.test(String(extension || ""))
      ? String(extension) : "ts";
    var extensionUrl = new URL("live/" + encodeURIComponent(username) + "/"
      + encodeURIComponent(password) + "/" + id + "." + safeExtension, base).toString();
    // The native webOS video player handles HLS more consistently than a raw
    // MPEG-TS response. Keep the provider's configured format as a fallback.
    var candidates = [urls.hls];
    if (isHttpUrl(directSource)) candidates.push(new URL(directSource).toString());
    [extensionUrl, urls.transportStream].forEach(function (url) {
      if (candidates.indexOf(url) < 0) candidates.push(url);
    });
    return candidates;
  }

  function videoMimeType(value) {
    var path = String(value || "").split(/[?#]/)[0].toLowerCase();
    var extension = path.slice(path.lastIndexOf(".") + 1);
    var types = {
      m3u8: "application/vnd.apple.mpegurl",
      m3u: "application/vnd.apple.mpegurl",
      ts: "video/mp2t",
      mp4: "video/mp4",
      m4v: "video/mp4",
      mp3: "audio/mpeg",
      aac: "audio/aac",
      mkv: "video/x-matroska",
      avi: "video/x-msvideo"
    };
    return types[extension] || "";
  }

  function parseM3u(text) {
    if (typeof text !== "string" || !text.trim()) throw new Error("A lista M3U está vazia.");
    var lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
    var entries = [];
    var name = "";
    var category = "";
    var logo = "";
    var epgId = "";
    var epgUrl = "";

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.indexOf("#EXTM3U") === 0) {
        epgUrl = attribute(line, "url-tvg") || attribute(line, "x-tvg-url")
          || attribute(line, "tvg-url") || attribute(line, "epg-url");
      } else if (line.indexOf("#EXTINF:") === 0) {
        var comma = line.lastIndexOf(",");
        name = comma >= 0 ? line.slice(comma + 1).trim() : "";
        category = attribute(line, "group-title") || "Outros";
        logo = attribute(line, "tvg-logo");
        epgId = attribute(line, "tvg-id");
      } else if (line.indexOf("#EXTGRP:") === 0) {
        category = line.slice(8).trim() || "Outros";
      } else if (line.charAt(0) !== "#" && isHttpUrl(line)) {
        entries.push({
          id: "m3u-" + entries.length,
          name: name || "Canal " + (entries.length + 1),
          category: category || "Outros",
          logo: logo,
          epgId: epgId,
          url: line,
          kind: classify(category, line)
        });
        name = "";
        category = "";
        logo = "";
        epgId = "";
        if (entries.length >= 50000) break;
      }
    }

    if (!entries.length) throw new Error("Não encontrei transmissões HTTP válidas nesta lista.");
    return { entries: entries, epgUrl: epgUrl };
  }

  var api = {
    parseM3u: parseM3u,
    classify: classify,
    isHttpUrl: isHttpUrl,
    xtreamLiveUrls: xtreamLiveUrls,
    xtreamLiveCandidates: xtreamLiveCandidates,
    videoMimeType: videoMimeType
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TugaPlaylist = api;
}(this));
