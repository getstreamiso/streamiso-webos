// The music pages, as on the web page: an artist's (their picture, facts and story, from MusicBrainz and Wikipedia,
// and their albums in the library), a decade's and a genre's. Each plays a Mix (their tracks, shuffled) or a Radio
// (from there to the CDs alike). A CD's page opens them; OK on a disc opens its page, and Back retraces the way.
(function (S) {
  "use strict";

  var opening = 0;     // counts the pages opened, so the answer of one closed meanwhile is dropped
  var shown = null;    // { by, value, back } of the page shown
  var lastKey = "";    // the button that played last, which gets the focus back
  var onPlay = null;

  // What is not a letter or a digit, for engines without \p{L} (webOS 3 runs Chrome 38).
  var NOT_WORD = /[\x00-\x2f\x3a-\x40\x5b-\x60\x7b-\xa9\xab-\xb1\xb4\xb6-\xb8\xbb\xbf\xd7\xf7\u0300-\u036f\u2000-\u206f\u20a0-\u20cf\u2190-\u23ff\u2500-\u2bff\u2e00-\u2e7f\u3000-\u3004\u3008-\u3020\uff00-\uff0f]+/;

  // An artist's name as the server compares it: lowered, letters and digits only, words apart by one space.
  function artistKey(name) {
    return String(name || "").toLowerCase().split(NOT_WORD).filter(function (w) { return w; }).join(" ");
  }

  function byYear(a, b) {
    return (Number(a.year) || 9999) - (Number(b.year) || 9999) || String(a.title).localeCompare(String(b.title));
  }

  // The library's CDs of an artist, the oldest first, but the one left out.
  function albumsOf(name, except) {
    var key = artistKey(name);
    if (!key) return [];
    return S.catalog.discs().filter(function (d) { return d.kind === "cd" && d.id !== except && artistKey(d.artist) === key; }).sort(byYear);
  }

  // "1997" -> "1990s", or "" without a year.
  function decadeOf(year) {
    var y = Number(year);
    return y >= 1000 && y <= 2999 ? Math.floor(y / 10) * 10 + "s" : "";
  }

  function discsOf(by, value) {
    if (by === "artist") return albumsOf(value);
    if (by === "year") return S.catalog.discs().filter(function (d) { return d.kind === "cd" && decadeOf(d.year) === value; }).sort(byYear);
    return S.catalog.discs().filter(function (d) { return (d.genres || []).indexOf(value) !== -1; });
  }

  function nameOf(by, value) { return by === "year" ? S.t("mix.decade", { n: value.replace(/s$/, "") }) : value; }

  // "1970" or "1970 – 1991": an artist's active years.
  function yearsText(a) {
    var from = (a.begin || "").slice(0, 4), to = (a.end || "").slice(0, 4);
    if (!from) return to;
    return to ? from + " \u2013 " + to : a.ended ? from + " \u2013 ?" : from;
  }

  function dateOrYear(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) ? S.person.dateText(s) : s.slice(0, 4); }

  function factsOf(a) {
    var facts = [];
    var person = a.type === "Person" || a.type === "Character";
    if (a.type && S.hasText("ar.type." + a.type)) facts.push(S.t("ar.type." + a.type));
    if (a.disambiguation) facts.push(a.disambiguation);
    if (person && a.begin) facts.push(S.t("ps.born", { date: dateOrYear(a.begin) }) + (a.begin_area ? ", " + a.begin_area : ""));
    if (person && a.end) facts.push(S.t("ps.died", { date: dateOrYear(a.end) }));
    if (!person && yearsText(a)) facts.push(S.t("ar.active", { years: yearsText(a) }));
    if (a.area) facts.push(S.t("ar.from", { place: a.area }));
    if (a.genres && a.genres.length) facts.push(a.genres.join(", "));
    return facts.join("  \u00b7  ");
  }

  // An article's start as one text: the page has room for a few lines of it.
  function oneText(about) { return String(about || "").split(/\s*\n+\s*/).join(" "); }

  // What only the server knows of an artist comes after the page is drawn; it changes nothing that has the focus.
  function drawArtist(a) {
    S.$("mp-facts").textContent = factsOf(a);
    S.$("mp-about").textContent = oneText(a.about);
    S.$("mp-source").textContent = a.mbid ? "MusicBrainz" + (a.about ? " \u00b7 Wikipedia" : "") : "";
    if (a.photo) {
      var img = S.$("mp-img");
      img.onload = function () { img.hidden = false; };
      img.src = S.api.mediaUrl(a.photo);
    }
  }

  function play(radio) {
    var page = shown;
    var first = discsOf(page.by, page.value).filter(function (d) { return d.kind === "cd"; })[0];
    lastKey = radio ? "mp-radio" : "mp-mix";
    opening++;
    onPlay(first, false, S.music.start(page.by, page.value, radio));
  }

  // again: the id of what had the focus (a disc's, or a button's), when coming back to the page;
  // top: how far down the page was.
  function show(by, value, back, again, top) {
    shown = { by: by, value: value, back: back };
    var mine = ++opening;
    var discs = discsOf(by, value);
    var cds = discs.some(function (d) { return d.kind === "cd"; });
    S.show("music");
    S.$("mp-scroll").scrollTop = 0;
    S.$("mp-photo").hidden = by !== "artist";
    S.$("mp-initials").textContent = S.person.initials(value);
    S.$("mp-img").hidden = true;
    S.$("mp-img").removeAttribute("src");
    S.$("mp-name").textContent = nameOf(by, value);
    S.$("mp-facts").textContent = "";
    S.$("mp-about").textContent = "";
    S.$("mp-source").textContent = "";
    S.$("mp-actions").hidden = !cds;
    S.$("mp-in").textContent = S.t(by === "genre" ? "ps.inLibrary" : "ar.albums");
    S.$("mp-in").hidden = !discs.length;
    var grid = S.$("mp-discs");
    grid.innerHTML = "";
    discs.forEach(function (d) {
      var under = by === "artist" ? String(d.year || "") : d.artist || String(d.year || "");
      grid.appendChild(S.person.card(d, under, function () {
        opening++;
        var top = S.$("mp-scroll").scrollTop;
        S.discPage.openFrom(d, function () { show(by, value, back, d.id, top); });
      }));
    });
    var target = again && (S.$(again) || grid.querySelector('[data-id="' + String(again).replace(/["\\]/g, "\\$&") + '"]'));
    if (target) S.$("mp-scroll").scrollTop = top || 0;
    S.focus.setScope(S.$("music"), target || (cds ? S.$("mp-mix") : grid.firstChild));
    if (by !== "artist") return;
    // without an answer, the page still has their albums
    S.api.artist(value).then(function (a) {
      if (mine === opening) drawArtist(a);
    }, function (err) {
      if (mine === opening && err.status === 401 && S.api.loginEnded) S.app.loginAgain();
    });
  }

  function leave() {
    opening++;
    var back = shown.back;
    shown = null;
    back();
  }

  S.music = {
    artistKey: artistKey,
    albumsOf: albumsOf,
    decadeOf: decadeOf,
    oneText: oneText,
    // What S.player.open takes to play a mix or a radio, by "artist", "genre" or "year".
    start: function (by, value, radio) {
      return { mix: { by: by, value: value, radio: !!radio }, name: S.t(radio ? "mix.radio" : "mix.play") + ": " + nameOf(by, value) };
    },
    init: function (handlers) {
      onPlay = handlers.play;
      S.$("mp-mix").addEventListener("click", function () { play(false); });
      S.$("mp-radio").addEventListener("click", function () { play(true); });
    },
    // by: "artist" (value: the name on the CDs), "year" ("1990s") or "genre".
    open: function (by, value, back) { show(by, value, back); },
    // Back from the player: the page again, on the button that played.
    reopen: function () { show(shown.by, shown.value, shown.back, lastKey); },
    handleKey: function (name) {
      if (name === "back") leave();
      else if (name === "enter") S.focus.activate();
      else if (name === "down" && S.$("mp-actions").contains(document.activeElement)) {
        S.focus.focus(S.$("mp-discs").firstChild);  // the row is read from its start
      } else if (name === "left" || name === "right" || name === "down") S.focus.move(name);
      else if (name === "up") {
        S.focus.move("up");
        if (S.$("mp-actions").contains(document.activeElement)) S.$("mp-scroll").scrollTop = 0;
      }
    }
  };
})(window.Streamiso);
