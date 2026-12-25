(function (root) {
  "use strict";

  // Escolhe o elemento seguinte numa direção do comando ("left", "right", "up",
  // "down") a partir dos retângulos no ecrã. Devolve -1 se não houver nenhum.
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
    rects.forEach(function (rect, index) {
      if (index === current) return;
      var distance = forward ? rect[start] - from[end] : from[start] - rect[end];
      if (distance < -1) return;
      var gap = Math.max(0, rect[sideStart] - from[sideEnd], from[sideStart] - rect[sideEnd]);
      var offset = Math.abs((rect[sideStart] + rect[sideEnd]) - (from[sideStart] + from[sideEnd])) / 2;
      var score = distance + gap * 3 + offset * 0.1;
      if (score < bestScore) {
        bestScore = score;
        best = index;
      }
    });
    return best;
  }

  var api = { nextIndex: nextIndex };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TugaNavigation = api;
}(this));
