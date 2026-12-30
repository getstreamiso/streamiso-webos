// Small helpers shared by the whole app. Everything hangs off one global, window.Streamiso.
// All the JavaScript stays in plain ES5-style code, because older webOS TVs run apps on old Chromium engines.
window.Streamiso = window.Streamiso || {};
(function (S) {
  "use strict";

  S.version = "0.5.1";

  S.$ = function (id) { return document.getElementById(id); };

  // Whether a disc's start (see S.player.open) opens it somewhere else than where it was left: a DVD's title or
  // chapter, a CD's track. ({ together: true } alone still continues.)
  S.jumps = function (start) { return !!start && !!(start.title || start.track); };

  // 65 -> "1:05", 3675 -> "1:01:15"
  S.formatTime = function (seconds) {
    var total = Math.max(0, Math.floor(seconds || 0));
    var h = Math.floor(total / 3600);
    var m = Math.floor(total / 60) % 60;
    var s = total % 60;
    var ss = (s < 10 ? "0" : "") + s;
    if (h) return h + ":" + (m < 10 ? "0" : "") + m + ":" + ss;
    return m + ":" + ss;
  };

  // The middle of a picture, darkened and blurred: made tiny and large again by halves and doubles, which smooths it.
  // The TV stretches the small canvas over the screen, which costs nothing. A CSS filter takes long to show on a TV,
  // and blurs the whole screen again at each change.
  S.drawBlurred = function (canvas, img) {
    var w = canvas.width, h = canvas.height, ctx = canvas.getContext("2d");
    var part = Math.min(img.naturalHeight || h, (img.naturalWidth || w) * h / w);
    ctx.drawImage(img, 0, ((img.naturalHeight || h) - part) / 2, img.naturalWidth || w, part, 0, 0, w, h);
    var step = document.createElement("canvas");
    step.width = w;
    step.height = h;
    var other = step.getContext("2d");
    [[1, 2], [2, 4], [4, 8], [8, 16], [16, 8], [8, 4], [4, 2], [2, 1]].forEach(function (s) {
      other.drawImage(canvas, 0, 0, w / s[0], h / s[0], 0, 0, w / s[1], h / s[1]);
      ctx.drawImage(step, 0, 0, w / s[1], h / s[1], 0, 0, w / s[1], h / s[1]);
    });
    ctx.fillStyle = "rgba(0, 0, 0, .4)";
    ctx.fillRect(0, 0, w, h);
  };

  // Gives an <img> of a page another picture. An <img> goes on showing the one it had until the new one has loaded: the
  // last disc's name and cover showed for a moment on the next one's page. Here the old one goes at once. The same
  // picture again changes nothing. onload and onerror (both optional) come for the last picture given only.
  S.setPicture = function (img, url, onload, onerror) {
    if (img.getAttribute("src") === url) return;
    img.onload = img.onerror = null;
    img.removeAttribute("src");
    img.onload = onload || null;
    img.onerror = onerror || null;
    if (url) img.src = url;
  };
})(window.Streamiso);
