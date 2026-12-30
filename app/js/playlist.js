// A playlist's page, as on the web page: its cover, name and number of items, a button that plays it, and its items
// in order (the episode, title, chapter or track each one plays, and its disc). OK on an item plays the playlist from
// it. The playlists are made and changed on the web page; Back returns to the library's Playlists tab.
(function (S) {
  "use strict";

  var opening = 0;     // counts the pages opened, so the answer of one closed meanwhile is dropped
  var shown = null;    // the id of the playlist shown
  var lastTop = 0;          // how far down the page was when it played
  var lastFrom = -1;   // the item played last, which gets the focus back
  var onPlay = null, onBack = null;

  function element(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function itemsText(n) { return S.t(n === 1 ? "pls.item" : "pls.items", { n: n }); }

  // An item's two lines: what it plays and, under it, its disc (nothing for a whole disc).
  function label(it) {
    var disc = it.disc_title || "";
    if (it.missing) return { main: disc || S.t("pls.missingDisc"), sub: S.t("pls.missing") };
    if (it.track) return { main: it.name || S.t("pls.track", { n: it.track }), sub: disc };
    if (it.title) {
      var main = it.episode ? S.t("dp.episode", { n: it.episode }) + (it.name ? " \u00b7 " + it.name : "") : S.t("dp.title", { n: it.title });
      if (it.chapter) main += " \u00b7 " + S.t("dp.chapter", { n: it.chapter });
      return { main: main, sub: disc };
    }
    return { main: disc, sub: "" };
  }

  // The disc an item plays, as the library has it, else as the playlist says it.
  function discOf(it) {
    return S.catalog.disc(it.disc) || { id: it.disc, kind: it.kind || "dvd", format: it.format || "", title: it.disc_title || "" };
  }

  function clear() {
    S.$("pp-name").textContent = "";
    S.$("pp-facts").textContent = "";
    S.$("pp-items").innerHTML = "";
    S.$("pp-img").hidden = true;
    S.$("pp-img").removeAttribute("src");
    S.$("pp-play").hidden = true;
  }

  function play(p, from) {
    lastFrom = from;
    lastTop = S.$("pp-scroll").scrollTop;
    opening++;
    var it = p.items[from];
    onPlay(p, from, discOf(it));
  }

  function draw(p, again) {
    clear();
    S.$("pp-name").textContent = p.name;
    var items = p.items || [];
    S.$("pp-facts").textContent = itemsText(items.length);
    if (p.covers && p.covers.length) {
      var img = S.$("pp-img");
      img.onload = function () { img.hidden = false; };
      img.src = S.api.mediaUrl(p.covers[0]);
    }
    var first = -1;
    items.forEach(function (it, i) { if (first < 0 && !it.missing) first = i; });
    var playButton = S.$("pp-play");
    playButton.hidden = first < 0;
    playButton.onclick = function () { play(p, first); };
    var list = S.$("pp-items");
    items.forEach(function (it, i) {
      var l = label(it);
      var row = element("button", "pp-item" + (it.missing ? " missing" : "") + (it.kind === "cd" ? " cd" : ""));
      row.type = "button";
      row.tabIndex = -1;
      row.setAttribute("data-index", String(i));
      if (!it.missing) {
        row.setAttribute("data-focusable", "");
        row.addEventListener("click", function () { play(p, i); });
      }
      row.appendChild(element("span", "n", String(i + 1)));
      var cover = element("span", "pp-cover");
      if (it.cover) {
        var c = document.createElement("img");
        c.alt = "";
        c.src = S.api.mediaUrl(it.cover);
        cover.appendChild(c);
      }
      row.appendChild(cover);
      var text = element("span", "tt", l.main);
      if (l.sub) text.appendChild(element("span", "sub", l.sub));
      row.appendChild(text);
      row.appendChild(element("span", "d", it.duration ? S.formatTime(it.duration) : ""));
      list.appendChild(row);
    });
    if (!items.length) list.appendChild(element("li", "empty", S.t("pls.empty")));
    var target = again >= 0 && list.querySelector('[data-index="' + again + '"][data-focusable]');
    if (target) S.$("pp-scroll").scrollTop = lastTop;
    S.focus.setScope(S.$("playlist"), target || (first >= 0 ? playButton : null));
  }

  function show(id, again) {
    shown = id;
    var mine = ++opening;
    S.show("playlist");
    S.$("pp-scroll").scrollTop = 0;
    clear();
    S.focus.setScope(S.$("playlist"));
    S.api.playlist(id).then(function (p) {
      if (mine === opening) draw(p, again);
    }, function (err) {
      if (mine !== opening) return;
      if (err.status === 401 && S.api.loginEnded) { S.app.loginAgain(); return; }
      S.dialog.show({ title: S.t("pls.notLoaded"), text: S.errorText(err), buttons: [{ label: S.t("back"), action: leave }], onBack: leave });
    });
  }

  function leave() {
    opening++;
    shown = null;
    onBack();
  }

  S.playlistPage = {
    init: function (handlers) {
      onPlay = handlers.play;
      onBack = handlers.back;
    },
    open: function (id) { lastFrom = -1; show(id, -1); },
    // Back from the player: the page again, the item played last focused.
    reopen: function () { if (shown) show(shown, lastFrom); else onBack(); },
    label: label,
    handleKey: function (name) {
      if (name === "back") leave();
      else if (name === "enter") S.focus.activate();
      else if (name === "left" || name === "right" || name === "down") S.focus.move(name);
      else if (name === "up" && !S.focus.move("up")) S.$("pp-scroll").scrollTop = 0;
    }
  };
})(window.Streamiso);
