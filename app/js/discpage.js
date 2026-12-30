// A disc's page, as on the web page: its backdrop across the top (or its cover, blurred), the cover, the logo
// (or the title), the year, runtime, age rating and ratings (TMDB's, and IMDb's, Rotten Tomatoes' and Metacritic's), the buttons (play or continue, start over, remove
// from Continue, watched, favorite), the tagline, synopsis and genres, and below them a CD's tracks or a DVD's
// episodes, chapters and extras (OK plays one), the cast and crew along a row (OK opens a person's
// page), and the disc's technical details. OK on a disc in the library opens it; Back returns to where it was
// opened from: the library, or a person's page.
//
// It shows at once what the library knows of the disc, then fills in what GET /api/disc/<id> adds. A DVD whose
// chapters' stills are still being made asks again every few seconds, and the stills appear as they come.
(function (S) {
  "use strict";

  var disc = null;          // the disc shown: the library's, then the page's answer
  var opening = 0;          // counts the pages opened, so the answer of one closed meanwhile is dropped
  var poll = null;
  var onPlay = null, onBack = null;
  var trail = [];           // how to go back to the pages before this one (a person's), the last on top
  var album = { id: "", about: "" };  // what Wikipedia says of the CD shown
  var artUrl = "";          // the picture behind the page
  var named = "";           // the disc whose name the page shows
  var marked = {};          // watched / favorite changed on this page: an answer asked for before still says the old
  var wanted = null;        // where the page was left ({ key, top }), until its rows come with the answer
  var POLL_MS = 3000;
  var SCROLL_STEP = 360;

  function given(v) { return v !== null && v !== undefined && v !== ""; }

  function element(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  // A button of the page. key names it, so it gets the focus back when the page is drawn again.
  function button(className, label, key, action) {
    var b = element("button", className);
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("data-focusable", "");
    b.setAttribute("data-key", key);
    if (label !== undefined) b.textContent = label;
    if (action) b.addEventListener("click", action);
    return b;
  }

  // "2 h 17 min", "45 min"
  function runtimeText(min) {
    if (!min) return "";
    var h = Math.floor(min / 60), m = Math.round(min % 60);
    return h ? S.t("dp.hours", { h: h, m: m }) : S.t("dp.minutes", { m: m });
  }

  // "AP" for Al Pacino: the face of someone with no photo.
  function initials(name) {
    var words = String(name || "").trim().split(/\s+/);
    return ((words[0] || "").charAt(0) + (words.length > 1 ? words[words.length - 1].charAt(0) : "")).toUpperCase();
  }

  // A language's name in the app's language ("Português").
  function langName(code) { return code ? S.langName(code) : S.t("dp.langUnknown"); }

  // "2.0", "5.1": a sound track's channels as a disc's box says them.
  function channelsText(n) {
    if (n >= 6) return (n - 1) + ".1";
    if (n === 1) return "1.0";
    return n + ".0";
  }

  function kindText(kind) { return kind && S.hasText("dp.kind." + kind) ? " (" + S.t("dp.kind." + kind) + ")" : ""; }

  // ------------------------------------------------------------------ the top of the page
  function drawArt(d) {
    var art = S.$("dp-art"), blur = S.$("dp-blur");
    var url = d.backdrop ? S.api.mediaUrl(d.backdrop) : S.api.coverUrl(d);
    if (artUrl === url) return;  // the page is drawn again when its answer comes
    artUrl = url;
    art.className = d.backdrop ? "" : "blur";
    art.style.backgroundImage = d.backdrop ? "url(" + JSON.stringify(url) + ")" : "none";
    blur.hidden = true;
    if (d.backdrop) return;
    var img = new Image();
    img.onload = function () {
      if (artUrl !== url) return;
      S.drawBlurred(blur, img);
      blur.hidden = false;
    };
    img.onerror = function () { if (artUrl === url) artUrl = ""; };
    img.src = url;
  }

  // The logo, or the title when there is none or it cannot be shown. The place stays empty while the logo loads, not to
  // show the title for a moment first; a title already there (a logo only the page's answer has) stays until then.
  function drawName(d) {
    var logo = S.$("dp-logo"), title = S.$("dp-title");
    var url = d.logo ? S.api.mediaUrl(d.logo) : "";
    title.textContent = d.title;
    if (!url || logo.getAttribute("src") !== url) {
      logo.hidden = true;
      title.hidden = !!url && named !== d.id;
      S.setPicture(logo, url, function () { logo.hidden = false; title.hidden = true; }, function () { title.hidden = false; });
    }
    named = d.id;
  }

  function drawHero(d) {
    var cd = d.kind === "cd";
    S.$("dp-cover").className = cd ? "cd" : "";
    S.$("dp-hero").className = cd ? "cd" : "";
    var cover = S.$("dp-cover-img");
    S.setPicture(cover, S.api.coverUrl(d));
    cover.className = d.cover_fill ? "fill" : "";
    var pct = d.resume && d.resume.pct;
    S.$("dp-progress").hidden = !pct;
    S.$("dp-progress").style.width = Math.max(3, Math.min(100, pct || 0)) + "%";

    drawName(d);

    var facts = S.$("dp-facts");
    facts.innerHTML = "";
    var parts = [];
    // a CD's artist and year open the artist's page and the decade's
    if (cd && d.artist) facts.appendChild(musicButton(d.artist, "artist", "artist", d.artist));
    else if (d.artist) parts.push(d.artist);
    if (cd && S.music.decadeOf(d.year)) facts.appendChild(musicButton(String(d.year), "year", "year", S.music.decadeOf(d.year)));
    else if (d.year) parts.push(String(d.year));
    if (given(d.season)) parts.push(S.t("cat.season", { n: d.season }));
    if (given(d.disc)) parts.push(S.t("dp.disc", { n: d.disc }));
    if (cd && d.track_count) parts.push(S.t("cat.tracks", { n: d.track_count }));
    if (d.runtime) parts.push(runtimeText(d.runtime));
    parts.forEach(function (p) { facts.appendChild(element("span", "", p)); });
    if (d.age_rating) facts.appendChild(element("span", "dp-age", d.age_rating));
    if (typeof d.rating === "number" && d.rating > 0) facts.appendChild(element("span", "dp-rating", "\u2605 " + d.rating.toFixed(1)));
    // With an OMDb key on the server: IMDb's, Rotten Tomatoes' and Metacritic's.
    var r = d.ratings || {};
    if (r.imdb) facts.appendChild(element("span", "dp-imdb", "IMDb " + r.imdb));
    if (r.rotten_tomatoes) facts.appendChild(element("span", "dp-score", "Rotten Tomatoes " + r.rotten_tomatoes));
    if (r.metacritic) facts.appendChild(element("span", "dp-score", "Metacritic " + r.metacritic));
    facts.appendChild(element("span", "dp-kind", cd ? "CD" : d.format === "bluray" ? "Blu-ray" : "DVD"));
    if (d.watched) facts.appendChild(element("span", "dp-seen", "\u2713 " + S.t(cd ? "cat.listened" : "cat.watched")));

    drawActions(d);
    S.$("dp-resume").textContent = d.resume ? S.t("cat.stoppedAt", { time: S.formatTime(d.resume.time) }) : "";
    S.$("dp-tagline").textContent = d.tagline || "";
    drawSynopsis(d);
    var genres = S.$("dp-genres");
    genres.textContent = "";
    if (cd) (d.genres || []).forEach(function (g, i) { genres.appendChild(musicButton(g, "genre:" + i, "genre", g)); });
    else genres.textContent = (d.genres || []).join(", ");
  }

  // A CD without a synopsis of its own shows the start of its Wikipedia article.
  function drawSynopsis(d) {
    var about = !d.synopsis && d.kind === "cd" && album.id === d.id ? album.about : "";
    S.$("dp-synopsis").textContent = d.synopsis || about;
    S.$("dp-source").textContent = about ? "Wikipedia" : "";
  }

  // A word of a CD's page that opens a music page (music.js); Back from it returns here, on the word.
  function musicButton(label, key, by, value) {
    return button("fact", label, key, function () {
      var here = disc;
      stopPolling();
      opening++;
      S.music.open(by, value, wayBack(here, key));
    });
  }

  function drawActions(d) {
    var cd = d.kind === "cd";
    var row = S.$("dp-actions");
    row.innerHTML = "";
    var go = button("btn primary", "", "play", function () { play(d, !!d.resume); });
    go.appendChild(svg("M8 5v14l11-7z"));
    go.appendChild(element("span", "", d.resume ? S.t("cat.continue") : S.t(cd ? "dp.listen" : "dp.play")));
    row.appendChild(go);
    if (d.resume) {
      row.appendChild(button("btn", S.t("cat.startOver"), "over", function () { play(d, false); }));
      row.appendChild(button("btn", S.t("cat.removeContinue"), "forget", function () {
        S.api.clearResume(d.id).then(reload, reload);
      }));
    }
    if (!cd) {  // the disc opens with watching together on, for others to join
      var together = button("btn", "", "together", function () { play(d, !!d.resume, { together: true }); });
      together.appendChild(svg("M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"));
      together.appendChild(element("span", "", S.t("dp.together")));
      row.appendChild(together);
    }
    if (cd && d.artist) {
      var radio = button("btn", "", "radio", function () { play(d, false, S.music.start("artist", d.artist, true)); });
      radio.appendChild(svg("M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM7.8 7.8 6.3 6.3a8 8 0 0 0 0 11.4l1.5-1.5a6 6 0 0 1 0-8.4zm8.4 0a6 6 0 0 1 0 8.4l1.5 1.5a8 8 0 0 0 0-11.4z"));
      radio.appendChild(element("span", "", S.t("mix.radio")));
      row.appendChild(radio);
    }
    var seen = button("btn toggle" + (d.watched ? " on" : ""), "\u2713 " + S.t(cd ? "cat.listened" : "cat.watched"), "watched", function () {
      toggle("watched", S.api.setWatched);
    });
    seen.setAttribute("aria-pressed", d.watched ? "true" : "false");
    row.appendChild(seen);
    var fav = button("btn toggle" + (d.favorite ? " on" : ""), "\u2665 " + S.t("dp.favorite"), "favorite", function () {
      toggle("favorite", S.api.setFavorite);
    });
    fav.setAttribute("aria-pressed", d.favorite ? "true" : "false");
    row.appendChild(fav);
  }

  function svg(path) {
    var NS = "http://www.w3.org/2000/svg";
    var s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    var p = document.createElementNS(NS, "path");
    p.setAttribute("d", path);
    s.appendChild(p);
    return s;
  }

  // Watched and favorite change at once, and back if the server refuses; the focus stays on the button.
  function toggle(field, send) {
    var d = disc, want = !d[field];
    d[field] = want;
    marked[field] = want;
    drawHero(d);
    refocus(field);
    send(d.id, want).then(null, function () {
      if (disc !== d) return;
      d[field] = !want;
      marked[field] = !want;
      drawHero(d);
      refocus(field);
      S.dialog.show({ title: S.t("dp.saveFailed"), text: "", buttons: [{ label: S.t("ok"), action: function () {} }], onBack: function () {} });
    });
  }

  // ------------------------------------------------------------------ the sections below
  function section(title, note) {
    var sec = element("section", "dp-section");
    sec.appendChild(element("h2", "", title));
    if (note) sec.appendChild(element("p", "muted dp-note", note));
    return sec;
  }

  // A row of tiles that moves sideways with the focus.
  function shelf(sec, className) {
    var row = element("div", "shelf " + (className || ""));
    row.setAttribute("data-hscroll", "");
    sec.appendChild(row);
    return row;
  }

  // A title or chapter: its still (or its number while there is none), its name and length. OK plays it.
  function tile(row, o) {
    var t = button("tile", undefined, o.key, function () { play(disc, false, o.start); });
    var still = element("span", "still");
    if (o.thumb !== undefined) still.setAttribute("data-thumb", o.thumb);
    still.appendChild(element("span", "num", o.num));
    t.appendChild(still);
    t.appendChild(element("span", "name", o.name));
    t.appendChild(element("span", "sub", o.sub || ""));
    row.appendChild(t);
    return t;
  }

  // Puts the stills made so far in their tiles. key: "t<title>" or "t<title>c<chapter>".
  function fillStills(thumbs) {
    Array.prototype.forEach.call(S.$("dp-sections").querySelectorAll("[data-thumb]"), function (still) {
      var path = thumbs[still.getAttribute("data-thumb")];
      if (!path || still.querySelector("img")) return;
      var img = document.createElement("img");
      img.decoding = "async"; // a row of pictures does not hold up the keys
      img.alt = "";
      img.src = S.api.mediaUrl(path);
      still.className = "still has-img";
      still.appendChild(img);
    });
  }

  // The titles worth listing as extras: half a minute or more (shorter are menus' loops), and not the film, an
  // episode, or the title that plays the episodes.
  function extraTitles(dvd) {
    var taken = {}, eps = dvd.episodes;
    if (eps && eps.list.length) {
      eps.list.forEach(function (x) { taken[x.title] = true; });
      taken[eps.play_all] = true;
    } else {
      taken[dvd.main] = true;
    }
    return dvd.titles.filter(function (x) { return !taken[x.n] && x.duration >= 30; });
  }

  function drawDVD(list, dvd) {
    var main = dvd.titles.filter(function (x) { return x.n === dvd.main; })[0];
    if (!main) return;
    var eps = dvd.episodes;
    var series = !!eps && eps.list.length > 0;
    // a still's key, once any is made or some are coming (none without ffmpeg on the server)
    var stills = Object.keys(dvd.thumbs || {}).length > 0 || dvd.thumbs_pending > 0;
    var still = function (title, chapter) { return stills ? "t" + title + (chapter ? "c" + chapter : "") : undefined; };
    var sec, row;
    if (series) {
      sec = section(S.t("dp.episodes"), dvd.thumbs_pending > 0 ? S.t("dp.thumbsComing", { n: dvd.thumbs_pending }) : "");
      row = shelf(sec);
      if (eps.play_all > 0) {
        tile(row, { key: "all", num: "\u25b6", name: S.t("dp.playAll"), start: { title: eps.play_all } }).className += " all";
      }
      eps.list.forEach(function (x) {
        tile(row, { key: "ep:" + x.title + ":" + x.episode, thumb: still(x.title), num: String(x.episode),
          name: S.t("dp.episodeShort", { n: x.episode }) + (x.name ? " · " + x.name : ""), sub: S.formatTime(x.duration),
          start: { title: x.title } });
      });
      list.appendChild(sec);
    }
    // the chapters, but not one that starts in the last seconds (a few discs end so)
    var chapters = main.chapters.map(function (at, i) { return { n: i + 1, at: at }; })
      .filter(function (c) { return c.n === 1 || c.at < main.duration - 3; });
    if (!series && chapters.length > 1) {
      sec = section(S.t("dp.chapters"), dvd.thumbs_pending > 0 ? S.t("dp.thumbsComing", { n: dvd.thumbs_pending }) : "");
      row = shelf(sec);
      chapters.forEach(function (c) {
        tile(row, { key: "ch:" + c.n, thumb: still(main.n, c.n), num: String(c.n), name: S.t("dp.chapter", { n: c.n }),
          sub: S.formatTime(c.at), start: { title: main.n, chapter: c.n } });
      });
      list.appendChild(sec);
    }
    var extras = extraTitles(dvd);
    if (extras.length) {
      sec = section(S.t("dp.extras"), "");
      row = shelf(sec);
      extras.forEach(function (x) {
        tile(row, { key: "t:" + x.n, thumb: still(x.n), num: String(x.n), name: S.t("dp.title", { n: x.n }),
          sub: S.formatTime(x.duration), start: { title: x.n } });
      });
      list.appendChild(sec);
    }
    fillStills(dvd.thumbs || {});
    drawLangs(list, disc, main);
    drawTech(list, main);
  }

  // The menu, audio and subtitle languages the disc opens with, for this account, as on the web page: the default
  // (the settings', or the disc's own) or one the disc has. A choice shows only when the disc has more than one
  // language for it (menus and subtitles: any, so a DVD with its menus in one says which). OK on one lists its languages; the one chosen is kept at once.
  function drawLangs(list, d, main) {
    var dvd = d.dvd, chosen = d.langs, defaults = d.default_langs || { menu: "", audio: "", subtitles: "" };
    if (!chosen) return;
    var codes = function (all, keep) {
      var out = [];
      all.forEach(function (c) { if (c && out.indexOf(c) < 0) out.push(c); });
      if (keep && keep !== "off" && out.indexOf(keep) < 0) out.push(keep);  // chosen in another title
      return out;
    };
    var menus = codes(dvd.menu_languages || [], chosen.menu);
    var audio = codes((main.audio || []).map(function (a) { return a.lang; }), chosen.audio);
    var subs = codes((main.subtitles || []).map(function (s) { return s.lang; }), chosen.subtitles);
    var named = function (code) { return code === "" ? S.t("dp.langByDisc") : code === "off" ? S.t("dp.subsOff") : langName(code); };
    var dflt = function (field) { return S.t("dp.langDefault", { lang: named(defaults[field]) }); };
    var choices = [];
    if (menus.length) choices.push(["menu", S.t("dp.menuLang"), menus]);
    if ((main.audio || []).length > 1) choices.push(["audio", S.t("dp.audio"), audio]);
    if ((main.subtitles || []).length > 0) choices.push(["subtitles", S.t("dp.subtitles"), ["off"].concat(subs)]);
    if (!choices.length) return;
    var sec = section(S.t("dp.langs"), S.t("dp.langsNote"));
    sec.className += " dp-langs";
    var row = element("div", "row");
    choices.forEach(function (c) {
      var field = c[0], value = chosen[field] || "";
      var b = button("btn", undefined, "lang:" + field, function () {
        var options = [""].concat(c[2]);
        S.dialog.show({
          title: c[1], list: true, focus: Math.max(0, options.indexOf(value)), onBack: function () {},
          buttons: options.map(function (code) {
            return { label: (code === value ? "\u2713 " : "") + (code === "" ? dflt(field) : named(code)), action: function () { chooseLang(field, code); } };
          })
        });
      });
      b.appendChild(element("span", "k", c[1]));
      b.appendChild(element("span", "v", value === "" ? dflt(field) : named(value)));
      row.appendChild(b);
    });
    sec.appendChild(row);
    list.appendChild(sec);
  }

  // Kept at once; put back, with a word, if the server refuses.
  function chooseLang(field, code) {
    var d = disc;
    if (!d || !d.langs) return;
    var before = d.langs;
    var next = { menu: before.menu, audio: before.audio, subtitles: before.subtitles };
    next[field] = code;
    d.langs = next;
    draw(d, true);
    refocus("lang:" + field);
    S.api.setLangs(d.id, next).then(null, function () {
      if (disc !== d) return;
      d.langs = before;
      draw(d, true);
      refocus("lang:" + field);
      S.dialog.show({ title: S.t("dp.saveFailed"), text: "", buttons: [{ label: S.t("ok"), action: function () {} }], onBack: function () {} });
    });
  }

  function drawTech(list, main) {
    var v = main.video || {};
    var rows = [];
    var video = [v.codec, v.standard, v.aspect, v.width && v.height ? v.width + "\u00d7" + v.height : ""].filter(Boolean).join(" · ");
    if (video) rows.push([S.t("dp.video"), video]);
    if (main.audio && main.audio.length) {
      rows.push([S.t("dp.audio"), main.audio.map(function (a) {
        return langName(a.lang) + " · " + a.codec + " " + channelsText(a.channels) + kindText(a.kind);
      }).join("\n")]);
    }
    if (main.subtitles && main.subtitles.length) {
      rows.push([S.t("dp.subtitles"), main.subtitles.map(function (s) { return langName(s.lang) + kindText(s.kind); }).join("\n")]);
    }
    if (!rows.length) return;
    var sec = section(S.t("dp.tech"));
    var dl = element("dl", "dp-tech");
    rows.forEach(function (r) {
      dl.appendChild(element("dt", "", r[0]));
      dl.appendChild(element("dd", "", r[1]));
    });
    sec.appendChild(dl);
    list.appendChild(sec);
  }

  // A CD's tracks, one under the other; OK plays the CD from that track.
  function drawTracks(list, tracks) {
    if (!tracks || !tracks.length) return;
    var sec = section(S.t("dp.tracks"));
    var rows = element("div", "dp-tracks");
    tracks.forEach(function (t) {
      var row = button("track", undefined, "tr:" + t.n, function () { play(disc, false, { track: t.n }); });
      row.appendChild(element("span", "n", String(t.n)));
      row.appendChild(element("span", "t", t.title || ""));
      row.appendChild(element("span", "d", t.length ? S.formatTime(t.length) : ""));
      rows.appendChild(row);
    });
    sec.appendChild(rows);
    list.appendChild(sec);
  }

  // The artist's other CDs in the library, along a row; Back from one returns here.
  function drawMoreBy(list, d) {
    var more = d.artist ? S.music.albumsOf(d.artist, d.id) : [];
    if (!more.length) return;
    var sec = section(S.t("dp.moreBy", { name: d.artist }));
    var row = shelf(sec, "albums");
    more.forEach(function (x) {
      var key = "album:" + x.id;
      var b = button("tile album", undefined, key, function () {
        var here = disc;
        S.discPage.openFrom(x, wayBack(here, key));
      });
      var still = element("span", "still");
      var img = document.createElement("img");
      img.decoding = "async"; // a row of pictures does not hold up the keys
      img.alt = "";
      img.src = S.api.coverUrl(x);
      still.appendChild(img);
      b.appendChild(still);
      b.appendChild(element("span", "name", x.title));
      b.appendChild(element("span", "sub", String(x.year || "")));
      row.appendChild(b);
    });
    list.appendChild(sec);
  }

  // The cast and crew, along a row: the director and creators first, as TMDB lists them.
  function drawPeople(list, people) {
    if (!people || !people.length) return;
    var sec = section(S.t("dp.people"));
    var row = shelf(sec, "people");
    people.forEach(function (p, i) {
      var b = button("person", undefined, "p:" + i, function () { openPerson(p.id, "p:" + i); });
      var face = element("span", "face");
      face.appendChild(element("span", "", initials(p.name)));
      if (p.photo) {
        var img = document.createElement("img");
        img.decoding = "async"; // a row of pictures does not hold up the keys
        img.alt = "";
        img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); };
        img.src = S.api.mediaUrl(p.photo);
        face.appendChild(img);
      }
      b.appendChild(face);
      b.appendChild(element("span", "name", p.name));
      var role = p.kind === "director" ? S.t("dp.director") : p.kind === "creator" ? S.t("dp.creator") : p.role || "";
      b.appendChild(element("span", "sub", role));
      row.appendChild(b);
    });
    list.appendChild(sec);
  }

  function drawSections(d) {
    var list = S.$("dp-sections");
    list.innerHTML = "";
    if (d.kind === "cd") {
      drawTracks(list, d.tracks);
      drawMoreBy(list, d);
    } else if (d.dvd) drawDVD(list, d.dvd);
    drawPeople(list, d.people);
    drawCredits(list, d.credits);
  }

  // The data sources whose terms ask to be named where their data shows: TheTVDB, with its logo.
  function drawCredits(list, credits) {
    if (!credits || credits.indexOf("tvdb") === -1) return;
    var p = element("p", "muted dp-credit");
    var logo = document.createElement("img");
    logo.src = S.api.mediaUrl("/static/credits/tvdb.png");
    logo.alt = "TheTVDB";
    p.appendChild(logo);
    p.appendChild(element("span", "", S.t("dp.creditTvdb")));
    list.appendChild(p);
  }

  // ------------------------------------------------------------------ drawing and loading
  function focusedKey() {
    var el = document.activeElement;
    return el && S.$("disc").contains(el) ? el.getAttribute("data-key") : null;
  }

  function refocus(key) {
    var el = key && S.$("disc").querySelector('[data-key="' + String(key).replace(/["\\]/g, "\\$&") + '"]');
    S.focus.setScope(S.$("disc"), el || S.$("dp-actions").firstChild);
  }

  function draw(d, keepFocus) {
    var key = keepFocus ? focusedKey() : null;
    var scroll = S.$("dp-scroll").scrollTop;
    drawArt(d);
    drawHero(d);
    drawSections(d);
    refocus(key);
    if (keepFocus) S.$("dp-scroll").scrollTop = scroll;
  }

  function stopPolling() {
    clearTimeout(poll);
    poll = null;
  }

  // The page's answer: drawn again with the focus where it was, then asked again while stills are coming.
  function fetchDetail(id, mine, redraw) {
    S.api.detail(id).then(function (answer) {
      if (mine !== opening) return;
      for (var field in marked) answer[field] = marked[field];
      disc = answer;
      if (redraw) {
        draw(answer, true);
        if (wanted) goBackTo(wanted);
        wanted = null;
      }
      else fillStills((answer.dvd && answer.dvd.thumbs) || {});
      if (answer.dvd && answer.dvd.thumbs_pending > 0) {
        poll = setTimeout(function () { fetchDetail(id, mine, false); }, POLL_MS);
      }
    }, function (err) {
      if (mine !== opening) return;
      if (err.status === 401 && S.api.loginEnded) S.app.loginAgain();
    });
  }

  function fetchAlbum(d, mine) {
    if (d.kind !== "cd" || d.synopsis || album.id === d.id) return;
    S.api.album(d.id).then(function (a) {
      album = { id: d.id, about: S.music.oneText(a.about) };
      if (mine === opening) drawSynopsis(disc);
    }, function () { /* the page does without it */ });
  }

  // Puts the page back where it was left, once what had the focus is there.
  function goBackTo(place) {
    if (!place.key || !S.$("disc").querySelector('[data-key="' + String(place.key).replace(/["\\]/g, "\\$&") + '"]')) return;
    S.$("dp-scroll").scrollTop = place.top;
    refocus(place.key);
  }

  // What brings another page's viewer back to this one, where it is now.
  function wayBack(d, key) {
    var place = { key: key, top: S.$("dp-scroll").scrollTop };
    return function () { open(d, place); };
  }

  // place: where the page was, when coming back to it.
  function open(d, place) {
    stopPolling();
    opening++;
    disc = d;
    marked = {};
    S.show("disc");
    S.$("dp-scroll").scrollTop = 0;
    draw(d, false);
    wanted = place || null;
    if (place) goBackTo(place);
    fetchDetail(d.id, opening, true);
    fetchAlbum(d, opening);
  }

  // A person's page, from the cast; Back from it comes back here, the focus on that person.
  function openPerson(id, key) {
    var here = disc;
    stopPolling();
    opening++;
    S.person.open(id, wayBack(here, key));
  }

  // After a change (Continue forgotten), or back from the player: the page asked again, the focus on Play.
  function reload() {
    if (!disc) return;
    stopPolling();
    opening++;
    fetchDetail(disc.id, opening, true);
  }

  // The player takes over: an answer still on its way is dropped, and the page is asked again on the way back.
  function play(d, resume, start) {
    stopPolling();
    opening++;
    onPlay(d, resume, start);
  }

  function close() {
    stopPolling();
    opening++;
    disc = null;
    var back = trail.pop();
    if (back) back();
    else onBack();
  }

  function firstInView(row) {
    var left = row.getBoundingClientRect().left;
    for (var el = row.firstElementChild; el; el = el.nextElementSibling) {
      if (el.getBoundingClientRect().left >= left - 1) return el;
    }
    return null;
  }

  S.discPage = {
    init: function (handlers) {
      onPlay = handlers.play;
      onBack = handlers.back;
    },
    // From the library: the way back is the library.
    open: function (d) {
      trail = [];
      open(d);
    },
    // From another page (a person's): back returns there.
    openFrom: function (d, back) {
      trail.push(back);
      open(d);
    },
    // Back from the player: the page again, its resume and watched state read anew.
    reopen: function () {
      if (disc) open(disc);
      else onBack();
    },
    current: function () { return disc; },
    handleKey: function (name) {
      wanted = null;  // the viewer goes elsewhere: the page stays there
      if (name === "back") { close(); return; }
      if (name === "enter") { S.focus.activate(); return; }
      if (name === "play" || name === "playpause") { if (disc) play(disc, !!disc.resume); return; }
      if (name !== "left" && name !== "right" && name !== "up" && name !== "down") return;
      var from = document.activeElement;
      if (S.focus.move(name)) {
        var to = document.activeElement;
        if (name === "up" && (S.$("dp-actions").contains(to) || S.$("dp-facts").contains(to))) S.$("dp-scroll").scrollTop = 0;
        // from the buttons into a row: its first tile in view, as a row is read from its start
        if (name === "down" && S.$("dp-actions").contains(from) && to.parentNode.hasAttribute("data-hscroll")) {
          S.focus.focus(firstInView(to.parentNode) || to);
        }
        return;
      }
      // Nothing more to focus that way: the page still scrolls, to read what is below the last row.
      var box = S.$("dp-scroll");
      if (name === "down") box.scrollTop += SCROLL_STEP;
      else if (name === "up") box.scrollTop -= SCROLL_STEP;
    }
  };
})(window.Streamiso);
