// A CD's lyrics in the player (GET /api/disc/<id>/lyrics/<n>, from LRCLIB), in the place of its tracks: the timed line
// being sung stays in the middle, words without times scroll with Up and Down. The choice is kept on this TV.
(function (S) {
  "use strict";

  var KEY = "streamiso.lyrics";
  var EARLY = 0.3;     // seconds: a line lights up just before it is sung
  var TICK_MS = 250;   // the player's status comes once a second; the lines need more
  var kept = {};       // the answers of the disc open, by "<disc>:<track>"
  var key = "";        // the track shown
  var lines = null;    // its timed lines
  var at = -1;         // the line lit
  var clock = null;    // { time, since, playing } of the last status
  var timer = null;

  // The storage of some TVs throws (full, or turned off): the choice then lasts while the app is open.
  var chosen = null;
  function wanted() {
    if (chosen === null) {
      try { chosen = localStorage.getItem(KEY) === "1"; } catch (e) { chosen = false; }
    }
    return chosen;
  }

  // The line sung at that time: the last one started (-1 before the first).
  function lineAt(list, time) {
    var lo = 0, hi = list.length - 1, found = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (list[mid].t <= time) { found = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return found;
  }

  function add(className, text) {
    var p = document.createElement("p");
    p.className = className;
    p.textContent = text;
    S.$("cd-lyrics").appendChild(p);
    return p;
  }

  function draw(answer) {
    var box = S.$("cd-lyrics");
    box.innerHTML = "";
    box.scrollTop = 0;
    lines = null;
    at = -1;
    if (!answer) { add("note", S.t("pl.lyricsLoading")); return; }
    if (answer.note) { add("note", S.t(answer.note)); return; }
    if (answer.synced && answer.synced.length) {
      lines = answer.synced;
      lines.forEach(function (l) { add("line", l.text || "\u266a"); });
    } else if (answer.plain) add("plain", answer.plain);
    else { add("note", S.t(answer.instrumental ? "pl.instrumental" : "pl.noLyrics")); return; }
    add("source", S.t("pl.lyricsSource", { source: answer.source }));
    tick();
  }

  // Lights the line of now, and keeps it in the middle.
  function tick() {
    if (!lines || !clock) return;
    var now = clock.time + (clock.playing ? (Date.now() - clock.since) / 1000 : 0);
    var to = lineAt(lines, now + EARLY);
    if (to === at) return;
    at = to;
    var box = S.$("cd-lyrics"), all = box.children;
    for (var i = 0; i < lines.length; i++) all[i].className = i === at ? "line now" : i < at ? "line past" : "line";
    var el = all[Math.max(at, 0)];
    box.scrollTop = el.offsetTop - (box.clientHeight - el.offsetHeight) / 2;
  }

  function ask(disc, n) {
    var mine = key = disc + ":" + n;
    draw(kept[mine]);
    if (kept[mine]) return;
    S.api.lyrics(disc, n).then(function (answer) { return kept[mine] = answer; }, function (err) {
      if (err.code === "no_lyrics") return kept[mine] = { note: "pl.noLyrics" };
      return { note: "pl.lyricsFailed" };  // not kept: asked again the next time
    }).then(function (answer) { if (mine === key) draw(answer); });
  }

  S.lyrics = {
    lineAt: lineAt,
    wanted: wanted,
    choose: function (on) {
      chosen = !!on;
      try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (e) { /* only for now, then */ }
    },
    // Shows the lyrics of a disc's track (n from 1), at that time of it. Called with each status.
    update: function (disc, n, time, playing) {
      clock = { time: time, since: Date.now(), playing: playing };
      if (!timer) timer = setInterval(tick, TICK_MS);
      if (key !== disc + ":" + n) ask(disc, n);
      else tick();
    },
    // Up or Down through words without times; false when there is no more that way.
    scroll: function (direction) {
      var box = S.$("cd-lyrics"), before = box.scrollTop;
      if (lines) return false;
      box.scrollTop += (direction === "down" ? 1 : -1) * Math.round(box.clientHeight / 2);
      return box.scrollTop !== before;
    },
    hide: function () {
      clearInterval(timer);
      timer = null;
      key = "";
      lines = null;
      clock = null;
      S.$("cd-lyrics").innerHTML = "";
    },
    // The disc is closed: what was kept of it goes.
    close: function () { S.lyrics.hide(); kept = {}; }
  };
})(window.Streamiso);
