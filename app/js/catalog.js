// The library, as on the web page: a tab for the favorites and one for each library the user sees, and in the
// tab chosen a grid of covers, the discs in progress first, then DVDs and then CDs. The discs of a TV season, or
// of a film on several discs, form one card, which opens a view with those discs. Discs already watched or
// listened to are hidden until the eye button in the header shows them. OK on a disc opens its page.
(function (S) {
  "use strict";

  var data = null;            // the last answer of /api/discs
  var lastId = null;          // the card that had the focus: a disc id, or a season's key
  var openKey = null;         // the season whose discs show right after its card, if any
  var observer = null;
  var drawn = "";             // what the list on the screen was drawn from (see drawnFrom)
  var missed = false;         // a cover did not load: the list is drawn again at the next answer
  var usable = false;         // the list was there to use while the server answered
  var asked = 0;              // counts the times the library was asked for, so an old answer is dropped
  var onOpen = null, onServers = null;
  var onJoin = null;
  var toBuild = [], built = 0, building = 0;  // the cards still to come (see "a big library, in pieces")
  var fresh = [];             // the cards built since their covers were last seen to
  var lettersHere = [];       // the letter of each card of the DVDs and CDs
  var watching = [];  // the server's sessions, for Watching now
  // The "Hide watched" switch, on unless turned off. (It replaced "streamiso.showSeen", which is ignored, so
  // every TV starts with it on.)
  var SEEN_KEY = "streamiso.hideSeen";
  var showSeen = false;       // also list the discs already watched / listened to
  try { showSeen = localStorage.getItem(SEEN_KEY) === "0"; } catch (e) { /* storage is optional */ }
  // The tab chosen last: "all", "favorites", or "library:" and a library's name.
  var TAB_KEY = "streamiso.tab";
  var EVERYTHING = "all", FAVORITES = "favorites", PLAYLISTS = "playlists", LIBRARY = "library:";
  var onPlaylist = null, onCollection = null;
  var playlistsShown = 0;     // counts the times the Playlists tab was drawn, so an old answer is dropped
  var tabJustChosen = false;
  var lastSection = null;    // the title of the row a card was last chosen in  // the Playlists tab was just chosen: the focus stays on it
  var tabKey = "";
  try { tabKey = localStorage.getItem(TAB_KEY) || ""; } catch (e) { /* storage is optional */ }

  // ---------------------------------------------------------------- seasons
  // Season and disc numbers written in a title, e.g. "Friends S01 D02", "Lost - Season 2 Disc 3", "Dexter T1
  // Disco 4". The series name is what comes before the season. Keep SEASON_RE, DISC_RE, FILM_DISC_RE and
  // seasonOf() in step with catalog/static/app.js in the StreamISO repository, so the TV groups discs as the web
  // page does.
  var SEASON_RE = /(?:^|[\s\-\u2013:,(])(?:season|temporada|saison|staffel|s|t)\s*0*(\d{1,3})(?=$|[\s\-\u2013:,)]|d(?:is[ck]o?)?\s*\d|e\d)/i;
  var DISC_RE = /(?:^|[\s\-\u2013:,(\d])(?:dis[ck]o?|dvd|d)\s*0*(\d{1,3})(?=$|[^\d])/i;
  // Disc number of a film on several discs, e.g. "Titanic Disc 2", "Ben-Hur D2", "Gandhi (Disco 1 de 2)".
  var FILM_DISC_RE = /(?:^|[\s\-\u2013:,(\[])(?:dis[ck]o?|dvd|cd|d)\s*0*(\d{1,2})(?=$|[\s\-\u2013:,)\]]|\s*(?:of|de|\/)\s*\d)/i;

  function given(v) { return v !== null && v !== undefined; }

  function parseTitle(title) {
    var t = String(title || "");
    var m = SEASON_RE.exec(t);
    if (!m) return null;
    var name = t.slice(0, m.index).replace(/[\s\-\u2013:,(]+$/, "").trim();
    var dm = DISC_RE.exec(t.slice(m.index + m[0].length));
    return { name: name, season: Number(m[1]), disc: dm ? Number(dm[1]) : null };
  }

  function parseFilmDisc(title) {
    var t = String(title || "");
    var m = FILM_DISC_RE.exec(t);
    if (!m) return null;
    var name = t.slice(0, m.index).replace(/[\s\-\u2013:,(\[]+$/, "").trim();
    return name ? { name: name, disc: Number(m[1]) } : null;
  }

  // The season a DVD belongs to, from its edited season, its title, or (when the title says nothing) its file
  // name or volume label. Discs matched to a TV series on TMDB are grouped by that series, so a revival with the
  // same name as the original stays apart from it. Without a season, a DVD with a disc number (edited, or
  // "Titanic Disc 2" in its title, file name or label) is a film on several discs: season is null and the discs
  // of the same film name form one group. Otherwise null.
  // It is worked out once for each disc: sorting and grouping a big library ask for it thousands of times.
  var seasons = window.WeakMap ? new WeakMap() : null;
  function seasonOf(d) {
    if (d.kind === "cd") return null;
    if (!seasons) return readSeason(d);
    if (!seasons.has(d)) seasons.set(d, readSeason(d));
    return seasons.get(d);
  }

  function readSeason(d) {
    var fromTitle = parseTitle(d.title);
    var file = String(d.rel || "").replace(/^.*\//, "").replace(/\.[^.]*$/, "").replace(/[_.]+/g, " ");
    var label = String(d.label || "").replace(/[_.]+/g, " ");
    var p = fromTitle || parseTitle(file) || parseTitle(label) || {};
    var name = (fromTitle && fromTitle.name) || d.title;
    var season = given(d.season) ? d.season : p.season;
    if (!name) return null;
    if (!given(season)) {
      var film = parseFilmDisc(d.title);
      var f = film || parseFilmDisc(file) || parseFilmDisc(label) || {};
      var disc = given(d.disc) ? d.disc : f.disc;
      if (!given(disc)) return null;
      name = (film && film.name) || d.title;
      return { key: "film:" + name.toLowerCase(), name: name, season: null, disc: disc };
    }
    var series = d.tmdb_series ? "tmdb:" + d.tmdb_series : name.toLowerCase();
    return { key: series + "|" + season, name: name, season: season, disc: given(d.disc) ? d.disc : p.disc };
  }

  // "Friends – Season 2", or just the name of a film on several discs.
  function groupHeading(s) { return s.season === null ? s.name : S.t("cat.seasonHeading", { name: s.name, n: s.season }); }

  function byDiscNumber(a, b) {
    var sa = seasonOf(a), sb = seasonOf(b);  // null: a film on one disc, in a collection
    var da = sa ? sa.disc : null, db = sb ? sb.disc : null;
    return ((given(da) ? da : 9999) - (given(db) ? db : 9999)) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0);
  }

  // The next disc of each series (or film on several discs) begun: the first one not watched after the last one
  // watched, going on to the next season once one is all watched. None while one of its discs is in progress.
  function nextUp(discs) {
    var series = {};
    discs.forEach(function (d) {
      var s = seasonOf(d);
      if (!s) return;
      var id = s.season === null ? s.key : s.key.slice(0, s.key.lastIndexOf("|"));
      (series[id] = series[id] || []).push({ season: given(s.season) ? s.season : 0, disc: given(s.disc) ? s.disc : 0, d: d });
    });
    var out = [];
    Object.keys(series).forEach(function (id) {
      var list = series[id];
      if (list.some(function (x) { return x.d.resume; })) return;
      list.sort(function (a, b) { return a.season - b.season || a.disc - b.disc || (a.d.title < b.d.title ? -1 : a.d.title > b.d.title ? 1 : 0); });
      var last = -1;
      list.forEach(function (x, i) { if (x.d.watched) last = i; });
      if (last < 0) return;
      for (var i = last + 1; i < list.length; i++) {
        if (!list[i].d.watched) { out.push(list[i].d); return; }
      }
    });
    return out;
  }

  // A collection's discs in order, as on the web page: the films by year, disc and title, and each series whole at
  // the year it began, season after season (S1 D1, S1 D2, S2 D1...), whether its discs have that year or their
  // season's.
  function inOrder(discs) {
    var began = {};
    var all = discs.map(function (d) {
      var s = seasonOf(d), year = given(d.year) ? d.year : 99999;
      var series = s && given(s.season) ? s.key.slice(0, s.key.lastIndexOf("|")) : "";
      if (series) began[series] = Math.min(year, given(began[series]) ? began[series] : 99999);
      return { d: d, s: s, series: series, year: year };
    });
    all.forEach(function (x) { if (x.series) x.year = began[x.series]; });
    all.sort(function (a, b) {
      var first = a.year - b.year || (a.series ? 1 : 0) - (b.series ? 1 : 0);
      if (!first && a.series) first = (a.series < b.series ? -1 : a.series > b.series ? 1 : 0) || a.s.season - b.s.season;
      return first || byDiscNumber(a.d, b.d);
    });
    return all.map(function (x) { return x.d; });
  }

  // The card a disc shares with others: its season's, or its film's on several discs. The numbered discs of a
  // collection that came out in the same year are one film, even if their titles differ.
  function groupOf(d) {
    var s = seasonOf(d);
    if (s && s.season === null && d.collection && d.year) {
      return { key: "film:" + d.collection.key + "@" + d.year, name: s.name, season: null, disc: s.disc };
    }
    return s;
  }

  // Replaces the discs of a season (or of a film) that has more than one by a single group, at the place of its
  // first disc.
  function collapse(items) {
    var groups = {};
    items.forEach(function (d) {
      var s = groupOf(d);
      if (!s) return;
      if (!groups[s.key]) groups[s.key] = { key: s.key, name: s.name, season: s.season, discs: [] };
      groups[s.key].discs.push(d);
    });
    var out = [], placed = {};
    items.forEach(function (d) {
      var s = groupOf(d);
      var g = s && groups[s.key];
      if (!g || g.discs.length < 2) { out.push(d); return; }
      if (placed[g.key]) return;
      placed[g.key] = true;
      g.discs.sort(byDiscNumber);
      out.push(g);
    });
    return out;
  }

  // ---------------------------------------------------------------- tabs
  // Everything (with more than one library), the favorites, then the libraries in the order of the settings. None when the server has no library yet.
  function tabs() {
    var libraries = (data && data.libraries) || [];
    if (!libraries.length) return [];
    var all = libraries.length > 1 ? [{ key: EVERYTHING, label: S.t("cat.all") }] : [];
    return all.concat([{ key: FAVORITES, label: S.t("cat.favorites") }, { key: PLAYLISTS, label: S.t("cat.playlists") }],
      libraries.map(function (l) {
      return { key: LIBRARY + l.name, label: l.name };
    }));
  }

  // The tab shown: the one chosen last, or the first library when it is gone (renamed, removed) or none was.
  function activeTab() {
    var list = tabs();
    if (!list.length) return "";
    for (var i = 0; i < list.length; i++) if (list[i].key === tabKey) return tabKey;
    for (var j = 0; j < list.length; j++) if (list[j].key.indexOf(LIBRARY) === 0) return list[j].key;
    return list[0].key;
  }

  // The discs of the tab shown (all of them with no tabs).
  function tabDiscs() {
    var key = activeTab();
    if (!key || key === EVERYTHING) return data.discs;
    if (key === FAVORITES) return data.discs.filter(function (d) { return d.favorite; });
    if (key === PLAYLISTS) return [];
    var name = key.slice(LIBRARY.length);
    return data.discs.filter(function (d) { return (d.libraries || []).indexOf(name) >= 0; });
  }

  function renderTabs() {
    var bar = S.$("catalog-tabs"), at = bar.scrollLeft;
    bar.innerHTML = "";
    var shown = activeTab();
    tabs().forEach(function (tab) {
      var b = element("button", "btn tab" + (tab.key === shown ? " on" : ""), tab.label);
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("data-focusable", "");
      b.setAttribute("data-tab", tab.key);
      b.setAttribute("aria-selected", tab.key === shown ? "true" : "false");
      b.addEventListener("click", function () { chooseTab(tab.key); });
      bar.appendChild(b);
    });
    // more tabs than fit: where the bar was, with the tab shown in sight
    bar.scrollLeft = at;
    var on = bar.querySelector(".tab.on");
    if (on) S.focus.reveal(on);
  }

  // Shows a tab; the focus stays on it, to choose another.
  function chooseTab(key) {
    tabKey = key;
    try { localStorage.setItem(TAB_KEY, key); } catch (e) { /* lasts until the app closes */ }
    openKey = null;
    lastId = null;
    leftAt = null;
    tabJustChosen = true;
    S.$("catalog-scroll").scrollTop = 0;
    render();
    S.focus.focus(S.$("catalog-tabs").querySelector(selector("data-tab", key)));
  }

  // The discs of a season, as its card lists them: the ones the eye button hides left out.
  function seasonDiscs(key) {
    return tabDiscs().filter(function (d) {
      var s = groupOf(d);
      return s && s.key === key && !seenHidden(d);
    }).sort(byDiscNumber);
  }

  function selector(attr, value) {
    return "[" + attr + '="' + String(value).replace(/["\\]/g, "\\$&") + '"]';
  }

  function element(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  // The server sends a series or film name alone ("Friends", not "Friends S01 D2"), with its season and disc
  // apart: they follow the name on a card, as on the web page, so the discs of a season tell apart.
  function discNumbers(disc) {
    var parts = [];
    if (given(disc.season)) parts.push("S" + disc.season);
    if (given(disc.disc)) parts.push("D" + disc.disc);
    return parts.length ? " · " + parts.join(" ") : "";
  }

  // What a disc's cover says over it, on every page: watched (or listened to), and how far it was watched.
  S.marks = function (cover, disc) {
    if (disc.watched) cover.appendChild(element("span", "seen", S.t(disc.kind === "cd" ? "cat.listened" : "cat.watched")));
    if (disc.resume && disc.resume.pct) {
      var bar = element("span", "bar-resume");
      bar.style.width = Math.min(100, disc.resume.pct) + "%";
      cover.appendChild(bar);
    }
  };

  // onPick: what a press does, instead of opening the disc's page.
  function buildCard(disc, playing, onPick) {
    var card = element("button", "card " + disc.kind);
    card.type = "button";
    card.tabIndex = -1;
    card.setAttribute("data-focusable", "");
    card.setAttribute("data-id", disc.id);
    card.setAttribute("data-letter", letterOfCard(disc));

    var cover = element("span", "cover");
    var img = document.createElement("img");
    img.alt = "";
    img.setAttribute("decoding", "async");  // the focus does not wait for the pictures
    img.setAttribute("data-src", S.api.coverUrl(disc));
    if (disc.cover_fill) img.className = "fill";  // cropped to fill the space, as set in the editor
    cover.appendChild(img);
    cover.appendChild(element("span", "tag", disc.kind === "cd" ? "CD" : disc.format === "bluray" ? "Blu-ray" : "DVD"));
    S.marks(cover, disc);
    card.appendChild(cover);
    card.appendChild(element("span", "card-title", disc.title + discNumbers(disc)));
    var note = disc.id === playing ? S.t("cat.nowOpen") : disc.resume ? S.t("cat.continueAt", { time: S.formatTime(disc.resume.time) }) : "";
    card.appendChild(element("span", "card-resume", note));

    card.addEventListener("click", function () { lastId = disc.id; (onPick || onOpen)(disc); });
    card.addEventListener("focus", function () { lastId = disc.id; });
    return card;
  }

  // A season's card: the first disc's cover drawn as a small stack of cases.
  function buildGroup(g, playing) {
    var first = g.discs[0];
    var watched = g.discs.every(function (d) { return d.watched; });
    var resumed = null, open = false;
    g.discs.forEach(function (d) {
      if (d.resume && !resumed) resumed = d;
      if (d.id === playing) open = true;
    });

    var card = element("button", "card dvd stack" + (g.key === openKey ? " open" : ""));
    card.type = "button";
    card.tabIndex = -1;
    card.setAttribute("data-focusable", "");
    card.setAttribute("data-group", g.key);
    card.setAttribute("data-letter", letterOfCard(g));
    card.setAttribute("aria-expanded", g.key === openKey ? "true" : "false");

    var cover = element("span", "cover");
    var img = document.createElement("img");
    img.alt = "";
    img.setAttribute("decoding", "async");
    img.setAttribute("data-src", S.api.coverUrl(first));
    if (first.cover_fill) img.className = "fill";
    cover.appendChild(img);
    cover.appendChild(element("span", "tag", S.t("cat.discs", { n: g.discs.length })));
    cover.appendChild(element("span", "unfold", "\u203a"));
    if (watched) cover.appendChild(element("span", "seen", S.t("cat.watched")));
    card.appendChild(cover);
    card.appendChild(element("span", "card-title", g.name));
    var number = resumed && seasonOf(resumed).disc;
    var note = open ? S.t("cat.nowOpen") : resumed ? (given(number) ? S.t("cat.continueDisc", { n: number }) : S.t("cat.continue"))
      : g.season === null ? (first.year ? String(first.year) : "") : S.t("cat.season", { n: g.season });
    card.appendChild(element("span", "card-resume", note));

    card.addEventListener("click", function () { toggleSeason(g.key); });
    card.setAttribute("aria-label", groupHeading(g));
    card.addEventListener("focus", function () { lastId = g.key; });
    return card;
  }

  // Who watches a session: its viewers, else who opened it.
  function watcherNames(s) {
    var names = [];
    (s.viewers || []).forEach(function (v) { if (names.indexOf(v.user.name) === -1) names.push(v.user.name); });
    if (!names.length && s.opened_by) names.push(s.opened_by.user.name);
    return names;
  }

  // Watching now: the sessions with watching together on, playing a disc this account sees. A press joins one.
  function addWatching(list) {
    var items = [];
    watching.forEach(function (s) {
      var disc = s.together && s.disc && S.catalog.disc(s.disc.id);
      if (disc) items.push({ session: s, disc: disc });
    });
    if (!items.length) return;
    list.appendChild(element("div", "section-title", S.t("cat.watchingNow")));
    var grid = element("div", "grid");
    items.forEach(function (it) {
      var card = buildCard(it.disc, null, function (disc) { onJoin(disc, it.session.id); });
      card.removeAttribute("data-id");
      card.setAttribute("data-session", it.session.id);
      card.querySelector(".card-resume").textContent = watcherNames(it.session).join(", ");
      grid.appendChild(card);
    });
    list.appendChild(grid);
  }

  // ---------------------------------------------------------------- a big library, in pieces
  // A TV takes more than a second to make the cards of a big library, and answers no key meanwhile. So the first ones,
  // more than a screen of them, are made at once, and the others a few at a time, in order, between one key and the next.
  var AT_ONCE = 42, PIECE = 7, PIECE_MS = 8;

  function inTurn(step) {
    if (toBuild.length || built >= AT_ONCE) toBuild.push(step);
    else step();
  }

  function stopBuilding() {
    clearTimeout(building);
    toBuild = [];
    fresh = [];
    built = 0;
  }

  // Makes the cards still to come while more() says so, and sees to their covers.
  function build(more) {
    while (toBuild.length && more()) toBuild.shift()();
    fresh.forEach(function (card) {
      var img = card.querySelector("img[data-src]");
      if (img && !img.getAttribute("src")) observer.observe(img);
    });
    fresh = [];
  }

  function buildOn() {
    building = setTimeout(function () {
      var until = Date.now() + PIECE_MS;
      build(function () { return Date.now() < until; });
      if (toBuild.length) buildOn();
    }, 16);
  }

  // Before the focus moves: there must be cards after the one it is on, or it would jump over the ones to come.
  function buildAhead() {
    if (!toBuild.length) return;
    var cards = S.$("catalog-list").getElementsByClassName("card"), active = document.activeElement;
    build(function () {
      for (var i = cards.length - 1; i >= 0 && i >= cards.length - 3 * PIECE; i--) if (cards[i] === active) return true;
      return false;
    });
  }

  function addSection(list, title, items, playing, kind) {
    if (!items.length) return;
    var grid = element("div", kind ? "grid kind" : "grid");
    grid.setAttribute("data-section", title);
    // the row a card was chosen in: a disc can be in two (a genre's and the DVDs'), the focus comes back to that one
    grid.addEventListener("focus", function () { lastSection = title; }, true);
    if (kind) lettersHere = lettersHere.concat(items.map(letterOfCard));
    function add(card) {
      grid.appendChild(card);
      fresh.push(card);
      built++;
    }
    function addItem(item) {
      if (!item.discs) { add(buildCard(item, playing)); return; }
      add(buildGroup(item, playing));
      // an open season: its discs follow its card, coming out of it one after another
      if (item.key === openKey) {
        seasonDiscs(item.key).forEach(function (d, i) {
          var card = buildCard(d, playing);
          card.className += " in-group";
          card.style.animationDelay = (i * 60) + "ms";
          add(card);
        });
      }
    }
    inTurn(function () {
      list.appendChild(element("div", "section-title", title));
      list.appendChild(grid);
    });
    for (var i = 0; i < items.length; i += PIECE) {
      inTurn(function (some) { some.forEach(addItem); }.bind(null, items.slice(i, i + PIECE)));
    }
  }

  // ---------------------------------------------------------------- collections
  // Above everything else in a library: the collections with a film in it (all their films, also another library's),
  // in one row that moves sideways. One all watched is hidden with the watched discs.
  function addCollections(list, discs) {
    if (activeTab() === FAVORITES) return;
    var here = {};
    discs.forEach(function (d) { if (d.collection) here[d.collection.key] = true; });
    var shown = S.collection.of(data.discs).filter(function (c) { return here[c.key] && !c.discs.every(seenHidden); });
    if (!shown.length) return;
    list.appendChild(element("div", "section-title", S.t("cat.collections")));
    var row = element("div", "coll-row");
    row.setAttribute("data-hscroll", "");
    shown.forEach(function (c) {
      var card = S.collection.card(c, function () { lastId = "collection:" + c.key; onCollection(c.key); });
      card.addEventListener("focus", function () { lastId = "collection:" + c.key; lastSection = null; });
      row.appendChild(card);
    });
    list.appendChild(row);
  }

  // ---------------------------------------------------------------- genre rows
  // As on the web page: with enough DVDs, a row of each of the most common genres (a season or a collection counts
  // once, by its disc to watch next), the discs not yet watched first, then the best rated; one row of cards.
  var GENRE_ROWS_FROM = 12, GENRE_ROW_MIN = 5, GENRE_ROWS = 4, GENRE_ROW_MAX = 7;
  function genreRows(items) {
    var films = items.map(function (it) {
      if (!it.discs) return it;
      return it.discs.filter(function (d) { return !d.watched; })[0] || it.discs[0];
    }).filter(function (d) { return d.kind !== "cd"; });
    var next = {};  // each collection's film to watch next
    inOrder(films.filter(function (d) { return d.collection; })).forEach(function (d) {
      var k = d.collection.key;
      if (!next[k] || (next[k].watched && !d.watched)) next[k] = d;
    });
    var cards = films.filter(function (d) { return !d.collection || next[d.collection.key] === d; });
    if (cards.length < GENRE_ROWS_FROM) return [];
    var by = {}, keys = [];
    cards.forEach(function (d) {
      var seen = {};
      (d.genres || []).forEach(function (g) {
        var k = String(g).toLowerCase();
        if (seen[k]) return;
        seen[k] = true;
        if (!by[k]) { by[k] = { genre: g, discs: [] }; keys.push(k); }
        by[k].discs.push(d);
      });
    });
    return keys.map(function (k) { return by[k]; })
      .filter(function (r) { return r.discs.length >= GENRE_ROW_MIN; })
      .sort(function (a, b) { return b.discs.length - a.discs.length || (a.genre < b.genre ? -1 : a.genre > b.genre ? 1 : 0); })
      .slice(0, GENRE_ROWS)
      .map(function (r) {
        var list = r.discs.slice().sort(function (a, b) {
          return (a.watched ? 1 : 0) - (b.watched ? 1 : 0) || (b.rating || 0) - (a.rating || 0) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0);
        });
        return { genre: r.genre, discs: list.slice(0, GENRE_ROW_MAX) };
      });
  }

  // ---------------------------------------------------------------- because you watched
  // The server's rows (GET /api/discs because): one of a disc watched in this tab, with the cards shown of the
  // discs it recommends, when there are enough of them; one row of cards.
  var BECAUSE_MIN = 4;
  function becauseRows(discs) {
    var inTab = {};
    discs.forEach(function (d) { inTab[d.id] = d; });
    var out = [];
    (data.because || []).forEach(function (r) {
      var from = inTab[r.from];
      var list = (r.discs || []).map(function (id) { return inTab[id]; })
        .filter(function (d) { return d && !d.resume && !seenHidden(d); });
      if (from && list.length >= BECAUSE_MIN) out.push({ from: from, discs: list.slice(0, GENRE_ROW_MAX) });
    });
    return out;
  }

  // ---------------------------------------------------------------- A to Z
  var LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ#".split("");
  var LETTERS_MIN = 12;  // the fewest cards of the DVDs and CDs that bring the letters
  var ACCENTS = { "\u00c0": "A", "\u00c1": "A", "\u00c2": "A", "\u00c3": "A", "\u00c4": "A", "\u00c5": "A", "\u00c7": "C",
    "\u00c8": "E", "\u00c9": "E", "\u00ca": "E", "\u00cb": "E", "\u00cc": "I", "\u00cd": "I", "\u00ce": "I", "\u00cf": "I",
    "\u00d1": "N", "\u00d2": "O", "\u00d3": "O", "\u00d4": "O", "\u00d5": "O", "\u00d6": "O", "\u00d9": "U", "\u00da": "U",
    "\u00db": "U", "\u00dc": "U", "\u00dd": "Y" };

  // The letter a title sorts under: its first letter without accents ("\u00c9dith" -> "E"), or "#".
  function letterOf(title) {
    var c = String(title || "").replace(/^\s+/, "").charAt(0).toUpperCase();
    c = ACCENTS[c] || c;
    return c >= "A" && c <= "Z" ? c : "#";
  }

  // The letter of a card: its disc's, or the first in order of a season's discs.
  function letterOfCard(item) {
    var lead = !item.discs ? item : item.discs.slice().sort(function (a, b) {
      var x = (a.sort_title || a.title || "").toLowerCase(), y = (b.sort_title || b.title || "").toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    })[0];
    return letterOf(lead.sort_title || lead.title);
  }

  // The letters beside the cards: the ones with a card in the DVDs and CDs can be chosen, the others are dimmed.
  function renderLetters() {
    var nav = S.$("catalog-letters");
    nav.innerHTML = "";
    nav.hidden = lettersHere.length < LETTERS_MIN;
    if (nav.hidden) return;
    var first = {};
    lettersHere.forEach(function (l) { first[l] = true; });
    LETTERS.forEach(function (l) {
      var b = element("button", first[l] ? "letter" : "letter off", l);
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("aria-label", S.t("cat.letter", { l: l }));
      if (first[l]) {
        b.setAttribute("data-focusable", "");
        b.addEventListener("click", function () { jumpTo(l); });
      }
      nav.appendChild(b);
    });
  }

  // The first card of the DVDs and CDs under a letter gets the focus (and comes into view).
  function jumpTo(l) {
    var list = S.$("catalog-list"), which = ".grid.kind .card" + selector("data-letter", l) + ":not(.in-group)";
    build(function () { return !list.querySelector(which); });
    var card = list.querySelector(which);
    if (card) S.focus.focus(card);
  }

  // A picture's address without the media token, which the server renews each time the library is read.
  function withoutToken(url) { return String(url || "").replace(/([?&])t=[^&]*/, "$1"); }

  // The covers on the screen, by address: the list drawn again takes them as they are. A new picture shows only a
  // moment later, and with a new token it comes from the server again: all the covers blinked.
  function coversOf(list) {
    var by = {};
    Array.prototype.forEach.call(list.querySelectorAll("img[data-src]"), function (img) {
      var url = withoutToken(img.getAttribute("data-src"));
      if (img.getAttribute("src") && img.complete && img.naturalWidth) (by[url] = by[url] || []).push(img);
    });
    return by;
  }

  function putCovers(list, by) {
    Array.prototype.forEach.call(list.querySelectorAll("img[data-src]"), function (img) {
      var same = (by[withoutToken(img.getAttribute("data-src"))] || []).pop();
      if (!same) return;
      same.className = img.className;
      img.parentNode.replaceChild(same, img);
    });
  }

  // Covers load as they come near the screen: a big library would otherwise fetch them all at once.
  function loadCovers(list) {
    if (observer) observer.disconnect();
    if (!window.IntersectionObserver) { loadCoversOnScroll(list); return; }
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var img = entry.target;
        img.onerror = function () { missed = true; };  // asked again the next time the library shows
        img.src = img.getAttribute("data-src");
        observer.unobserve(img);
      });
    }, { root: S.$("catalog-scroll"), rootMargin: "500px 0px" });
    Array.prototype.forEach.call(list.querySelectorAll("img[data-src]"), function (img) {
      if (!img.getAttribute("src")) observer.observe(img);
    });
  }

  // The same for engines without IntersectionObserver (Chrome 38 on webOS 3): a check at most once a frame while
  // it scrolls, since each one measures every cover still to come.
  // It stands in for the observer, so disconnect() stops it when the list is drawn again.
  function loadCoversOnScroll(list) {
    var box = S.$("catalog-scroll");
    var pending = Array.prototype.slice.call(list.querySelectorAll("img[data-src]"));
    var waiting = false, over = false;
    function later() {
      if (waiting || !pending.length) return;
      waiting = true;
      requestAnimationFrame(check);
    }
    function check() {
      waiting = false;
      if (over) return;
      var view = box.getBoundingClientRect();
      pending = pending.filter(function (img) {
        var r = img.getBoundingClientRect();
        if (r.bottom < view.top - 500 || r.top > view.bottom + 500 || (!r.width && !r.height)) return true;
        img.onerror = function () { missed = true; };
        img.src = img.getAttribute("data-src");
        return false;
      });
    }
    box.addEventListener("scroll", later);
    observer = { observe: function (img) { pending.push(img); if (!toBuild.length) later(); }, disconnect: function () { over = true; box.removeEventListener("scroll", later); } };
    check();
  }

  // Hidden by the eye button: a disc already watched / listened to and not in progress, as on the web page. They
  // are left out before the discs of a season are grouped, so a season's card holds only the others.
  function seenHidden(d) {
    return !showSeen && !!d.watched && !d.resume;
  }

  // The eye button's words: "watched" for DVDs, "listened" for CDs, "played" for a mix.
  function seenLabel() {
    var hasCd = false, hasDvd = false;
    (data ? tabDiscs() : []).forEach(function (d) { if (d.kind === "cd") hasCd = true; else hasDvd = true; });
    var word = hasCd && !hasDvd ? "Listened" : hasCd ? "Played" : "Watched";
    var btn = S.$("catalog-seen");
    // says what is on screen: "Hide watched" (on) while they are hidden, "Show watched" while shown
    btn.querySelector(".lbl").textContent = S.t((showSeen ? "cat.show" : "cat.hide") + word);
    btn.setAttribute("aria-pressed", showSeen ? "false" : "true");
  }

  function toggleSeen() {
    showSeen = !showSeen;
    try { localStorage.setItem(SEEN_KEY, showSeen ? "0" : "1"); } catch (e) { /* lasts until the app closes */ }
    if (!data) return;
    render();
    S.focus.focus(S.$("catalog-seen"));  // the focus stays on the button, to press it again
  }

  // The library: its collections, then the discs in progress, in a section of their own (even when already watched; one of a season
  // also stays in its season's card), then the DVDs and the CDs that are not hidden.
  function renderLibrary(list) {
    var discs = tabDiscs();
    var progress = discs.filter(function (d) { return d.resume; });
    var grouped = {};
    collapse(discs.filter(function (d) { return !seenHidden(d); })).forEach(function (it) {
      if (it.discs) it.discs.forEach(function (d) { grouped[d.id] = true; });
    });
    var rest = discs.filter(function (d) { return !d.resume || grouped[d.id]; });
    addCollections(list, discs);
    addWatching(list);
    var onlyCd = progress.every(function (d) { return d.kind === "cd"; });
    var anyCd = progress.some(function (d) { return d.kind === "cd"; });
    addSection(list, S.t(onlyCd ? "cat.continueListening" : anyCd ? "cat.continue" : "cat.continueWatching"), progress, data.playing);
    // then the next disc of each series begun, also left in its season's card
    var next = nextUp(discs);
    addSection(list, S.t("cat.nextUp"), discs.filter(function (d) { return next.indexOf(d) !== -1; }), data.playing);
    // then "Because you watched" and a row of each of the most common genres, in a library's tab
    if (activeTab() === EVERYTHING || activeTab().indexOf(LIBRARY) === 0) {
      becauseRows(discs).forEach(function (r) {
        addSection(list, S.t("cat.because", { title: r.from.title }), r.discs, data.playing);
      });
      genreRows(collapse(rest.filter(function (d) { return !seenHidden(d); }))).forEach(function (r) {
        addSection(list, r.genre, r.discs, data.playing);
      });
    }
    var hidden = 0;
    [[S.t("cat.blurays"), function (d) { return d.kind !== "cd" && d.format === "bluray"; }],
      [S.t("cat.dvds"), function (d) { return d.kind !== "cd" && d.format !== "bluray"; }], [S.t("cat.cds"), function (d) { return d.kind === "cd"; }]].forEach(function (s) {
      var all = rest.filter(s[1]);
      var visible = all.filter(function (d) { return !seenHidden(d); });
      hidden += all.length - visible.length;
      addSection(list, s[0], collapse(visible), data.playing, true);
    });
    if (discs.length && !list.querySelector(".coll, .card")) {
      list.appendChild(element("div", "empty", S.t(hidden ? "cat.allPlayed" : "cat.empty")));
    } else if (!discs.length && data.discs.length) {
      list.appendChild(element("div", "empty", S.t(activeTab() === FAVORITES ? "cat.noFavorites" : "cat.emptyLibrary")));
    }
  }

  // The Playlists tab: a card for each of the account's playlists (made on the web page). A press opens one.
  function renderPlaylists(list) {
    var mine = ++playlistsShown;
    S.api.playlists().then(function (all) {
      if (mine !== playlistsShown || activeTab() !== PLAYLISTS) return;
      if (!all.length) { list.appendChild(element("div", "empty", S.t("cat.noPlaylists"))); return; }
      var grid = element("div", "grid");
      all.forEach(function (p) {
        var card = element("button", "card cd playlist");
        card.type = "button";
        card.tabIndex = -1;
        card.setAttribute("data-focusable", "");
        card.setAttribute("data-playlist", String(p.id));
        var cover = element("span", "cover");
        if (p.covers && p.covers.length) {
          var img = document.createElement("img");
          img.alt = "";
          img.className = "fill";
          img.src = S.api.mediaUrl(p.covers[0]);
          cover.appendChild(img);
        }
        cover.appendChild(element("span", "tag", S.t(p.count === 1 ? "pls.item" : "pls.items", { n: p.count })));
        card.appendChild(cover);
        card.appendChild(element("span", "card-title", p.name));
        card.appendChild(element("span", "card-resume", ""));
        card.addEventListener("click", function () { lastId = "pl:" + p.id; onPlaylist(p.id); });
        card.addEventListener("focus", function () { lastId = "pl:" + p.id; });
        grid.appendChild(card);
      });
      list.appendChild(grid);
      var again = lastId && lastId.indexOf("pl:") === 0 && grid.querySelector(selector("data-playlist", lastId.slice(3)));
      // the focus moves to the cards, but stays on the tab just chosen (to choose another)
      if (!tabJustChosen) S.focus.setScope(S.$("catalog"), again || grid.firstChild);
      tabJustChosen = false;
    }, function () {
      if (mine === playlistsShown) list.appendChild(element("div", "empty", S.t("cat.playlistsFailed")));
    });
  }

  // The card that had the focus, in the row it was chosen in; null when it is gone.
  function lastCard(list) {
    if (!lastId) return null;
    var row = lastSection && list.querySelector(".grid" + selector("data-section", lastSection));
    var card = list.querySelector(".in-group" + selector("data-id", lastId)) || (row && row.querySelector(selector("data-id", lastId))) ||
      list.querySelector(selector("data-id", lastId)) ||
      list.querySelector(selector("data-group", lastId));
    // a disc that is now inside a season's card
    var disc = !card && data.discs.filter(function (d) { return d.id === lastId; })[0];
    var inSeason = disc && groupOf(disc);
    return inSeason ? list.querySelector(selector("data-group", inSeason.key)) : card;
  }

  // The name of a card, the same when the list is drawn again; "" for a disc of Watching now.
  function nameOfCard(card) { return card.getAttribute("data-id") || card.getAttribute("data-group") || ""; }

  // The cards after the last one chosen, then the ones before it, the nearest first: when it is gone (its disc was
  // watched to its end, and those are hidden), the focus goes to the first of them still there, not to the top.
  function neighbours(list) {
    var card = lastCard(list), all = Array.prototype.slice.call(list.querySelectorAll(".card, .coll")), at = all.indexOf(card);
    if (at < 0) return [];
    return all.slice(at + 1).concat(all.slice(0, at).reverse()).map(function (c) {
      return { name: nameOfCard(c), section: c.parentNode.getAttribute("data-section") };
    });
  }

  // The first of the neighbours still in its row (a disc can be in two), only in the row given if any.
  function firstOf(list, names, section) {
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      if (!n.name || (section && n.section !== section)) continue;
      var row = n.section ? list.querySelector(".grid" + selector("data-section", n.section)) : list;
      var card = row && (row.querySelector(selector("data-id", n.name)) || row.querySelector(selector("data-group", n.name)));
      if (card) return card;
    }
    return null;
  }

  // A disc watched for a while leaves the DVDs for Continue, at the top: the focus stays where the viewer was.
  function movedUp(card) {
    var row = card && card.parentNode.getAttribute("data-section");
    var disc = card && S.catalog.disc(lastId);
    return !!(disc && disc.resume && lastSection && row && row !== lastSection);
  }

  // Back goes from the cards, however far down, to the bar above them, on the tab shown; Down returns to the card.
  var leftAt = null;  // { card, top }: where the cards were left for the bar

  function onTheBar() { return S.$("catalog-head").contains(document.activeElement); }

  function toTheBar() {
    var box = S.$("catalog-scroll"), active = document.activeElement;
    var tab = S.$("catalog-tabs").querySelector(".tab.on") || S.$("catalog-head").querySelector("[data-focusable]");
    leftAt = { card: active, top: box.scrollTop };
    box.scrollTop = 0;
    S.focus.focus(tab);
    if (!onTheBar()) S.tv.exit();  // nothing there takes the focus: Back is never without an effect
  }

  // True when the focus went back to the card left for the bar.
  function backToTheCards() {
    var left = leftAt, list = S.$("catalog-list");
    leftAt = null;
    if (!left || !onTheBar()) return false;
    var card = S.$("catalog").contains(left.card) ? left.card : lastCard(list);  // the list may have been drawn again
    if (!card) return false;
    S.$("catalog-scroll").scrollTop = left.top;
    S.focus.focus(card);
    return true;
  }

  // The library, with the open season's discs after its card.
  function render() {
    renderTabs();
    seenLabel();
    var list = S.$("catalog-list"), box = S.$("catalog-scroll");
    var covers = coversOf(list), top = box.scrollTop, near = neighbours(list);
    var row = list.querySelector(".coll-row"), across = row ? row.scrollLeft : 0;
    list.innerHTML = "";
    stopBuilding();
    lettersHere = [];
    var playlistsTab = activeTab() === PLAYLISTS;
    if (!playlistsTab) tabJustChosen = false;
    S.$("catalog-seen").hidden = playlistsTab;
    if (playlistsTab) {
      S.$("catalog-letters").hidden = true;
      renderPlaylists(list);
      S.focus.setScope(S.$("catalog"), S.$("catalog-tabs").querySelector(".tab.on"));
      return;
    }
    renderLibrary(list);
    // back to a card, or to a place further down: all of it at once, as it was
    if (lastId || top > 0) { while (toBuild.length) toBuild.shift()(); }
    if (openKey && !list.querySelector(selector("data-group", openKey))) openKey = null;  // its card is gone
    var again = lastCard(list);
    if (!again) again = firstOf(list, near);
    else if (movedUp(again)) again = firstOf(list, near, lastSection) || again;
    if (!data.discs.length && !list.querySelector(".empty")) {
      list.appendChild(element("div", "empty", S.t("cat.empty")));
    }
    renderLetters();
    putCovers(list, covers);
    // where it was, before the focus moves it as needed
    row = list.querySelector(".coll-row");
    if (row) row.scrollLeft = across;
    box.scrollTop = top;
    loadCovers(list);
    fresh = [];
    if (toBuild.length) buildOn();
    S.focus.setScope(S.$("catalog"), again || list.querySelector(".coll, .card") || S.$("catalog-tabs").querySelector(".tab.on") ||
      S.$("catalog-seen"));
  }

  // The server and the account the library is of.
  function whose() { return S.api.server() + " " + JSON.stringify(S.api.current()); }
  function drawnFrom(answer) {
    return JSON.stringify([whose(), answer, watching], function (key, value) { return key === "media_token" ? undefined : value; });
  }

  // Back from a disc nothing has changed, most times: the list stays as it is, with the focus where it was.
  function load(answer) {
    data = answer;
    if (S.currentScreen() !== "catalog") return;  // something was opened meanwhile; coming back reads it again
    var from = drawnFrom(answer);
    if (from === drawn && !missed && activeTab() !== PLAYLISTS) {
      // the covers still to load do it with the new token
      Array.prototype.forEach.call(S.$("catalog-list").querySelectorAll("img[data-src]:not([src])"), function (img) {
        var token = /[?&]t=([^&]*)/.exec(S.api.mediaUrl("/"));
        if (token) img.setAttribute("data-src", img.getAttribute("data-src").replace(/([?&]t=)[^&]*/, "$1" + token[1]));
      });
      if (!S.$("catalog").contains(document.activeElement)) S.focus.setScope(S.$("catalog"), lastCard(S.$("catalog-list")));
      return;
    }
    drawn = from;
    missed = false;
    // the viewer may be on the bar already, over the cards of before
    var active = document.activeElement;
    var onBar = activeTab() !== PLAYLISTS && S.$("catalog-head").contains(active) && usable ? active : null;
    var tab = onBar && onBar.getAttribute("data-tab");
    render();
    if (onBar) S.focus.focus(tab ? S.$("catalog-tabs").querySelector(selector("data-tab", tab)) : onBar);
  }

  // A season's card opens its discs right after it (the focus on the first), or closes them (the focus back on it).
  // Another season open closes first.
  function toggleSeason(key) {
    if (openKey === key) { closeSeason(); return; }
    var discs = seasonDiscs(key);
    openKey = key;
    lastId = discs.length ? discs[0].id : key;
    render();
  }

  function closeSeason() {
    lastId = openKey;
    openKey = null;
    render();
  }

  function showError(err) {
    S.focus.setScope(S.$("catalog"), S.$("catalog-settings"));
    // The login ended on the server (logged out from the account page): log in again.
    if (err.status === 401 && S.api.loginEnded) { S.app.loginAgain(); return; }
    S.dialog.show({
      title: S.t(err.kind === "network" ? "cat.unreachable" : "cat.serverError"),
      text: err.kind === "network" ? S.t("cat.unreachableText", { server: S.api.server() }) : S.errorText(err),
      buttons: [
        { label: S.t("tryAgain"), action: function () { S.catalog.show(); } },
        { label: S.t("srv.switch"), action: onServers }
      ],
      onBack: function () { S.tv.exit(); }
    });
  }

  S.catalog = {
    init: function (handlers) {
      onOpen = handlers.open;
      onJoin = handlers.join;
      onPlaylist = handlers.playlist;
      onCollection = handlers.collection;
      onServers = handlers.servers;
      S.$("catalog-settings").addEventListener("click", onServers);
      S.$("catalog-seen").addEventListener("click", toggleSeen);
    },
    show: function () {
      var turn = ++asked;
      S.show("catalog");
      // the library as it was left can be used while the server answers
      var mine = drawn.indexOf(JSON.stringify([whose()]).slice(0, -1) + ",") === 0;
      if (!mine) {  // another server's or user's: its discs would not open
        drawn = "";
        stopBuilding();
        S.$("catalog-list").innerHTML = "";
        S.$("catalog-tabs").innerHTML = "";
        S.$("catalog-letters").hidden = true;
      }
      usable = mine;
      S.focus.setScope(S.$("catalog"), (mine && lastCard(S.$("catalog-list"))) || S.$("catalog-settings"));
      // left meanwhile (a disc opened, another server): the next time asks again
      function here() { return turn === asked && S.currentScreen() === "catalog"; }
      // who is watching now comes with the library; without it, the library still shows
      var sessions = S.api.sessions().then(null, function () { return []; });
      // the user as the server has them now: a language chosen there since starts the app again in it
      S.api.me().then(function () {
        if (S.wantedLanguage() !== S.language()) location.reload();
      }, function () { /* the library tells what is wrong */ });
      return Promise.all([S.api.discs(), sessions]).then(function (answers) {
        if (!here()) return;
        watching = answers[1];
        load(answers[0]);
      }, function (err) { if (here()) showError(err); }).then(S.splashDone, S.splashDone);
    },
    seasonOf: seasonOf,
    groupOf: groupOf,
    inOrder: inOrder,
    letterOf: letterOf,
    // A disc of the library by its id (null when the account does not see it).
    disc: function (id) { return (data ? data.discs : []).filter(function (d) { return d.id === id; })[0] || null; },
    // Every disc of the library, as last read.
    discs: function () { return data ? data.discs : []; },
    tab: activeTab,
    isSeasonOpen: function () { return !!openKey; },
    showsSeen: function () { return showSeen; },
    handleKey: function (name) {
      if (name === "back") {
        if (onTheBar()) S.tv.exit();
        else if (openKey) closeSeason();
        else toTheBar();
      } else if (name === "enter") S.focus.activate();
      else if (name === "left" || name === "right" || name === "up" || name === "down") {
        if (name === "down" && backToTheCards()) return;
        buildAhead();
        S.focus.move(name);
      }
    }
  };
})(window.Streamiso);
