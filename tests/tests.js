// Runs the real app in an iframe against tools/mock_server.py, pressing keys and checking where the focus went
// and which commands the server received. Open http://localhost:8090/tests/ in a browser. No dependencies.
// The stream page is on another origin, as on the real server, so its focus stealing is the real thing.
(function () {
  "use strict";

  var frame = document.getElementById("app");
  var out = document.getElementById("out");
  var passed = 0, failed = [], lines = [];

  function print(kind, text) {
    var div = document.createElement("div");
    div.className = kind;
    div.textContent = text;
    out.appendChild(div);
    // The title carries the failures and the total, so a headless browser can be read over its debug port.
    if (kind !== "ok" || /^DONE/.test(text)) lines.push(text);
    document.title = lines.join(" || ");
  }

  function check(name, ok, detail) {
    if (ok) { passed++; print("ok", "ok   " + name); }
    else { failed.push(name); print("bad", "FAIL " + name + (detail !== undefined ? ": " + JSON.stringify(detail) : "")); }
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function until(test, what, ms) {
    var end = Date.now() + (ms || 8000);
    return new Promise(function (resolve, reject) {
      (function again() {
        var v;
        try { v = test(); } catch (e) { v = false; }
        if (v) resolve(v);
        else if (Date.now() > end) reject(new Error("timed out waiting for " + what));
        else setTimeout(again, 40);
      })();
    });
  }
  // Like until, but answers true or false instead of failing: for checks of the focus, which the stream page takes
  // now and then and the app takes back within half a second, so a single look could land in between.
  function eventually(test, ms) {
    return until(test, "", ms || 1500).then(function () { return true; }, function () { return false; });
  }

  // As a logged-in app: the mock knows the token "tok-test".
  function post(path, body) {
    return fetch(path, { method: "POST", body: JSON.stringify(body || {}), headers: { Authorization: "Bearer tok-test" } })
      .then(function (r) { return r.json(); });
  }
  function mockLog() { return fetch("/_mock/log").then(function (r) { return r.json(); }); }
  function actions() { return mockLog().then(function (d) { return d.log; }); }
  function clearLog() { return post("/_mock/clear-log"); }

  function win() { return frame.contentWindow; }
  function doc() { return frame.contentDocument; }
  function S() { return win().Streamiso; }
  function active() { return doc().activeElement; }
  function $(id) { return doc().getElementById(id); }
  function shown(id) { var el = $(id); return !!el && !el.hidden && el.getBoundingClientRect().height > 0; }

  // LG remote codes. The keys an LG remote does not have are pressed as the PC keyboard letters that stand in for them.
  var CODES = { left: 37, up: 38, right: 39, down: 40, enter: 13, back: 461, play: 415, pause: 19,
    stop: 413, forward: 417, rewind: 412, info: 457, red: 403, green: 404, yellow: 405, blue: 406 };
  var LETTERS = { playpause: " ", next: "n", prev: "p" };
  function press(name) {
    var target = doc().activeElement && doc().activeElement.tagName !== "IFRAME" ? doc().activeElement : doc().body;
    var code = CODES[name] || 0;
    target.dispatchEvent(new (win().KeyboardEvent)("keydown", { key: LETTERS[name] || "", keyCode: code, which: code, bubbles: true, cancelable: true }));
    return sleep(60);
  }
  function pressAll(names) {
    return names.reduce(function (p, n) { return p.then(function () { return press(n); }); }, Promise.resolve());
  }

  // The app starts on the mock as its server, logged in, unless server is "" (no server yet).
  // showSeen: false starts the app as it does at first, with the discs already played hidden. Most tests need
  // them, so they are shown otherwise.
  // extra: more of the app's storage to set, such as the language; extra.server changes the server's entry
  // (its token...).
  function loadApp(server, showSeen, extra) {
    ["streamiso.lang", "streamiso.servers", "streamiso.current", "streamiso.tab", "streamiso.lyrics"].forEach(function (k) { localStorage.removeItem(k); });
    extra = extra || {};
    if (server !== "") {
      var entry = { id: "mock-server", name: "Mock server", address: server === undefined ? location.origin : server,
        token: "tok-test", user: { name: "Ana", admin: true } };
      for (var f in extra.server || {}) entry[f] = extra.server[f];
      localStorage.setItem("streamiso.servers", JSON.stringify([entry]));
      localStorage.setItem("streamiso.current", "mock-server");
    }
    for (var k in extra) if (k !== "server") localStorage.setItem(k, extra[k]);
    localStorage.removeItem("streamiso.showSeen");
    localStorage.removeItem("streamiso.video");
    localStorage.setItem("streamiso.hideSeen", showSeen === false ? "1" : "0");
    return new Promise(function (resolve) {
      frame.onload = resolve;
      frame.src = "/app/index.html?" + Date.now();
    });
  }
  function toCatalog(showSeen) {
    return post("/_mock/reset").then(function () { return loadApp(undefined, showSeen); }).then(function () {
      return until(function () { return doc().querySelector(".card:focus"); }, "first card focused");
    });
  }
  function discCard(id) { return doc().querySelector('[data-id="' + id + '"]'); }
  function cardId() { return active().getAttribute("data-id"); }

  var DVD_RESUME = "d00000000001", DVD_PLAIN = "d00000000002", CD_RESUME = "c00000000001", CD_PLAIN = "c00000000002";
  function pageId() { var d = S().discPage.current(); return d && d.id; }
  function onPlay() { return S().currentScreen() === "disc" && !!active() && active().getAttribute("data-key") === "play"; }
  // OK on a disc's card opens its page, with the focus on Play (or Continue).
  function toPage(id) {
    S().focus.focus(discCard(id));
    return press("enter").then(function () { return until(onPlay, "the disc's page"); });
  }
  // Leaving a disc returns to its page.
  function backOnPage(what) { return until(onPlay, what || "the disc's page"); }
  function key(k) { return doc().querySelector('#disc [data-key="' + k + '"]'); }
  // A disc from its page's Play button; from the library, its page opens first.
  function openDisc(id) {
    var there = S().currentScreen() === "disc" && pageId() === id ? Promise.resolve() : toPage(id);
    return there.then(function () { return press("enter"); }).then(function () {
      return until(function () { return shown("sink") !== null && S().player.isOpen() && !shown("loading"); }, "the disc to start");
    }).then(closeBar);
  }
  // A DVD starts with the bar closed; this only matters if something opened it.
  function closeBar() {
    return shown("bar") && !shown("cd") ? press("back") : null;
  }
  function hasAction(log, action, value) {
    return log.some(function (e) { return e.action === action && (value === undefined || JSON.stringify(e.value) === JSON.stringify(value)); });
  }

  var tests = [
    function pickGeometry() {
      var pick = function (from, rects, dir) { return window.__pick(from, rects, dir); };
      var r = function (l, t, w, h) { return { left: l, top: t, right: l + w, bottom: t + h }; };
      var grid = [r(0, 0, 100, 100), r(120, 0, 100, 100), r(240, 0, 100, 100), r(0, 120, 100, 100), r(120, 120, 100, 100), r(240, 120, 100, 100)];
      check("down goes to the card right below", pick(grid[1], grid, "down") === 4);
      check("right goes to the next in the row", pick(grid[3], grid, "right") === 4);
      check("right at the end of a row stops", pick(grid[2], [grid[0], grid[1], grid[3], grid[4], grid[5]], "right") === -1);
      check("up from the top row stops", pick(grid[0], [grid[1], grid[2]], "up") === -1);
      check("down prefers a card in line over a nearer one to the side",
        pick(r(0, 0, 100, 100), [r(300, 110, 100, 100), r(0, 160, 100, 100)], "down") === 1);
      check("down reaches a shorter last row", pick(grid[5], [r(0, 240, 100, 100)], "down") === 0);
      check("down from a wide field reaches the first button under it",
        pick(r(0, 0, 1000, 60), [r(0, 100, 300, 60), r(320, 100, 130, 60)], "down") === 0);
      var wide = [r(0, 0, 560, 315), r(586, 0, 560, 315)];
      var cards = [r(0, 400, 232, 348), r(254, 400, 232, 348), r(508, 400, 232, 348), r(762, 400, 232, 348)];
      check("down from the first wide card reaches the first card", pick(wide[0], cards, "down") === 0, pick(wide[0], cards, "down"));
      check("down goes to a shorter row, not to the longer one after it",
        pick(cards[3], [r(0, 800, 232, 348), r(0, 1200, 232, 348), r(762, 1200, 232, 348)], "down") === 0);
      check("up from the first card returns to it", pick(cards[0], wide, "up") === 0);
      check("down from the second wide card, and up again, returns to it", pick(cards[pick(wide[1], cards, "down")], wide, "up") === 1);
    },

    function catalog() {
      return toCatalog().then(function () {
        check("sections for discs in progress, Blu-rays, DVDs and CDs", doc().querySelectorAll(".section-title").length === 4);
        check("first card has the focus", cardId() === DVD_RESUME, cardId());
        var first = discCard(DVD_RESUME);
        check("type tag", first.querySelector(".tag").textContent === "DVD");
        check("continue time on the card", /Continue at 42:15/.test(first.textContent), first.textContent);
        check("watched badge", discCard(DVD_PLAIN).querySelector(".seen").textContent === "Watched");
        check("listened badge on a CD", discCard(CD_PLAIN).querySelector(".seen").textContent === "Listened");
        return press("right");
      }).then(function () {
        check("right moves one card", cardId() === "d00000000013", cardId());  // the next disc in progress
        return press("left");
      }).then(function () {
        check("left moves back", cardId() === DVD_RESUME);
        return press("left");
      }).then(function () {
        check("left at the edge keeps the focus", cardId() === DVD_RESUME);
        return press("down");
      }).then(function () {
        var from = discCard(DVD_RESUME).getBoundingClientRect(), to = active().getBoundingClientRect();
        check("down stays in the column", Math.abs(from.left - to.left) < 4 && to.top > from.top);
        return pressAll(["down", "down", "down"]);
      }).then(function () {
        check("down reaches the CD section", active().classList.contains("cd"), cardId());
        var box = $("catalog-scroll").getBoundingClientRect(), r = active().getBoundingClientRect();
        check("the focused card is on screen after scrolling", r.top >= box.top && r.bottom <= box.bottom, [r.top, r.bottom, box.top, box.bottom]);
        return pressAll(["up", "up", "up", "up", "up", "up", "up"]);
      }).then(function () {
        check("up from the top row reaches the tabs", active().hasAttribute("data-tab"), active().id);
        S().focus.focus($("catalog-seen"));
        return press("right");
      }).then(function () {
        check("right in the header reaches Settings", active().id === "catalog-settings", active().id);
        return press("down");
      }).then(function () {
        check("down from Settings returns to the grid", !!cardId());
        active().blur();
        doc().body.focus();
        return sleep(650);
      }).then(function () {
        check("focus comes back on its own after being lost", !!cardId(), active().tagName);
        S().tv.exited = false;
        return press("back");
      }).then(function () {
        check("Back in the catalog goes to the bar", active().classList.contains("tab") && active().classList.contains("on") && !S().tv.exited);
        return press("back");
      }).then(function () {
        check("Back on the bar exits the app", S().tv.exited === true);
      });
    },

    // Up and Down from any card go to the row beside it: also when it is scrolled out of sight, or has fewer cards
    // than this one. The bar above comes only after the first row.
    // Back in the library its covers stay on the screen, with the scroll and the focus where they were, whether nothing
    // changed or the list is drawn again, also when the server renewed the token in the covers' addresses.
    function coversStay() {
      var covers, top, card, page;
      var loaded = function () {
        return Array.prototype.filter.call(doc().querySelectorAll("#catalog-list img"), function (i) { return i.complete && i.naturalWidth; });
      };
      var away = function () {
        S().focus.focus(discCard(CD_PLAIN));
        covers = loaded();
        top = $("catalog-scroll").scrollTop;
        card = discCard(CD_PLAIN);
        return press("enter").then(function () { return until(onPlay, "the disc's page"); });
      };
      // the first look is right after the key, before the server answers
      var back = function () {
        press("back");
        page = cardId();
        return sleep(500);
      };
      var kept = function () {
        var now = loaded();
        return covers.length > 5 && covers.every(function (i) { return now.indexOf(i) >= 0; });
      };
      return post("/_mock/reset").then(function () { return post("/_mock/set", { renew_media: 1 }); })
        .then(function () { return loadApp(); }).then(function () {
          return until(function () { return doc().querySelector(".card:focus") && loaded().length > 5; }, "the covers");
        }).then(away).then(back).then(function () {
          check("back in the library, the focus is on the disc at once", page === CD_PLAIN && cardId() === CD_PLAIN, [page, cardId()]);
          check("nothing changed: the same cards", discCard(CD_PLAIN) === card && kept());
          return away();
        }).then(function () {
          return post("/api/disc/" + DVD_PLAIN + "/watched", { watched: false });
        }).then(back).then(function () {
          check("a disc changed: the list is drawn again", discCard(CD_PLAIN) !== card && !discCard(DVD_PLAIN).querySelector(".seen"));
          check("with the covers already loaded", kept(), [covers.length, loaded().length]);
          check("in the same place", $("catalog-scroll").scrollTop === top && top > 0 && cardId() === CD_PLAIN, [top, $("catalog-scroll").scrollTop, cardId()]);
          return post("/_mock/set", { renew_media: 0 });
        });
    },

    function rowByRow() {
      var wrong = [], tried = 0, tops = [];
      var top = function (el) { return Math.round(el.getBoundingClientRect().top + $("catalog-scroll").scrollTop); };
      var rowOf = function (el) { return el.closest("#catalog-list") ? tops.indexOf(top(el)) : -1; };
      return toCatalog().then(function () {
        var cards = Array.prototype.slice.call(doc().querySelectorAll("#catalog-list .card, #catalog-list .coll"));
        cards.forEach(function (c) { if (tops.indexOf(top(c)) < 0) tops.push(top(c)); });
        tops.sort(function (a, b) { return a - b; });
        var from = function (card, key, start, want) {
          S().focus.focus(start);  // the page scrolled to one end, so the row beside the card's may be out of sight
          S().focus.focus(card);
          tried++;
          return press(key).then(function () {
            if (rowOf(active()) !== want) wrong.push([key, rowOf(card), card.getAttribute("data-id") || "group", rowOf(active())]);
          });
        };
        return cards.reduce(function (p, card) {
          return p.then(function () { return from(card, "up", cards[cards.length - 1], rowOf(card) - 1); })
            .then(function () { return rowOf(card) < tops.length - 1 ? from(card, "down", cards[0], rowOf(card) + 1) : null; });
        }, Promise.resolve());
      }).then(function () {
        check("up and down from each card reach the row beside it", tops.length > 3 && tried > 20 && !wrong.length, [tops.length, tried, wrong]);
      });
    },

    function seenAndProgress() {
      var SEASON_D1 = "d00000000014", SEASON_D2 = "d00000000013", OTHER_SEASON = "d00000000015";
      var titles = function () {
        return Array.prototype.map.call(doc().querySelectorAll(".section-title"), function (t) { return t.textContent; });
      };
      var inSection = function (n) {
        return Array.prototype.map.call(doc().querySelectorAll("#catalog-list .grid")[n].querySelectorAll(".card"), function (c) {
          return c.getAttribute("data-id") || "group";
        });
      };
      return toCatalog(false).then(function () {
        check("discs in progress come first", JSON.stringify(titles()) === '["Continue","Blu-rays","DVDs","Music CDs"]', titles());
        check("the progress section lists them", JSON.stringify(inSection(0)) === JSON.stringify([DVD_RESUME, SEASON_D2, CD_RESUME]), inSection(0));
        check("the first one has the focus", cardId() === DVD_RESUME, cardId());
        check("a disc in progress leaves its section", inSection(2).indexOf(DVD_RESUME) === -1 && inSection(3).indexOf(CD_RESUME) === -1);
        check("watched DVDs are hidden", !discCard(DVD_PLAIN) && !discCard("d00000000012") && !discCard(OTHER_SEASON));
        check("listened CDs are hidden", !discCard(CD_PLAIN));
        check("a season in progress keeps its card", inSection(2).indexOf("group") >= 0 && !discCard(SEASON_D1), inSection(2));
        var eye = $("catalog-seen");
        check("the Hide switch is on", /Hide played/.test(eye.textContent) && eye.getAttribute("aria-pressed") === "true",
          eye.textContent.trim());
        S().focus.focus(eye);
        return press("enter");
      }).then(function () {
        check("the eye button shows them", !!discCard(DVD_PLAIN) && !!discCard(CD_PLAIN) && !!discCard(OTHER_SEASON));
        check("the eye button keeps the focus", active().id === "catalog-seen", active().id);
        check("the switch is now off and says Show", $("catalog-seen").getAttribute("aria-pressed") === "false" && /Show played/.test($("catalog-seen").textContent), $("catalog-seen").textContent.trim());
        check("the choice is kept", localStorage.getItem("streamiso.hideSeen") === "0" && S().catalog.showsSeen());
        return press("enter");
      }).then(function () {
        check("and hides them again", !discCard(DVD_PLAIN) && localStorage.getItem("streamiso.hideSeen") === "1");
      });
    },

    // A season's watched discs are hidden with the others: its card holds only the rest, and opens on them.
    function seasonHidesWatched() {
      var SEASON_D1 = "d00000000014", SEASON_D2 = "d00000000013", SEASON_D3 = "d00000000017";
      var opened = function () {
        var after = [], next = doc().querySelector("[data-group]").nextElementSibling;
        while (next && /\bin-group\b/.test(next.className)) { after.push(next.getAttribute("data-id")); next = next.nextElementSibling; }
        return after;
      };
      return post("/_mock/reset").then(function () {
        return post("/_mock/add-season-disc");
      }).then(function () {
        return post("/api/disc/" + SEASON_D1 + "/watched", { watched: true });
      }).then(function () { return loadApp(undefined, false); }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(function () {
        var g = doc().querySelector("[data-group]");
        check("the season card leaves out its watched disc", !!g && g.querySelector(".tag").textContent === "2 discs", g && g.querySelector(".tag").textContent);
        S().focus.focus(g);
        return press("enter");
      }).then(function () {
        check("the open season lists only the discs not watched", JSON.stringify(opened()) === JSON.stringify([SEASON_D2, SEASON_D3]), opened());
        return post("/api/disc/" + SEASON_D3 + "/watched", { watched: true });
      }).then(function () { return loadApp(undefined, false); }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library again");
      }).then(function () {
        var grids = doc().querySelectorAll("#catalog-list .grid");
        var below = Array.prototype.slice.call(grids, 1).some(function (gr) { return !!gr.querySelector('[data-id="' + SEASON_D2 + '"]'); });
        check("one disc left in progress: no season card, the disc only in Continue", !doc().querySelector("[data-group]") && !below);
        return loadApp();
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library with all");
      }).then(function () {
        var g = doc().querySelector("[data-group]");
        check("shown again with the eye button", !!g && g.querySelector(".tag").textContent === "3 discs", g && g.querySelector(".tag").textContent);
      });
    },

    function seasons() {
      var SEASON_D1 = "d00000000014", SEASON_D2 = "d00000000013", OTHER_SEASON = "d00000000015";
      var seasonOf = function (d) { return S().catalog.seasonOf(d); };
      var parsed = function (title) { var s = seasonOf({ kind: "dvd", title: title }); return s && [s.name, s.season, s.disc]; };
      return toCatalog().then(function () {
        check("a season in the title", JSON.stringify(parsed("Lost - Season 2 Disc 3")) === '["Lost",2,3]', parsed("Lost - Season 2 Disc 3"));
        check("S01 D02 in the title", JSON.stringify(parsed("Friends S01 D02")) === '["Friends",1,2]', parsed("Friends S01 D02"));
        check("a title without a season", parsed("Moonlit Marmalade") === null);
        check("a film on several discs", JSON.stringify(parsed("Titanic Disc 2")) === '["Titanic",null,2]', parsed("Titanic Disc 2"));
        check("a film's disc in Portuguese", JSON.stringify(parsed("Gandhi (Disco 1 de 2)")) === '["Gandhi",null,1]', parsed("Gandhi (Disco 1 de 2)"));
        check("a number in a film's name is not a disc", parsed("District 9") === null && parsed("Avatar 3D") === null);
        check("an edited disc with a plain title is a film's disc", seasonOf({ kind: "dvd", title: "Titanic", disc: 1 }).key === "film:titanic");
        check("an edited season with a plain title", seasonOf({ kind: "dvd", title: "Show", season: 3 }).key === "show|3");
        check("a TMDB series id groups apart from the name",
          seasonOf({ kind: "dvd", title: "Show", season: 1, tmdb_series: 42 }).key === "tmdb:42|1");
        var groups = doc().querySelectorAll("[data-group]");
        // the disc in progress is also listed above, in the progress section
        var inGrid = discCard(SEASON_D2) && discCard(SEASON_D2).parentNode !== doc().querySelectorAll("#catalog-list .grid")[0];
        check("the discs of a season form one card", groups.length === 1 && !discCard(SEASON_D1) && !inGrid, groups.length);
        check("a season with one disc stays a plain card", !!discCard(OTHER_SEASON));
        var g = groups[0];
        check("the season card counts its discs", g.querySelector(".tag").textContent === "2 discs", g.querySelector(".tag").textContent);
        check("the season card is named after the series", g.querySelector(".card-title").textContent === "Tales from the Fifth Floor");
        check("the season card says which disc to continue", g.querySelector(".card-resume").textContent === "Continue disc 2",
          g.querySelector(".card-resume").textContent);
        S().focus.focus(g);
        check("the season card is named for it", /Fifth Floor . Season 1/.test(g.getAttribute("aria-label")), g.getAttribute("aria-label"));
        return press("enter");
      }).then(function () {
        check("OK opens the season", S().catalog.isSeasonOpen());
        var group = doc().querySelector("[data-group]");
        check("its card shows it is open", /\bopen\b/.test(group.className) && group.getAttribute("aria-expanded") === "true", group.className);
        var after = [], next = group.nextElementSibling;
        while (next && /\bin-group\b/.test(next.className)) { after.push(next.getAttribute("data-id")); next = next.nextElementSibling; }
        check("its discs follow its card, in disc order", JSON.stringify(after) === JSON.stringify([SEASON_D1, SEASON_D2]), after);
        check("the rest of the library stays", !!discCard(OTHER_SEASON));
        check("the first disc has the focus", cardId() === SEASON_D1, cardId());
        return press("right");
      }).then(function () {
        check("right moves to the next disc", cardId() === SEASON_D2, cardId());
        return press("back");
      }).then(function () {
        check("Back closes the season", !S().catalog.isSeasonOpen() && !S().tv.exited);
        check("the focus returns to the season card", active().hasAttribute("data-group"), active().className);
        return press("enter");
      }).then(function () {
        return openDisc(SEASON_D1);
      }).then(function () {
        return press("stop");
      }).then(function () {
        return backOnPage();
      }).then(function () {
        check("leaving a disc returns to its page", pageId() === SEASON_D1, pageId());
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && doc().querySelector(".card:focus"); }, "the catalog");
      }).then(function () {
        check("and Back from its page to its season", S().catalog.isSeasonOpen() && cardId() === SEASON_D1, cardId());
        return press("back");
      });
    },

    function resumeButtons() {
      return toCatalog().then(function () {
        return toPage(DVD_RESUME);
      }).then(function () {
        check("a saved position makes Play Continue", active().textContent === "Continue", active().textContent);
        check("the page says where it stopped", /stopped at 42:15/.test($("dp-resume").textContent), $("dp-resume").textContent);
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && doc().querySelector(".card:focus"); }, "the catalog");
      }).then(function () {
        check("Back returns to the card", cardId() === DVD_RESUME, cardId());
        return actions();
      }).then(function (log) {
        check("opening the page plays nothing", !hasAction(log, "play"));
        return toPage(DVD_RESUME);
      }).then(function () {
        return press("right");
      }).then(function () {
        check("right reaches Start over", active().textContent === "Start over");
        return press("enter");
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "start over");
      }).then(actions).then(function (log) {
        check("start over sends resume false", hasAction(log, "play", { id: DVD_RESUME, resume: false }), log);
        check("start over does not send resume_apply", !hasAction(log, "resume_apply"), log);
      });
    },

    function removeFromContinue() {
      var inProgress = function (id) {
        var grid = doc().querySelectorAll("#catalog-list .grid")[0];
        return !!grid.querySelector('[data-id="' + id + '"]');
      };
      return toCatalog().then(function () {
        check("the disc starts in the progress section", inProgress(DVD_RESUME));
        return toPage(DVD_RESUME);
      }).then(function () {
        return pressAll(["right", "right"]);
      }).then(function () {
        check("the page offers to remove it", active().textContent === "Remove from Continue", active().textContent);
        return press("enter");
      }).then(function () {
        return until(function () { return onPlay() && active().textContent === "Play"; }, "the page without its position");
      }).then(function () {
        check("the buttons of a position are gone", !key("over") && !key("forget") && $("dp-resume").textContent === "");
        return press("back");
      }).then(function () {
        return until(function () { return discCard(DVD_RESUME) && !inProgress(DVD_RESUME) && cardId() === DVD_RESUME; }, "the disc to leave Continue");
      }).then(actions).then(function (log) {
        check("removing tells the server", hasAction(log, "resume_clear", DVD_RESUME), log);
        check("removing plays nothing", !hasAction(log, "play"), log);
        check("the disc is back in the DVDs", !inProgress(DVD_RESUME) && !/Continue at/.test(discCard(DVD_RESUME).textContent));
        check("the focus stays on it", cardId() === DVD_RESUME, cardId());
      });
    },

    // A DVD with its menus in one language still says which, and it can be chosen.
    function menuLanguage() {
      return toCatalog().then(function () { return toPage(DVD_PLAIN); }).then(function () {
        return until(function () { return key("lang:menu"); }, "the menus' language");
      }).then(function () {
        S().focus.focus(key("lang:menu"));
        return press("enter");
      }).then(function () {
        var names = Array.prototype.map.call($("dialog-buttons").children, function (b) { return b.textContent; });
        check("the menus' only language is listed", names.length === 2 && names[1] === "English", names);
        return pressAll(["down", "enter"]);
      }).then(function () {
        return sleep(200);
      }).then(actions).then(function (log) {
        check("and kept when chosen", hasAction(log, "langs", { menu: "en", audio: "", subtitles: "", id: DVD_PLAIN }), log);
      });
    },

    // The favorites, then a tab for each library, as on the web page; the tab chosen is kept.
    function tabs() {
      var labels = function () {
        return Array.prototype.map.call(doc().querySelectorAll("#catalog-tabs .tab"), function (b) { return b.textContent; });
      };
      var tab = function (k) { return doc().querySelector('#catalog-tabs [data-tab="' + k + '"]'); };
      var inBar = function (el) {
        var r = el.getBoundingClientRect(), b = $("catalog-tabs").getBoundingClientRect();
        return r.left - 5 >= b.left && r.right + 5 <= b.right;  // with its focus ring
      };
      var cards = function () { return Array.prototype.map.call(doc().querySelectorAll("#catalog-list .card[data-id]"), function (c) { return c.getAttribute("data-id"); }); };
      return toCatalog().then(function () {
        check("a tab for everything, the favorites and each library", JSON.stringify(labels()) === '["All","Favorites","Playlists","Everything","Films","Series","Music"]', labels());
        check("the first library is shown at first", tab("library:Everything").classList.contains("on") && S().catalog.tab() === "library:Everything");
        S().focus.focus(tab("library:Music"));
        return press("enter");
      }).then(function () {
        check("a library's tab shows only its discs", cards().length > 0 && cards().every(function (id) { return id.charAt(0) === "c"; }), cards());
        check("its sections are its own", doc().querySelectorAll(".section-title").length === 2 &&
          doc().querySelector(".section-title").textContent === "Continue listening", doc().querySelectorAll(".section-title").length);
        check("the focus stays on the tab", active() === tab("library:Music") && tab("library:Music").classList.contains("on"));
        check("the tab is kept", localStorage.getItem("streamiso.tab") === "library:Music");
        return press("down");
      }).then(function () {
        check("down from the tabs reaches the discs", !!cardId() && cardId().charAt(0) === "c", cardId());
        S().focus.focus(tab("all"));
        return press("enter");
      }).then(function () {
        check("the All tab shows the discs of every library", cards().indexOf(DVD_RESUME) >= 0 &&
          cards().some(function (id) { return id.charAt(0) === "c"; }), cards());
        S().focus.focus(tab("favorites"));
        return press("enter");
      }).then(function () {
        check("the favorites tab shows the favorites", JSON.stringify(cards()) === JSON.stringify([DVD_RESUME]), cards());
        return post("/_mock/reset");
      }).then(function () {
        return loadApp(undefined, undefined, { "streamiso.tab": "library:Series" });
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(function () {
        check("the app opens on the tab chosen last", S().catalog.tab() === "library:Series" && !discCard(DVD_PLAIN) && !!doc().querySelector("[data-group]"));
        return loadApp(undefined, undefined, { "streamiso.tab": "library:Gone" });
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(function () {
        check("a library gone gives way to the first", S().catalog.tab() === "library:Everything");
        // more libraries than fit: the bar follows the focus, and keeps the tab shown in sight
        return post("/_mock/set", { more_libraries: 8 });
      }).then(function () {
        return loadApp(undefined, undefined, { "streamiso.tab": "library:Everything" });
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(function () {
        check("eight more libraries do not fit", !inBar(tab("library:Library number 8")));
        S().focus.focus(tab("library:Music"));
        return pressAll(["right", "right", "right", "right", "right", "right", "right", "right"]);
      }).then(function () {
        check("Right reaches the last library, in sight", active() === tab("library:Library number 8") && inBar(active()), active().textContent);
        return press("enter");
      }).then(function () {
        check("chosen, it stays in sight", tab("library:Library number 8").classList.contains("on") && inBar(tab("library:Library number 8")));
        S().focus.focus(tab("library:Library number 8"));
        return pressAll(["left", "left", "left", "left", "left", "left", "left", "left", "left", "left", "left", "left", "left", "left"]);
      }).then(function () {
        check("Left goes back to the first tab, in sight", active() === tab("all") && inBar(active()), active().textContent);
        return loadApp(undefined, undefined, { "streamiso.tab": "library:Library number 8" });
      }).then(function () {
        return until(function () { return tab("library:Library number 8"); }, "the library");
      }).then(function () {
        check("the app opens with the tab kept in sight", inBar(tab("library:Library number 8")));
      });
    },

    // The next disc's page never shows the last one's name or cover while its own are on their way.
    function pageNames() {
      var logo = function () { return $("dp-logo"); };
      var showsLogo = function (id) { return !logo().hidden && logo().naturalWidth > 0 && logo().src.indexOf(id) > 0; };
      return post("/_mock/reset").then(function () { return post("/_mock/set", { logos: 1 }); })
        .then(function () { return loadApp(); }).then(function () {
          return until(function () { return doc().querySelector(".card:focus"); }, "the catalog");
        }).then(function () { return toPage(DVD_RESUME); }).then(function () {
          return until(function () { return showsLogo(DVD_RESUME); }, "the first disc's logo");
        }).then(function () {
          check("a disc with a logo shows it, not its title", $("dp-title").hidden);
          return post("/_mock/set", { slow_covers: 0.7 });
        }).then(function () { return press("back"); }).then(function () {
          S().discPage.open(S().catalog.disc(DVD_PLAIN));
          var cover = $("dp-cover-img");
          check("another disc: the last one's logo is gone at once", logo().hidden && !logo().naturalWidth, [logo().hidden, logo().naturalWidth]);
          check("and its cover", cover.src.indexOf(DVD_RESUME) < 0 && (!cover.naturalWidth || cover.complete), cover.src);
          check("its title does not show for a moment either", $("dp-title").hidden);
          return until(function () { return showsLogo(DVD_PLAIN); }, "the second disc's logo");
        }).then(function () {
          check("then its own logo", $("dp-title").hidden);
          return post("/_mock/set", { slow_covers: 0, logos: 0 });
        }).then(function () { return press("back"); });
    },

    // A film's page: what the library knows at once, then its chapters, extras, people and details; OK on a
    // chapter plays from there, and leaving the disc comes back to the page.
    function discPage() {
      var tiles = function (sel) { return doc().querySelectorAll("#dp-sections " + sel); };
      var heading = function () { return Array.prototype.map.call(tiles("h2"), function (h) { return h.textContent; }); };
      return toCatalog().then(function () {
        return toPage(DVD_RESUME);
      }).then(function () {
        check("the page names the disc", $("dp-title").textContent === "The Lighthouse Keeper's Almanac");
        var facts = $("dp-facts").textContent;
        check("its facts", /1998/.test(facts) && /1 h 45 min/.test(facts) && doc().querySelector("#dp-facts .dp-age").textContent === "12" && /7\.4/.test(facts) && /DVD/.test(facts), facts);
        check("the ratings OMDb gives", doc().querySelector("#dp-facts .dp-imdb").textContent === "IMDb 7.9" && /91%/.test(facts) &&
          !/Metacritic/.test(facts), facts);
        check("its tagline and synopsis", /Every storm/.test($("dp-tagline").textContent) && /keeper counts/.test($("dp-synopsis").textContent));
        check("its backdrop", /\/api\/cover\/d00000000001/.test($("dp-art").style.backgroundImage) && $("dp-art").className === "");
        check("a favorite says so", key("favorite").getAttribute("aria-pressed") === "true");
        return until(function () { return tiles(".tile").length > 0; }, "the page's sections");
      }).then(function () {
        check("chapters, extras, people and details", JSON.stringify(heading()) ===
          '["Chapters","Extras","Languages","Technical details","Cast and crew"]', heading());
        check("a chapter at the very end is left out", doc().querySelectorAll('#dp-sections [data-key^="ch:"]').length === 5);
        check("the stills made show", doc().querySelectorAll('#dp-sections [data-key^="ch:"] img').length === 2);
        check("a short title is no extra", !key("t:3") && !!key("t:2") && !!key("t:4"));
        S().focus.focus(key("lang:audio"));
        return press("enter");
      }).then(function () {
        var names = Array.prototype.map.call($("dialog-buttons").children, function (b) { return b.textContent; });
        check("OK lists the disc's audio languages, the one in use marked", shown("dialog") &&
          JSON.stringify(names) === '["\u2713 Default (Portuguese)","English","Spanish"]', names);
        return pressAll(["down", "down", "enter"]);
      }).then(function () {
        return sleep(200);
      }).then(actions).then(function (log) {
        check("the choice is kept at once", hasAction(log, "langs", { menu: "", audio: "es", subtitles: "", id: DVD_RESUME }), log);
        check("the page says it, the focus back on it", /Spanish/.test(key("lang:audio").textContent) && active() === key("lang:audio"),
          key("lang:audio").textContent);
        S().focus.focus(key("play"));
        check("the sound tracks are listed", /commentary/.test($("dp-sections").textContent));
        var lang = key("lang:audio");
        check("the languages to choose, as on the web page", !!key("lang:menu") && !!lang && !!key("lang:subtitles"), lang && lang.textContent);
        check("languages by their names, not codes", /English · AC-3 5\.1/.test($("dp-sections").textContent) && /Portuguese/.test($("dp-sections").textContent),
          doc().querySelector(".dp-tech") && doc().querySelector(".dp-tech").textContent);
        check("the director is named so", /Director/.test(key("p:0").textContent) && /The keeper/.test(key("p:1").textContent));
        check("the focus stays on Continue", onPlay());
        return press("down");
      }).then(function () {
        check("down reaches the first chapter", active() === key("ch:1"), active().getAttribute("data-key"));
        return pressAll(["right", "right", "right", "right"]);
      }).then(function () {
        check("right moves along the row", active() === key("ch:5"), active().getAttribute("data-key"));
        var row = active().parentNode, r = active().getBoundingClientRect(), box = row.getBoundingClientRect();
        check("the row scrolls to show it", row.scrollLeft > 0 && r.right <= box.right, [row.scrollLeft, r.right, box.right]);
        return press("down");
      }).then(function () {
        check("down reaches the extras", /^t:/.test(active().getAttribute("data-key")), active().getAttribute("data-key"));
        return press("down");
      }).then(function () {
        check("then the languages", /^lang:/.test(active().getAttribute("data-key")), active().getAttribute("data-key"));
        return press("down");
      }).then(function () {
        check("and the people", active().className === "person", active().className);
        var box = $("dp-scroll").getBoundingClientRect(), r = active().getBoundingClientRect();
        check("the page scrolls to show them", $("dp-scroll").scrollTop > 0 && r.bottom <= box.bottom, [r.bottom, box.bottom]);
        return pressAll(["up", "up", "up", "up", "up"]);
      }).then(function () {
        check("up returns to the buttons, the page at its top", $("dp-actions").contains(active()) && $("dp-scroll").scrollTop === 0, $("dp-scroll").scrollTop);
        S().focus.focus(key("ch:3"));
        return press("enter");
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the chapter to start");
      }).then(actions).then(function (log) {
        check("a chapter plays from there", hasAction(log, "play", { id: DVD_RESUME, resume: false, title: 1, chapter: 3 }), log);
        check("and not from where it was left", !hasAction(log, "resume_apply"), log);
        return closeBar();
      }).then(function () {
        return press("stop");
      }).then(function () {
        return backOnPage();
      }).then(function () {
        check("stop returns to the page", pageId() === DVD_RESUME);
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && doc().querySelector(".card:focus"); }, "the catalog");
      }).then(function () {
        check("Back from the page returns to its card", cardId() === DVD_RESUME, cardId());
      });
    },

    // Watched and favorite change from the page at once, and back when the server refuses.
    function pageMarks() {
      return toCatalog().then(function () {
        return toPage(DVD_PLAIN);
      }).then(function () {
        check("a watched disc says so", key("watched").getAttribute("aria-pressed") === "true" && /Watched/.test($("dp-facts").textContent));
        S().focus.focus(key("watched"));
        return press("enter");
      }).then(actions).then(function (log) {
        check("Watched turns off", key("watched").getAttribute("aria-pressed") === "false" && !/Watched/.test($("dp-facts").textContent));
        check("and tells the server", hasAction(log, "watched", { id: DVD_PLAIN, watched: false }), log);
        check("the focus stays on it", active() === key("watched"));
        return press("right");
      }).then(function () {
        return press("enter");
      }).then(function () {
        return sleep(200);
      }).then(actions).then(function (log) {
        check("Favorite turns on", key("favorite").getAttribute("aria-pressed") === "true" && hasAction(log, "favorite", { id: DVD_PLAIN, favorite: true }), log);
        return post("/_mock/set", { refuse_marks: true });
      }).then(function () {
        return press("enter");
      }).then(function () {
        return until(function () { return shown("dialog"); }, "the refusal");
      }).then(function () {
        check("a refusal puts it back", key("favorite").getAttribute("aria-pressed") === "true");
        return press("enter");
      }).then(function () {
        return post("/_mock/set", { refuse_marks: false });
      }).then(function () {
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && doc().querySelector(".card:focus"); }, "the catalog");
      }).then(function () {
        S().focus.focus(doc().querySelector('#catalog-tabs [data-tab="favorites"]'));
        return press("enter");
      }).then(function () {
        check("the new favorite is in its tab", !!discCard(DVD_PLAIN));
      });
    },

    // A season's disc lists its episodes, with Play all first; a CD lists its tracks.
    function episodesAndTracks() {
      var SEASON_D1 = "d00000000014";
      return toCatalog().then(function () {
        S().focus.focus(doc().querySelector("[data-group]"));
        return press("enter");
      }).then(function () {
        return toPage(SEASON_D1);
      }).then(function () {
        return until(function () { return key("all"); }, "the episodes");
      }).then(function () {
        var names = Array.prototype.map.call(doc().querySelectorAll("#dp-sections .tile .name"), function (n) { return n.textContent; });
        check("Play all, then the episodes", JSON.stringify(names) === '["Play all","E1 · Pilot","E2 · Stuck","E3 · Going Up"]', names);
        check("no chapters for a series", !/Chapters/.test($("dp-sections").textContent));
        check("the season and disc are in the facts", /Season 1/.test($("dp-facts").textContent) && /Disc 1/.test($("dp-facts").textContent), $("dp-facts").textContent);
        var credit = doc().querySelector("#dp-sections .dp-credit");
        check("TheTVDB is credited, with its logo", !!credit && /TheTVDB/.test(credit.textContent) && !!credit.querySelector("img"), credit && credit.textContent);
        S().focus.focus(key("ep:2:2"));
        return press("enter");
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the episode to start");
      }).then(actions).then(function (log) {
        check("an episode plays its title", hasAction(log, "play", { id: SEASON_D1, resume: false, title: 2 }), log);
        return closeBar();
      }).then(function () {
        return press("stop");
      }).then(function () {
        return backOnPage();
      }).then(function () {
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && doc().querySelector(".card:focus"); }, "the catalog");
      }).then(function () {
        return toPage(CD_PLAIN);
      }).then(function () {
        check("a CD's page says Listen", active().textContent === "Listen" && /Listened/.test(key("watched").textContent), active().textContent);
        return until(function () { return doc().querySelectorAll("#dp-sections .dp-tracks .track").length === 5; }, "the tracks");
      }).then(function () {
        check("its tracks, with their lengths", /Copper Sky/.test($("dp-sections").textContent) && /2:56/.test($("dp-sections").textContent));
        check("a CD has no people", !/Cast and crew/.test($("dp-sections").textContent));
        return press("play");
      }).then(function () {
        return until(function () { return S().player.isOpen(); }, "the CD to open");
      }).then(actions).then(function (log) {
        check("the play key plays the disc of the page", hasAction(log, "play", { id: CD_PLAIN, resume: false }), log);
        return until(function () { return !shown("loading"); }, "the CD to start");
      }).then(function () {
        return press("back");
      });
    },

    // A person of the cast opens their page with the discs they are in; a disc there opens its page, and Back
    // retraces the way. A CD's tracks take the focus, and OK plays from one.
    function peopleAndTracks() {
      var cards = function () { return Array.prototype.map.call(doc().querySelectorAll("#ps-discs .card"), function (c) { return c.getAttribute("data-id"); }); };
      return toCatalog().then(function () {
        return toPage(DVD_RESUME);
      }).then(function () {
        return until(function () { return key("p:1"); }, "the people");
      }).then(function () {
        S().focus.focus(key("p:1"));
        return press("enter");
      }).then(function () {
        return until(function () { return S().currentScreen() === "person" && cards().length; }, "the person's page");
      }).then(function () {
        check("the person's page names them", $("ps-name").textContent === "Tomas Reyes");
        check("their birth and birthplace", /Born August 2, 1970/.test($("ps-facts").textContent) && /Valpara/.test($("ps-facts").textContent), $("ps-facts").textContent);
        check("the discs they are in, not those the account does not see", JSON.stringify(cards()) === JSON.stringify([DVD_RESUME, "d00000000003"]), cards());
        check("with their role", /Captain Orr/.test(doc().querySelector('#ps-discs [data-id="d00000000003"]').textContent));
        check("the first disc has the focus", active().getAttribute("data-id") === DVD_RESUME, active().getAttribute("data-id"));
        return press("right");
      }).then(function () {
        return press("enter");
      }).then(function () {
        return until(function () { return onPlay() && pageId() === "d00000000003"; }, "that disc's page");
      }).then(function () {
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "person" && active().getAttribute("data-id") === "d00000000003"; }, "the person's page again");
      }).then(function () {
        check("Back from the disc returns to the person, on that disc", true);
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "disc" && active() === key("p:1"); }, "the first disc's page");
      }).then(function () {
        check("Back from the person returns to the disc, on that person", pageId() === DVD_RESUME);
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && doc().querySelector(".card:focus"); }, "the catalog");
      }).then(function () {
        check("and Back from there to the library", cardId() === DVD_RESUME, cardId());
        return toPage(CD_PLAIN);
      }).then(function () {
        return until(function () { return key("tr:1"); }, "the tracks");
      }).then(function () {
        return press("down");
      }).then(function () {
        check("down from the buttons reaches the genres", active() === key("genre:0"), active().getAttribute("data-key"));
        return press("down");
      }).then(function () {
        check("and then the first track", active() === key("tr:1"), active().getAttribute("data-key"));
        return pressAll(["down", "down"]);
      }).then(function () {
        check("down moves along the tracks", active() === key("tr:3"), active().getAttribute("data-key"));
        return clearLog();
      }).then(function () {
        return press("enter");
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the CD to start");
      }).then(function () {
        return until(function () { return $("cd-tracks").children[2].classList.contains("current"); }, "the third track to play", 4000)
          .then(function () { return true; }, function () { return false; });
      }).then(function (third) {
        check("OK on a track plays the CD from it", third);
        return actions();
      }).then(function (log) {
        check("the CD opens from its start, then goes to the track", hasAction(log, "play", { id: CD_PLAIN, resume: false }) && hasAction(log, "track", 2), log);
        check("the CD's cover carries the media token", /[?&]t=m1(&|$)/.test($("cd-cover").src), $("cd-cover").src);
        check("no volume buttons: the TV's remote has its own", !doc().querySelector('[data-act="volup"], [data-act="voldown"], [data-act="mute"]'));
        return press("back");
      });
    },

    function openingFlow() {
      return toCatalog().then(function () {
        return toPage(DVD_RESUME);
      }).then(function () {
        return press("enter");
      }).then(function () {
        check("loading is shown while it opens", shown("loading"));
        check("the splash has the disc's name", $("loading-title").textContent !== "", $("loading-title").textContent);
        check("and its cover", $("splash-art").src.indexOf("/api/cover/" + DVD_RESUME) >= 0, $("splash-art").src);
        check("and the steps of the opening", /now|done/.test($("splash-steps").children[0].className), $("splash-steps").children[0].className);
        check("the sink has the focus while loading", active().id === "sink", active().id);
        return until(function () { return $("loading").classList.contains("has-art"); }, "the cover", 2000);
      }).then(function () {
        check("the cover blurred behind is ready with it, and without a filter: a TV took long to show one",
          win().getComputedStyle($("splash-bg")).filter === "none" &&
          $("splash-bg").getContext("2d").getImageData(96, 54, 1, 1).data[3] === 255);
        return until(function () { return !shown("loading"); }, "the disc to start");
      }).then(actions).then(function (log) {
        var names = log.map(function (e) { return e.action; }).filter(function (a) { return a !== "nav"; });
        check("continue sends resume true", hasAction(log, "play", { id: DVD_RESUME, resume: true }));
        var apply = names.indexOf("resume_apply"), start = names.indexOf("start");
        check("resume_apply comes before start", apply >= 0 && apply < start, names);
        return sleep(300);
      }).then(function () {
        check("the start message unlocked the sound", S().player.isOpen() && !shown("hint"));
      });
    },

    function blockedSound() {
      return toCatalog().then(function () {
        // Blocks the start itself. A DVD starts with the bar closed, so the next key press is the one that turns
        // the sound on.
        return post("/_mock/set", { unlock_blocked: 1 });
      }).then(function () {
        S().player.config.soundCheckMs = 200;
        return openDisc(DVD_PLAIN);
      }).then(function () {
        return until(function () { return shown("hint"); }, "the sound hint", 3000);
      }).then(function () {
        check("blocked sound tells the viewer what to do", /sound on/.test($("hint").textContent));
        return press("up");
      }).then(function () {
        return until(function () { return !shown("hint"); }, "the hint to clear", 2000);
      }).then(function () {
        check("the next key press turns the sound on", !shown("hint"));
        return press("stop");
      });
    },

    // Plain video: the app asks the server for it and plays its URL with a <video>. A desktop Chrome cannot
    // play HLS, so this only checks the request and the URL, not the picture.
    function plainVideo() {
      return toCatalog().then(function () {
        localStorage.setItem("streamiso.video", "plain");
        check("Settings can choose plain video", S().stream.mode() === "plain", S().stream.mode());
        return clearLog();
      }).then(function () {
        return toPage(DVD_PLAIN).then(function () { return press("enter"); });
      }).then(function () {
        return until(function () { var v = doc().querySelector("#stage video"); return v && /\/_mock\/plain\.m3u8\?t=m1$/.test(v.src); }, "the plain video", 8000)
          .then(function () { return true; }, function () { return false; });
      }).then(function (playing) {
        check("the plain video plays the URL the server gives, with the media token", playing);
        return actions();
      }).then(function (log) {
        check("the app asks the server for the plain video", hasAction(log, "plain_video"), log);
        check("the WebRTC page is not loaded", !doc().querySelector("#stage iframe"));
        localStorage.removeItem("streamiso.video");
        return toCatalog();
      });
    },

    function dvdKeys() {
      return toCatalog().then(function () { return openDisc(DVD_PLAIN); }).then(clearLog).then(function () {
        return sleep(1200);  // lets the stream page try to take the focus
      }).then(function () {
        check("the stream never keeps the focus", active().id === "sink", active().tagName + "#" + active().id);
        check("the loading cover stays down once the disc plays", !shown("loading"));
        return pressAll(["up", "down", "left", "right", "enter"]);
      }).then(actions).then(function (log) {
        var navs = log.filter(function (e) { return e.action === "nav"; }).map(function (e) { return e.value; });
        check("arrows and OK go to the DVD menu", JSON.stringify(navs) === JSON.stringify(["up", "down", "left", "right", "activate"]), navs);
        check("the bar stays closed for those keys", !shown("bar"));
        // OK left the menu, and the rest of this test needs the menu.
        return post("/api/sessions/2/command", { action: "menu" });
      }).then(function () {
        return sleep(1200);
      }).then(clearLog).then(function () {
        return press("back");
      }).then(function () {
        check("Back opens the bar", shown("bar"));
        return eventually(function () { return active().id === "btn-toggle"; });
      }).then(function (onToggle) {
        check("the bar focuses Pause or Play", onToggle, active().id);
        return press("right");
      }).then(actions).then(function (log) {
        check("arrows do not reach the DVD while the bar is open", !hasAction(log, "nav"), log);
        check("right moves between the buttons", active().getAttribute("data-act") === "prev", active().getAttribute("data-act"));
        check("the focused button's name is on screen", $("bar-caption").textContent === "Previous", $("bar-caption").textContent);
        check("the buttons are icons, without words", !!active().querySelector("svg") && active().textContent === "");
        return press("left");
      }).then(function () {
        return press("enter");
      }).then(actions).then(function (log) {
        check("OK runs the focused button", hasAction(log, "toggle"), log);
        check("OK does not reach the DVD while the bar is open", !hasAction(log, "nav"));
        check("the icon follows the state", $("btn-toggle").getAttribute("aria-label") === "Play" && !!$("btn-toggle").querySelector("svg"), $("btn-toggle").getAttribute("aria-label"));
        return press("back");
      }).then(function () {
        check("Back closes the bar", !shown("bar"));
        check("the focus returns to the sink", active().id === "sink");
        return clearLog();
      }).then(function () {
        return press("up");
      }).then(actions).then(function (log) {
        check("arrows go to the DVD again", hasAction(log, "nav", "up"), log);
        S().player.config.barHideMs = 300;
        return press("info");
      }).then(function () {
        check("Info also opens the bar", shown("bar"));
        return sleep(500);
      }).then(function () {
        check("the bar closes by itself", !shown("bar"));
        return eventually(function () { return active().id === "sink"; });
      }).then(function (inSink) {
        check("the focus is safe after it closes", inSink, active().id);
        S().player.config.barHideMs = 6000;
        return clearLog();
      }).then(function () {
        return press("down");
      }).then(actions).then(function (log) {
        check("arrows go to the DVD after it closes by itself", hasAction(log, "nav", "down"), log);
        return clearLog();
      }).then(function () {
        return press("back");
      }).then(function () {
        S().focus.focus(doc().querySelector('[data-act="menu"]'));
        return press("enter");
      }).then(actions).then(function (log) {
        check("DVD menu button sends menu", hasAction(log, "menu"), log);
        check("the bar closes so arrows work in the menu", !shown("bar"));
        return post("/api/sessions/2/command", { action: "nav", value: "activate" });  // from the menu into the film
      }).then(function () {
        return sleep(1500);  // the status says it is a film
      }).then(clearLog).then(function () {
        return press("back");
      }).then(actions).then(function (log) {
        check("in a film, Back is Return", hasAction(log, "return") && !shown("bar"), log);
        return post("/api/sessions/2/command", { action: "nav", value: "activate" });
      }).then(function () {
        return sleep(1500);
      }).then(function () {
        return press("info");
      }).then(clearLog).then(function () {
        S().focus.focus(doc().querySelector('[data-act="back"]'));
        return press("enter");
      }).then(actions).then(function (log) {
        check("the Return button sends return", hasAction(log, "return") && !shown("bar"), log);
        return press("info");
      }).then(function () {
        S().focus.focus(doc().querySelector('[data-act="subs"]'));
        return press("enter");
      }).then(function () {
        return until(function () { return shown("pop"); }, "the subtitles list");
      }).then(function () {
        return eventually(function () { return active().parentElement.id === "pop-list"; });
      }).then(function (inList) {
        check("the list has the focus", inList, active().tagName);
        check("id -1 reads Off", active().textContent === "Off", active().textContent);
        return press("down");
      }).then(function () {
        return press("enter");
      }).then(actions).then(function (log) {
        check("choosing sends the subtitle id", hasAction(log, "subtitle", 3), log);
        check("the list closes and the button gets the focus", !shown("pop") && active().getAttribute("data-act") === "subs");
        return press("enter");
      }).then(function () {
        return press("back");
      }).then(function () {
        check("Back closes only the list", !shown("pop") && shown("bar"));
        return press("back");
      });
    },

    function mediaKeys() {
      return toCatalog().then(function () {
        return toPage(DVD_RESUME);
      }).then(function () {
        return press("enter");  // Continue
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "start");
      }).then(closeBar).then(function () {
        return sleep(1200);
      }).then(clearLog).then(function () {
        return press("playpause");
      }).then(actions).then(function (log) {
        check("Space (play/pause) toggles", hasAction(log, "toggle"), log);
        check("media keys do not open the bar", !shown("bar"));
        return clearLog();
      }).then(function () {
        return press("pause");
      }).then(actions).then(function (log) {
        check("MediaPause does nothing when already paused", !hasAction(log, "toggle"), log);
        return press("play");
      }).then(actions).then(function (log) {
        check("MediaPlay plays when paused", hasAction(log, "toggle"), log);
        return clearLog();
      }).then(function () {
        return press("forward");
      }).then(actions).then(function (log) {
        var seek = log.filter(function (e) { return e.action === "seek"; })[0];
        check("fast forward seeks 10 s ahead", !!seek && seek.value >= 2500, log);
        return pressAll(["next", "prev"]);
      }).then(actions).then(function (log) {
        check("next and previous change chapter", hasAction(log, "chapter_next") && hasAction(log, "chapter_prev"), log);
        return press("stop");
      }).then(function () {
        return backOnPage();
      }).then(actions).then(function (log) {
        check("stop closes the disc on the server", hasAction(log, "stop"), log);
        check("the focus returns to the same disc's page", pageId() === DVD_RESUME, pageId());
      });
    },

    function barKeys() {
      return toCatalog().then(function () {
        S().player.config.barHideMs = 400;
        S().player.config.navWindowMs = 300;
        return toPage(DVD_PLAIN).then(function () { return press("enter"); });
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the disc to start");
      }).then(function () {
        check("the bar stays closed when the video starts", !shown("bar"));
        check("the focus starts in the sink", active().id === "sink", active().id);
        return press("back");
      }).then(function () {
        check("Back opens it on Pause or Play", shown("bar") && active().id === "btn-toggle", active().id);
        return until(function () { return !shown("bar"); }, "the bar to close by itself", 2000);
      }).then(function () {
        return sleep(1200);  // the status now reports the menu
      }).then(clearLog).then(function () {
        return pressAll(["up", "down"]);
      }).then(actions).then(function (log) {
        check("in a menu with a duration, Up and Down go to the disc", hasAction(log, "nav", "up") && hasAction(log, "nav", "down"), log);
        check("in a menu, Up and Down do not open the bar", !shown("bar"));
        return press("enter");
      }).then(actions).then(function (log) {
        check("in a menu, OK presses the disc's button", hasAction(log, "nav", "activate"), log);
        check("in a menu, OK does not open the bar", !shown("bar"));
        return sleep(1200);  // the status now reports the film
      }).then(clearLog).then(function () {
        return press("enter");
      }).then(actions).then(function (log) {
        check("in the film, OK opens the bar", shown("bar"));
        check("that OK does not reach the disc", !hasAction(log, "nav"), log);
        return press("back");
      }).then(function () {
        check("Back closes the bar OK opened", !shown("bar"));
        return sleep(450);
      }).then(clearLog).then(function () {
        return press("up");
      }).then(actions).then(function (log) {
        check("in the film, Up opens the bar", shown("bar"));
        check("that Up does not reach the disc", !hasAction(log, "nav"), log);
        return press("back");
      }).then(function () {
        check("Back closes it", !shown("bar"));
        return sleep(100);
      }).then(function () {
        return press("down");
      }).then(function () {
        check("in the film, Down opens the bar", shown("bar"));
        return press("back");
      }).then(clearLog).then(function () {
        return press("back");
      }).then(actions).then(function (log) {
        check("in the film, Back is Return, not the bar", hasAction(log, "return") && !shown("bar"), log);
        return post("/api/sessions/2/command", { action: "nav", value: "activate" });  // from that menu into the film again
      }).then(function () {
        return sleep(1500);
      }).then(clearLog).then(function () {
        return pressAll(["left", "up", "enter"]);
      }).then(actions).then(function (log) {
        check("in the film, Left goes to the disc", hasAction(log, "nav", "left"), log);
        check("right after using the disc, Up stays with it", hasAction(log, "nav", "up") && !shown("bar"), log);
        check("right after using the disc, OK stays with it", hasAction(log, "nav", "activate") && !shown("bar"), log);
        return post("/_mock/set", { film_length: 120 });
      }).then(function () {
        return sleep(1500);
      }).then(clearLog).then(function () {
        return press("up");
      }).then(actions).then(function (log) {
        check("in a short title, Up goes to the disc", hasAction(log, "nav", "up") && !shown("bar"), log);
        return post("/_mock/set", { film_length: 6300 });
      }).then(function () {
        return post("/api/sessions/2/command", { action: "menu" });
      }).then(function () {
        return sleep(1200);
      }).then(function () {
        return press("back");
      }).then(function () {
        check("in a menu, Back opens the bar", shown("bar"));
        return press("stop");
      });
    },

    // OK in the disc's menu starts the film; once the status shows the film, the keys open the bar again
    // without waiting for the window that keeps them with the disc after using it.
    function menuToFilm() {
      return toCatalog().then(function () {
        S().player.config.navWindowMs = 5000;
        return toPage(DVD_PLAIN).then(function () { return press("enter"); });
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the disc to start");
      }).then(function () {
        return sleep(1200);  // the status reports the menu
      }).then(clearLog).then(function () {
        return press("enter");
      }).then(actions).then(function (log) {
        check("in the menu, OK presses the disc's button", hasAction(log, "nav", "activate") && !shown("bar"), log);
        return sleep(1500);  // the status now reports the film, well inside the 5 s window
      }).then(clearLog).then(function () {
        return press("up");
      }).then(actions).then(function (log) {
        check("once the film shows, Up opens the bar", shown("bar"));
        check("that Up does not reach the disc", !hasAction(log, "nav"), log);
        return press("back");
      }).then(function () {
        return press("left");  // the disc's keys still work in the film
      }).then(clearLog).then(function () {
        return press("up");
      }).then(actions).then(function (log) {
        check("right after using the disc in the film, Up still goes to it", hasAction(log, "nav", "up") && !shown("bar"), log);
        return press("stop");
      });
    },

    // The opening and credits the server found: OK skips them while the bar is closed.
    function skipParts() {
      return toCatalog().then(function () {
        return toPage(DVD_RESUME);
      }).then(function () {
        return press("enter");
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "start");
      }).then(function () {
        return sleep(1200);
      }).then(function () {
        check("no skip without parts", !shown("skip"));
        return post("/_mock/set", { skip: { intro: [0, 5000], credits: 6000, next: 0 }, time: 100 });
      }).then(function () {
        return until(function () { return shown("skip"); }, "Skip opening", 3000);
      }).then(function () {
        check("in the opening, Skip opening shows", $("skip-label").textContent === S().t("pl.skipIntro"), $("skip-label").textContent);
        return press("info");
      }).then(function () {
        check("the bar hides it", shown("bar") && !shown("skip"));
        return press("back");
      }).then(function () {
        return until(function () { return shown("skip"); }, "Skip opening back", 3000);
      }).then(clearLog).then(function () {
        return press("enter");
      }).then(actions).then(function (log) {
        check("OK skips the opening", hasAction(log, "skip", "intro") && !shown("bar"), log);
        check("and the button goes", !shown("skip"));
        return sleep(1500);
      }).then(function () {
        check("past the opening, nothing to skip", !shown("skip"));
        return post("/_mock/set", { time: 6100, skip: { intro: [0, 5000], credits: 6000, next: 3 } });
      }).then(function () {
        return until(function () { return shown("skip"); }, "Skip credits", 3000);
      }).then(function () {
        check("in the credits of an episode, Next episode shows", $("skip-label").textContent === S().t("pl.skipCreditsNext"), $("skip-label").textContent);
        return post("/_mock/set", { no_control: true });
      }).then(function () {
        return until(function () { return !shown("skip"); }, "no skip without control", 5000).then(function () { check("who does not control sees no skip", true); },
          function () { check("who does not control sees no skip", false); });
      }).then(function () {
        return post("/_mock/set", { no_control: false });
      }).then(function () {
        return until(function () { return shown("skip"); }, "Skip credits again", 5000);
      }).then(clearLog).then(function () {
        return press("enter");
      }).then(actions).then(function (log) {
        check("OK skips the credits", hasAction(log, "skip", "credits"), log);
        return post("/_mock/set", { skip: null });
      }).then(function () {
        return press("stop");
      });
    },

    function seekLine() {
      return toCatalog().then(function () {
        return toPage(DVD_RESUME);
      }).then(function () {
        return press("enter");
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "start");
      }).then(function () {
        return sleep(1200);
      }).then(function () {
        return press("info");  // a DVD starts with the bar closed (Back would be Return in the film)
      }).then(function () {
        // Up before the bar has its focus would go nowhere, and the stream page may hold the focus for a moment.
        return until(function () { return shown("bar") && $("bar").contains(active()); }, "the focus in the bar", 3000);
      }).then(function () {
        return press("up");
      }).then(function () {
        return eventually(function () { return active().id === "progress"; });
      }).then(function (onLine) {
        check("up from the buttons reaches the progress line", onLine, active().outerHTML.slice(0, 90));
        return clearLog();
      }).then(function () {
        var before = parseInt($("progress-fill").style.width, 10);
        return pressAll(["right", "right", "right"]).then(function () { return before; });
      }).then(function (before) {
        check("the bar stays open while moving", shown("bar"));
        check("the preview moves on the screen", parseFloat($("progress-fill").style.width) >= before, $("progress-fill").style.width);
        return actions();
      }).then(function (log) {
        check("no seek is sent while still pressing", !hasAction(log, "seek"), log);
        return sleep(800);
      }).then(actions).then(function (log) {
        var seeks = log.filter(function (e) { return e.action === "seek"; });
        check("one seek is sent when the presses stop", seeks.length === 1, seeks);
        check("the seek went 30 s ahead", seeks.length === 1 && seeks[0].value >= 2560 && seeks[0].value < 2590, seeks);
        return eventually(function () { return active().id === "progress"; });
      }).then(function (onLine) {
        check("left and right do not leave the line", onLine, active().id);
        return clearLog();
      }).then(function () {
        return pressAll(["left", "enter"]);
      }).then(actions).then(function (log) {
        check("OK jumps right away", hasAction(log, "seek"), log);
        return press("down");
      }).then(function () {
        check("down returns to the buttons", active().hasAttribute("data-act") && active().id !== "progress", active().id);
        return press("stop");
      });
    },

    function leaveFromBar() {
      return toCatalog().then(function () { return openDisc(DVD_PLAIN); }).then(function () {
        return press("back");
      }).then(function () {
        check("the bar stops the disc this TV opened", !$("btn-stop").hidden && $("btn-leave").hidden && $("btn-stop").getAttribute("aria-label") === "Stop playback",
          $("btn-stop").getAttribute("aria-label"));
        S().focus.focus($("btn-stop"));
        return press("enter");
      }).then(function () {
        return backOnPage();
      }).then(actions).then(function (log) {
        check("Library button stops the disc", hasAction(log, "stop"));
        check("back on the same disc's page", pageId() === DVD_PLAIN, pageId());
        check("the stream is gone", !doc().querySelector("#stage iframe"));
      });
    },

    function cdKeys() {
      return toCatalog().then(function () { return openDisc(CD_PLAIN); }).then(clearLog).then(function () {
        check("cover and title shown", shown("cd") && /Copper and Rain/.test($("cd-title").textContent));
        check("artist shown", /Marla Venn/.test($("cd-artist").textContent));
        check("every track is listed", $("cd-tracks").children.length === 5);
        check("the bar is always there on a CD", shown("bar"));
        check("no DVD buttons on a CD", !doc().querySelector('[data-act="menu"]').getBoundingClientRect().width);
        check("a track has the focus", active().tagName === "LI", active().tagName);
        return until(function () { return $("cd-tracks").children[0].classList.contains("current"); }, "current track");
      }).then(function () {
        return pressAll(["down", "down"]);
      }).then(actions).then(function (log) {
        check("arrows move through the tracks, nothing reaches the player", log.length === 0, log);
        check("two down lands on the third track", active() === $("cd-tracks").children[2]);
        return press("enter");
      }).then(actions).then(function (log) {
        check("OK plays that track", hasAction(log, "track", 2), log);
        return until(function () { return $("cd-tracks").children[2].classList.contains("current"); }, "track highlight");
      }).then(function () {
        check("the focus stays put as the status updates", active() === $("cd-tracks").children[2]);
        return pressAll(["down", "down", "down"]);
      }).then(function () {
        check("down leaves the list for the buttons", active().hasAttribute("data-act"), active().tagName);
        return press("up");
      }).then(function () {
        check("up returns to the list, on the track playing", active() === $("cd-tracks").children[2], active().textContent);
        return press("right");
      }).then(function () {
        check("Right leaves the tracks for play and pause", active() === $("btn-toggle"), active().tagName);
        return pressAll(["up", "up"]);
      }).then(function () {
        check("and Up, past the progress line, comes back to the track playing", active() === $("cd-tracks").children[2], active().tagName);
        return pressAll(["up", "left"]);
      }).then(function () {
        check("Left leaves them too", active() === $("btn-toggle"), active().tagName);
        return press("back");
      }).then(function () {
        return backOnPage();
      }).then(function () {
        check("Back leaves a CD for its page", pageId() === CD_PLAIN, pageId());
      });
    },

    function cdResume() {
      return toCatalog().then(function () {
        return toPage(CD_RESUME);
      }).then(function () {
        return press("enter");
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "start");
      }).then(actions).then(function (log) {
        check("CD continue sends resume_apply", hasAction(log, "resume_apply"), log);
        return until(function () { return $("cd-tracks").children[2].classList.contains("current"); }, "saved track");
      }).then(function () {
        check("the saved track is highlighted", $("cd-tracks").children[2].classList.contains("current"));
      });
    },

    function errors() {
      return toCatalog().then(function () {
        return post("/_mock/set", { api_down: true });
      }).then(function () {
        return loadApp();
      }).then(function () {
        return until(function () { return shown("dialog"); }, "the error", 15000);
      }).then(function () {
        check("server down says so", /unreachable/i.test($("dialog-title").textContent), $("dialog-title").textContent);
        check("the error's button has the focus", active().textContent === "Try again");
        return post("/_mock/set", { api_down: false });
      }).then(function () {
        return press("enter");
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the catalog after retrying");
      }).then(function () {
        check("Try again recovers", !shown("dialog"));
        return post("/_mock/set", { stream_silent: true });
      }).then(function () {
        S().player.config.readyTimeoutMs = 1500;
        return toPage(DVD_PLAIN).then(function () { return press("enter"); });
      }).then(function () {
        return until(function () { return shown("dialog"); }, "the stream error", 6000);
      }).then(function () {
        check("a stream that never arrives says so", /did not start/.test($("dialog-title").textContent), $("dialog-title").textContent);
        check("it says the last step it reached", /Last step: /.test($("dialog-text").textContent), $("dialog-text").textContent);
        check("it does not blame the network before the TV answered", !/SERVER_IP/.test($("dialog-text").textContent), $("dialog-text").textContent);
        return actions();
      }).then(function (log) {
        check("start waits for the video", !hasAction(log, "start"), log);
        return post("/_mock/set", { stream_silent: false });
      }).then(function () {
        S().player.config.readyTimeoutMs = 25000;
        return press("right");
      }).then(function () {
        return press("enter");
      }).then(function () {
        return backOnPage();
      }).then(function () {
        return openDisc(DVD_PLAIN);
      }).then(function () {
        return post("/api/sessions/2/stop");  // someone closes the disc from another screen
      }).then(function () {
        return until(function () { return shown("dialog"); }, "nothing playing", 5000);
      }).then(function () {
        check("a closed disc says Nothing is playing", /Nothing is playing/.test($("dialog-title").textContent), $("dialog-title").textContent);
        return press("back");
      }).then(function () {
        return backOnPage();
      }).then(function () {
        return post("/_mock/set", { fail_start: 2 });
      }).then(function () {
        return openDisc(DVD_PLAIN);
      }).then(actions).then(function (log) {
        var starts = log.filter(function (e) { return e.action === "start"; }).length;
        check("start is retried while VLC answers 503", starts >= 3, starts);
        return press("stop");
      });
    },

    function bluray() {
      var BD = "d00000000016";
      return toCatalog().then(function () {
        var tag = discCard(BD) && discCard(BD).querySelector(".tag");
        check("a Blu-ray's card says Blu-ray", !!tag && tag.textContent === "Blu-ray", tag && tag.textContent);
        return post("/_mock/set", { bd_opening: 3 });
      }).then(function () {
        return toPage(BD).then(function () { return press("enter"); });
      }).then(function () {
        return until(function () { return S().player.isOpen() && shown("loading") && /Blu-ray/.test($("loading-text").textContent); },
          "the Blu-ray's opening cover");
      }).then(function () {
        check("while it starts, the cover says its menu comes after the logos", /studio logos/.test($("loading-text").textContent),
          $("loading-text").textContent);
        return until(function () { return !shown("loading"); }, "the cover to lift once the disc's time moves", 10000);
      }).then(function () {
        return sleep(1500);
      }).then(function () {
        check("and it stays down while the disc plays", !shown("loading"));
        return clearLog();
      }).then(function () {
        return pressAll(["up", "down"]);
      }).then(actions).then(function (log) {
        check("in a Blu-ray's long menu, Up and Down go to the disc", hasAction(log, "nav", "up") && hasAction(log, "nav", "down"), log);
        check("and do not open the bar", !shown("bar"));
        return press("back");
      }).then(function () {
        check("on a Blu-ray, Back opens the bar", shown("bar"));
        var menu = doc().querySelector('[data-act="menu"]');
        check("the menu button says Disc menu", !!menu && menu.textContent === "Disc menu", menu && menu.textContent);
        S().focus.focus(menu);
        return clearLog();
      }).then(function () {
        return press("enter");
      }).then(actions).then(function (log) {
        check("Disc menu sends menu, which opens a Blu-ray's pop-up menu", hasAction(log, "menu"), log);
        check("a Blu-ray never gets return", !hasAction(log, "return"), log);
        check("the bar closes so the arrows reach the pop-up menu", !shown("bar"));
        return press("stop");
      }).then(function () {
        return post("/_mock/set", { bd_opening: 0, bd_straight: true });
      }).then(function () {
        return openDisc(BD);
      }).then(function () {
        return until(function () { return !shown("loading") && doc().body.classList.contains("no-menus"); }, "the Blu-ray at a title");
      }).then(clearLog).then(function () {
        return press("back");
      }).then(actions).then(function (log) {
        check("without its menus, Back opens the bar and sends no return", shown("bar") && !hasAction(log, "return"), log);
        check("and the bar has no Disc menu", doc().querySelector('[data-act="menu"]').offsetWidth === 0);
        return press("stop");
      });
    },

    function offlineMessage() {
      return toCatalog().then(function () {
        return toPage(DVD_PLAIN).then(function () { return press("enter"); });
      }).then(function () {
        return until(function () { return /VLC is starting/.test($("loading-text").textContent); }, "the offline message", 3000);
      }).then(function () {
        check("offline shows VLC is starting", /VLC is starting/.test($("loading-text").textContent));
        return until(function () { return !shown("loading"); }, "start");
      }).then(function () {
        return press("stop");
      });
    },

    function vlcUpMessage() {
      return toCatalog().then(function () {
        return post("/_mock/set", { stream_silent: true });
      }).then(function () {
        return toPage(DVD_PLAIN).then(function () { return press("enter"); });
      }).then(function () {
        var steps = function () { return [].map.call($("splash-steps").children, function (li) { return li.className; }).join(","); };
        return until(function () { return steps() === "done,now"; }, "the splash to move to the video once VLC is up", 4000).then(function () {
          check("the VLC message goes away once VLC is up", !/VLC is starting/.test($("loading-text").textContent));
          check("the disc is opened, the video is connecting", steps() === "done,now", steps());
        });
      }).then(function () {
        return post("/_mock/set", { stream_silent: false });
      }).then(function () {
        return press("back");
      });
    },

    // A collection (TMDB's or one named in the editor, as the server says) shows as a wide card above everything
    // else, and its films keep their own cards. OK opens its page, the films in the order they came out.
    function collections() {
      var CRANE = "d00000000003", MAP = "d00000000005", key = "collection:tmdb:9";
      var card = function () { return doc().querySelector('.coll[data-group="' + key + '"]'); };
      var onPage = function () { return S().currentScreen() === "collection"; };
      return post("/_mock/reset").then(function () {
        return post("/_mock/collection", { ids: [CRANE, MAP], collection: { key: "tmdb:9", name: "Paper Worlds Collection" } });
      }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector(".coll:focus"); }, "the collection's card, focused first");
      }).then(function () {
        var row = card().parentElement;
        check("the collections are the first row", $("catalog-list").firstChild.textContent === S().t("cat.collections") && $("catalog-list").children[1] === row);
        check("the card names the collection, its years and films", card().querySelector(".coll-name").textContent === "Paper Worlds" &&
          card().querySelector(".coll-sub").textContent === "2007\u20132011 \u00b7 2 films", card().textContent);
        check("it shows a cover of each film", card().querySelectorAll(".coll-covers img").length === 2);
        check("its films keep their own cards", !!discCard(CRANE) && !!discCard(MAP));
        return press("enter");
      }).then(function () {
        return until(onPage, "the collection's page");
      }).then(function () {
        var ids = Array.prototype.map.call($("cp-discs").children, function (c) { return c.getAttribute("data-id"); });
        check("its page lists its films, oldest first", JSON.stringify(ids) === JSON.stringify([MAP, CRANE]), ids);
        check("the first film has the focus", doc().activeElement.getAttribute("data-id") === MAP);
        return press("right").then(function () { return press("enter"); });
      }).then(function () {
        return until(function () { return S().currentScreen() === "disc"; }, "the film's page");
      }).then(function () { return press("back"); }).then(function () {
        return until(onPage, "the collection's page again");
      }).then(function () {
        check("Back from a film returns to it in the collection", doc().activeElement.getAttribute("data-id") === CRANE);
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && doc().activeElement === card(); }, "the library, on the collection's card");
      }).then(function () {
        // the discs of one film are no collection
        var d = S().catalog.disc(CRANE), copy = function (disc, k) {
          return { id: "x" + disc, kind: "dvd", title: "Crane " + disc, year: 2011, disc: disc, collection: { key: k, name: "Crane" } };
        };
        check("the discs of one film are not a collection of TMDB's", !!d && S().collection.of([copy(1, "tmdb:1"), copy(2, "tmdb:1")]).length === 0);
        check("but one named in the editor is", S().collection.of([copy(1, "name:crane"), copy(2, "name:crane")]).length === 1);
        // a film and a CD
        var mixed = S().collection.of([{ id: "m1", kind: "cd", title: "Songs", year: 1988 }, { id: "m2", kind: "dvd", title: "Film", year: 1987 }]
          .map(function (x) { x.collection = { key: "name:mixed", name: "Mixed" }; return x; }));
        var lost = S().collection.of([[2, 1], [10, 1], [1, 2], [2, 2], [1, 1]].map(function (n) {
          return { id: "S" + n[0] + "D" + n[1], kind: "dvd", title: "Lost", year: n[0] === 2 ? 2005 : 2004, season: n[0], disc: n[1], collection: { key: "name:lost", name: "Lost" } };
        }));
        check("a series in a collection goes season by season", lost[0].discs.map(function (x) { return x.id; }).join() === "S1D1,S1D2,S2D1,S2D2,S10D1");
        check("a collection may mix films and CDs", mixed.length === 1 && mixed[0].discs.map(function (x) { return x.id; }).join() === "m2,m1" &&
          /1987\u20131988 \u00b7 2 discs/.test(S().collection.card(mixed[0], function () {}).textContent));
        // two films of the same year, one of them with no disc number
        var same = [{ id: "y1", kind: "dvd", title: "Two", year: 1987 }, { id: "y2", kind: "dvd", title: "One", year: 1987 },
          { id: "y3", kind: "dvd", title: "Two", year: 1987, disc: 2 }].map(function (x) { x.collection = { key: "tmdb:2", name: "Same" }; return x; });
        check("films of the same year without a disc number sort too", S().collection.of(same)[0].discs.map(function (x) { return x.id; }).join() === "y3,y2,y1");
        return post("/_mock/reset");
      });
    },

    // A library's tab with enough DVDs has a row of each of its most common genres, one row of cards, the discs not
    // yet watched first; a disc chosen in the DVDs comes back focused there, not in its genre's row.
    function genreRows() {
      var ids = ["d00000000003", "d00000000004", "d00000000005", "d00000000006"];
      var row = function () { return doc().querySelector('.grid[data-section="Drama"]'); };
      return post("/_mock/reset").then(function () {
        return post("/_mock/genres", { ids: ids, genres: ["Drama"] });
      }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(function () {
        check("a row for the common genre", !!row() && !row().classList.contains("kind"),
          Array.prototype.map.call(doc().querySelectorAll(".section-title"), function (t) { return t.textContent; }));
        var cards = row().querySelectorAll(".card");
        check("one row of cards, not watched first", cards.length >= 5 && cards.length <= 7 && !cards[0].querySelector(".seen"), cards.length);
        check("no row for a genre with few discs", !doc().querySelector('.grid[data-section="Mystery"]'));
        S().focus.focus(doc().querySelector('.grid.kind [data-id="d00000000004"]'));
        return press("enter").then(function () { return until(onPlay, "the disc's page"); });
      }).then(function () {
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && cardId() === "d00000000004"; }, "the library again");
      }).then(function () {
        check("back on the disc where it was chosen", !!active().closest(".grid.kind"), active().parentNode.getAttribute("data-section"));
        return post("/_mock/reset");
      });
    },

    // "Because you watched" from the server: a row of the discs it recommends in the tab, one row of cards; a
    // row with too few cards is not shown.
    function becauseRows() {
      var MARMALADE = "d00000000002";
      var recs = ["d00000000007", "d00000000016", "d00000000011", "d00000000003", "d00000000005"];
      var row = function () { return doc().querySelector('.grid[data-section^="Because you watched"]'); };
      return post("/_mock/reset").then(function () {
        return post("/_mock/because", { rows: [{ from: MARMALADE, discs: recs }] });
      }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(function () {
        check("a row named after the disc watched", !!row() && row().getAttribute("data-section") === "Because you watched Moonlit Marmalade",
          Array.prototype.map.call(doc().querySelectorAll(".section-title"), function (t) { return t.textContent; }));
        var ids = Array.prototype.map.call(row().querySelectorAll(".card"), function (c) { return c.getAttribute("data-id"); });
        check("its discs, in the server's order", JSON.stringify(ids) === JSON.stringify(recs), ids);
        return post("/_mock/because", { rows: [{ from: MARMALADE, discs: recs.slice(0, 3) }] });
      }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(function () {
        check("no row with too few cards", !row());
        return post("/_mock/reset");
      });
    },

    // A to Z beside the cards: a letter jumps to the first card of the DVDs and CDs under it; one without a card is
    // dimmed, and right at the end of a row reaches the letters.
    function letters() {
      var letter = function (l) {
        return Array.prototype.filter.call(doc().querySelectorAll("#catalog-letters .letter"), function (b) { return b.textContent === l; })[0];
      };
      return toCatalog().then(function () {
        check("the letters show", shown("catalog-letters") && doc().querySelectorAll("#catalog-letters .letter").length === 27);
        check("one with no card is dimmed", letter("X").classList.contains("off") && !letter("X").hasAttribute("data-focusable"));
        check("a title without accents and digits sorts under #", S().catalog.letterOf("\u00c9dith") === "E" && S().catalog.letterOf("1917") === "#");
        S().focus.focus(letter("S"));
        return press("enter");
      }).then(function () {
        var title = active().querySelector(".card-title");
        check("a letter jumps to its first card", !!title && /^S/.test(title.textContent) && !!active().closest(".grid.kind"), title && title.textContent);
        var row = doc().querySelectorAll(".grid.kind")[1].querySelectorAll(".card"); // the DVDs
        S().focus.focus(row[6]);
        return press("right");
      }).then(function () {
        check("right at the end of a row reaches the letters", active().classList.contains("letter"), active().className);
        return press("left");
      }).then(function () {
        check("left goes back to the cards", active().classList.contains("card"), active().className);
        S().focus.focus(doc().querySelector('#catalog-tabs [data-tab="playlists"]'));
        return press("enter");
      }).then(function () {
        check("no letters on the Playlists tab", !shown("catalog-letters"));
        localStorage.removeItem("streamiso.tab");
      });
    },

    // A CD has no picture: its splash connects the sound, not the video.
    function cdConnectingSound() {
      var steps = function () { return [].map.call($("splash-steps").children, function (li) { return li.className; }).join(","); };
      return toCatalog().then(function () {
        return post("/_mock/set", { stream_silent: true });
      }).then(function () {
        return toPage(CD_PLAIN).then(function () { return press("enter"); });
      }).then(function () {
        return until(function () { return steps() === "done,now"; }, "the CD's splash to connect", 4000);
      }).then(function () {
        check("a CD's splash connects the sound", $("splash-steps").children[1].textContent === "Connecting the sound",
          $("splash-steps").children[1].textContent);
        return post("/_mock/set", { stream_silent: false });
      }).then(function () {
        return press("back");
      }).then(function () {
        return backOnPage();
      }).then(function () {
        return toCatalog();
      }).then(function () {
        return post("/_mock/set", { stream_silent: true });
      }).then(function () {
        return toPage(DVD_PLAIN).then(function () { return press("enter"); });
      }).then(function () {
        return until(function () { return steps() === "done,now"; }, "the DVD's splash to connect", 4000);
      }).then(function () {
        check("a DVD's still connects the video", $("splash-steps").children[1].textContent === "Connecting the video",
          $("splash-steps").children[1].textContent);
        return post("/_mock/set", { stream_silent: false });
      }).then(function () {
        return press("back");
      });
    },

    // A CD's page has no tall picture to leave room for: its tracks follow its cover and buttons.
    function cdPageHeight() {
      return toCatalog().then(function () {
        return toPage(CD_PLAIN);
      }).then(function () {
        return until(function () { return doc().querySelectorAll("#dp-sections .track").length > 0; }, "the CD's tracks");
      }).then(function () {
        var hero = $("dp-hero").getBoundingClientRect();
        check("a CD's top is no taller than its cover and buttons", $("dp-hero").className === "cd" && hero.height < 560, hero.height);
        return press("back");
      }).then(function () {
        return toPage(DVD_PLAIN);
      }).then(function () {
        check("a DVD's keeps its picture's room", $("dp-hero").className === "", $("dp-hero").className);
        return press("back");
      });
    },

    // The Playlists tab: a card for each playlist; OK opens its page, OK on an item plays the playlist from it, the
    // bar names the playlist and moves along it, and leaving comes back to the page.
    function playlists() {
      var tab = function () { return doc().querySelector('#catalog-tabs [data-tab="playlists"]'); };
      var card = function () { return doc().querySelector('#catalog-list [data-playlist="pl1"]'); };
      var rows = function () { return doc().querySelectorAll("#pp-items .pp-item"); };
      return toCatalog().then(function () {
        S().focus.focus(tab());
        return press("enter");
      }).then(function () {
        return until(card, "the playlist's card");
      }).then(function () {
        check("the tab shows the playlists", card().textContent.indexOf("Sunday night") >= 0 && /3 items/.test(card().textContent), card().textContent);
        check("the focus stays on the tab", active() === tab());
        check("no Hide played on that tab", $("catalog-seen").hidden);
        return press("down");
      }).then(function () {
        check("down reaches the card", active() === card(), active().className);
        return press("enter");
      }).then(function () {
        return until(function () { return S().currentScreen() === "playlist" && rows().length === 3; }, "the playlist's page");
      }).then(function () {
        check("the page names the playlist", $("pp-name").textContent === "Sunday night" && $("pp-facts").textContent === "3 items", $("pp-name").textContent);
        check("Play has the focus", active() === $("pp-play"));
        var r = rows();
        check("an item says what it plays and its disc", /Title 1/.test(r[0].textContent) && /Moonlit Marmalade/.test(r[0].textContent), r[0].textContent);
        check("a track by its name", /Paper Lanterns/.test(r[1].textContent) && /Harbour Songs/.test(r[1].textContent), r[1].textContent);
        check("a disc gone says so and cannot be chosen", r[2].classList.contains("missing") && !r[2].hasAttribute("data-focusable"));
        return clearLog();
      }).then(function () {
        S().focus.focus(rows()[1]);
        return press("enter");
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the playlist to start");
      }).then(function () {
        return actions();
      }).then(function (log) {
        check("OK on an item plays the playlist from it", hasAction(log, "playlist_play", { id: "pl1", from: 1 }), log);
        return until(function () { return $("bar").classList.contains("queue-on"); }, "the bar to know the playlist");
      }).then(function () {
        check("the bar names the playlist", /Sunday night · 2 of 2/.test($("bar-extra").textContent), $("bar-extra").textContent);
        check("a CD shows as one", doc().body.classList.contains("cd-mode") && shown("cd"));
        $("btn-qprev").click();
        return until(function () { return $("bar-title").textContent === "Moonlit Marmalade"; }, "the previous item's disc", 6000);
      }).then(function () {
        return actions();
      }).then(function (log) {
        check("the previous item plays", hasAction(log, "playlist_prev"), log);
        check("a DVD after a CD shows as one", !doc().body.classList.contains("cd-mode") && !shown("cd"));
        return until(function () { return /1 of 2/.test($("bar-extra").textContent); }, "the bar to move along");
      }).then(function () {
        return press("stop");
      }).then(function () {
        return until(function () { return S().currentScreen() === "playlist" && rows().length === 3; }, "the playlist's page again");
      }).then(function () {
        check("leaving comes back to the playlist, on the item played", active() === rows()[1], active() && active().className);
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && card(); }, "the library");
      }).then(function () {
        return eventually(function () { return active() === card(); });  // the list is drawn again once the library answers
      }).then(function (ok) {
        check("Back returns to the playlists, on the card", ok, active() && active().className);
        return post("/_mock/set", { no_playlists: true });
      }).then(function () {
        S().focus.focus(doc().querySelector('#catalog-tabs [data-tab="favorites"]'));
        return press("enter");
      }).then(function () {
        S().focus.focus(tab());
        return press("enter");
      }).then(function () {
        return until(function () { return doc().querySelector("#catalog-list .empty"); }, "the empty tab");
      }).then(function () {
        check("no playlists says where to make them", /web page/.test(doc().querySelector("#catalog-list .empty").textContent));
        localStorage.removeItem("streamiso.tab");
        return post("/_mock/reset");
      });
    },

    // Back from a disc's page: the cards are the same ones, not drawn again (hundreds of them freeze a TV).
    function backKeepsCards() {
      var card;
      return toCatalog().then(function () {
        card = discCard(DVD_PLAIN);
        return toPage(DVD_PLAIN);
      }).then(function () { return press("back"); }).then(function () {
        check("the card has the focus at once", S().currentScreen() === "catalog" && cardId() === DVD_PLAIN, cardId());
        return sleep(500);  // the server's answer, the same as before
      }).then(function () {
        check("the library was not drawn again", discCard(DVD_PLAIN) === card && active() === card, cardId());
      });
    },

    // A CD's page leads to its artist, decade and genre; each plays a mix or a radio, and Back retraces the way.
    function musicPages() {
      var MORE = "c00000000005";
      var albums = function () { return Array.prototype.map.call(doc().querySelectorAll("#mp-discs .card"), function (c) { return c.getAttribute("data-id"); }); };
      var onMusic = function () { return S().currentScreen() === "music"; };
      check("an artist's name is compared by its letters", S().music.artistKey(" AC/DC  Ao-Vivo! ") === "ac dc ao vivo" &&
        S().music.artistKey("Chit\u00e3ozinho & Xoror\u00f3") === "chit\u00e3ozinho xoror\u00f3" && S().music.artistKey("\u041a\u0438\u043d\u043e") === "\u043a\u0438\u043d\u043e");
      check("a decade from a year", S().music.decadeOf("1997") === "1990s" && S().music.decadeOf(2003) === "2000s" && S().music.decadeOf("") === "");
      return toCatalog().then(function () { return toPage(CD_PLAIN); }).then(function () {
        return until(function () { return /one night/.test($("dp-synopsis").textContent) && key("tr:1"); }, "the album's story");
      }).then(function () {
        return until(function () { return shown("dp-blur"); }, "the blurred cover");
      }).then(function () {
        // a CSS filter here made each move of the focus slow on a TV
        check("the cover behind the page is blurred without a filter", win().getComputedStyle($("dp-art")).filter === "none" &&
          $("dp-blur").getContext("2d").getImageData(150, 60, 1, 1).data[3] === 255);
        check("the album's story names its source", $("dp-source").textContent === "Wikipedia");
        check("the artist's other CDs, not this one", !!key("album:" + MORE) && doc().querySelectorAll("#dp-sections .tile.album").length === 1);
        check("its genre is a button", !!key("genre:0"));
        return pressAll(["up", "left"]);
      }).then(function () {
        check("Up from the buttons reaches the year and, left of it, the artist", active() === key("artist"), active().textContent);
        return press("enter");
      }).then(function () {
        return until(function () { return onMusic() && /jazz pianist/.test($("mp-facts").textContent); }, "the artist's page");
      }).then(function () {
        var facts = $("mp-facts").textContent;
        check("the artist's page names them", $("mp-name").textContent === "Marla Venn");
        check("their facts", /Solo artist/.test(facts) && /Born April 2, 1961, Bergen/.test(facts) && /From Norway/.test(facts), facts);
        check("their story and where it is from", /She plays slowly/.test($("mp-about").textContent) && $("mp-source").textContent === "MusicBrainz \u00b7 Wikipedia");
        check("their albums, the oldest first", JSON.stringify(albums()) === JSON.stringify([MORE, CD_PLAIN]), albums());
        check("Mix has the focus", active() === $("mp-mix"), active().id);
        return clearLog();
      }).then(function () { return press("enter"); }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the mix to start");
      }).then(actions).then(function (log) {
        check("Mix plays the artist's mix", hasAction(log, "mix_play", { by: "artist", value: "Marla Venn", radio: false }), log);
        return until(function () { return $("bar").classList.contains("queue-on"); }, "the bar to know the mix");
      }).then(function () {
        check("the bar names the mix", /Mix: Marla Venn \u00b7 1 of 2/.test($("bar-extra").textContent), $("bar-extra").textContent);
        check("the CD of its first track shows", /Tin Roof/.test($("cd-title").textContent), $("cd-title").textContent);
        return eventually(function () { return active() === $("cd-tracks").children[1]; });
      }).then(function (ok) {
        check("the focus is on the track playing", ok, active().textContent);
        return press("next");
      }).then(actions).then(function (log) {
        check("Next is the mix's next, not the CD's", hasAction(log, "playlist_next") && !hasAction(log, "chapter_next"), log);
        return until(function () { return /Copper/.test($("cd-title").textContent); }, "the next CD");
      }).then(function () {
        return eventually(function () { return active() === $("cd-tracks").children[3]; }, 3000);
      }).then(function (ok) {
        check("the focus follows to the track of the next CD", ok, active().textContent);
        return press("back");
      }).then(function () {
        return until(function () { return onMusic() && active() === $("mp-mix"); }, "the artist's page again");
      }).then(function () {
        check("leaving a mix returns to its page, on the button", true);
        return press("down");
      }).then(function () {
        check("Down reaches the albums", active().getAttribute("data-id") === MORE, active().id);
        return press("enter");
      }).then(function () {
        return until(function () { return onPlay() && pageId() === MORE; }, "that album's page");
      }).then(function () { return press("back"); }).then(function () {
        check("Back returns to the artist, on that album", onMusic() && active().getAttribute("data-id") === MORE);
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "disc" && active() === key("artist"); }, "the first CD's page");
      }).then(function () { return press("right"); }).then(function () {
        check("Right of the artist is the year", active() === key("year"), active().textContent);
        return press("enter");
      }).then(function () {
        check("the year opens its decade", onMusic() && $("mp-name").textContent === "The 1990s" && !shown("mp-photo"), $("mp-name").textContent);
        check("with the decade's CDs", JSON.stringify(albums()) === JSON.stringify([MORE, CD_PLAIN]), albums());
        return press("right");
      }).then(clearLog).then(function () { return press("enter"); }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the radio to start");
      }).then(actions).then(function (log) {
        check("Radio plays the decade's radio", hasAction(log, "mix_play", { by: "year", value: "1990s", radio: true }), log);
        return press("back");
      }).then(function () {
        return until(function () { return onMusic() && active() === $("mp-radio"); }, "the decade's page again");
      }).then(function () { return press("back"); }).then(function () {
        return until(function () { return active() === key("year"); }, "the CD's page, on the year");
      }).then(function () {
        S().focus.focus(key("genre:0"));
        return press("enter");
      }).then(function () {
        check("a genre opens its page", onMusic() && $("mp-name").textContent === "Jazz" && albums().length === 2, albums());
        return press("back");
      }).then(function () {
        S().focus.focus(key("album:" + MORE));
        return press("enter");
      }).then(function () {
        check("another CD of the artist opens its page", pageId() === MORE);
        return press("back");
      }).then(function () {
        check("and Back returns to the first, on that CD", pageId() === CD_PLAIN && active() === key("album:" + MORE));
        S().focus.focus(key("radio"));
        return clearLog();
      }).then(function () { return press("enter"); }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the artist's radio");
      }).then(actions).then(function (log) {
        check("Radio on the CD's page plays its artist's", hasAction(log, "mix_play", { by: "artist", value: "Marla Venn", radio: true }), log);
        return press("back");
      }).then(function () { return backOnPage(); }).then(function () {
        check("and leaving returns to the CD's page", pageId() === CD_PLAIN);
        return post("/_mock/set", { empty_mix: true });
      }).then(function () {
        S().focus.focus(key("radio"));
        return press("enter");
      }).then(function () {
        return until(function () { return shown("dialog"); }, "the mix's error");
      }).then(function () {
        check("a mix of nothing says so", /No CD of the library/.test($("dialog-text").textContent), $("dialog-text").textContent);
        return post("/_mock/reset");
      });
    },

    // The lyrics take the place of the tracks: the timed line lights up as the track plays, plain words scroll.
    function lyrics() {
      var now = function () { var el = doc().querySelector("#cd-lyrics .now"); return el && el.textContent; };
      var words = function (re) { return function () { return re.test($("cd-lyrics").textContent); }; };
      var track = function (n) { return S().api.cmd("track", n - 1); };
      var at = S().lyrics.lineAt, lines = [{ t: 1 }, { t: 5 }, { t: 9 }];
      check("the line of a time", at(lines, 0) === -1 && at(lines, 1) === 0 && at(lines, 8.9) === 1 && at(lines, 99) === 2 && at([], 3) === -1);
      return toCatalog().then(function () { return openDisc(CD_PLAIN); }).then(clearLog).then(function () {
        check("a CD opens on its tracks", shown("cd-tracks") && !shown("cd-lyrics") && $("btn-lyrics").textContent === "Lyrics", $("btn-lyrics").textContent);
        S().focus.focus($("btn-lyrics"));
        return press("enter");
      }).then(function () {
        return until(now, "the first line");
      }).then(actions).then(function (log) {
        check("Lyrics asks for the track's", hasAction(log, "lyrics", CD_PLAIN + ":1"), log);
        check("the lyrics take the tracks' place", shown("cd-lyrics") && !shown("cd-tracks") && $("btn-lyrics").textContent === "Tracks");
        check("the focus stays on the button", active() === $("btn-lyrics"));
        check("and say where they are from", /Lyrics: LRCLIB/.test($("cd-lyrics").textContent));
        return until(function () { return now() === "The rain is in"; }, "the line sung next", 9000);
      }).then(function () {
        check("the line lights up as it is sung", doc().querySelectorAll("#cd-lyrics .past").length === 2);
        return track(2);
      }).then(function () {
        return until(words(/Line 60 of/), "the words of the next track");
      }).then(function () {
        check("words without times light no line", !now());
        S().focus.focus($("cd-lyrics"));
        return press("down");
      }).then(function () {
        check("Down scrolls them", $("cd-lyrics").scrollTop > 0 && active() === $("cd-lyrics"), $("cd-lyrics").scrollTop);
        return pressAll(["down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down", "down"]);
      }).then(function () {
        check("and, at their end, leaves for the controls", active() !== $("cd-lyrics") && $("bar").contains(active()), active().id);
        return track(3);
      }).then(function () {
        return until(words(/^Instrumental$/), "the instrumental");
      }).then(function () { return track(4); }).then(function () {
        return until(words(/No lyrics found/), "a track without lyrics");
      }).then(function () { return track(5); }).then(function () {
        return until(words(/does not answer/), "the service down");
      }).then(function () {
        check("each track says what there is", true);
        return press("back");
      }).then(function () { return backOnPage(); }).then(function () {
        return openDisc(CD_PLAIN);
      }).then(function () {
        check("the choice is kept for the next CD", shown("cd-lyrics") && active() === $("btn-toggle"), active().id);
        S().focus.focus($("btn-lyrics"));
        return press("enter");
      }).then(function () {
        check("Tracks brings them back", shown("cd-tracks") && !shown("cd-lyrics"));
        localStorage.removeItem("streamiso.lyrics");
        return press("back");
      }).then(function () { return backOnPage(); });
    },

    // The first time there is no server: the servers screen searches the network, and a server found there
    // logs the TV in with a Quick Connect code someone types on their phone.
    function firstRun() {
      var log0;
      return post("/_mock/reset").then(function () { return loadApp(""); }).then(function () {
        // Until the search has ended: the status says "Searching…" for a moment first.
        return until(function () {
          var status = $("found-status").textContent;
          return shown("servers") && status && status !== S().t("srv.searching");
        }, "the servers screen, once the search has ended");
      }).then(function () {
        check("no server yet says so", shown("servers-none"));
        check("a PC cannot tell its address, so it cannot search", /did not tell its network address/.test($("found-status").textContent),
          $("found-status").textContent);
        check("Add a server has the focus", active().id === "servers-add", active().id);
        // As on a TV on the mock's network: 127.0.0.x is this machine.
        S().tv.localAddress = function () { return "127.0.0.1"; };
        S().discovery.config.port = Number(location.port);
        return press("right");
      }).then(function () {
        check("right reaches Search the network", active().id === "servers-search", active().id);
        return press("enter");
      }).then(function () {
        return until(function () { return doc().querySelector("#found-list .server") && !S().discovery.searching(); }, "the server found", 30000);
      }).then(function () {
        var rows = doc().querySelectorAll("#found-list .server");
        check("the server is found once, whatever address answered", rows.length === 1, rows.length);
        check("by its name", /Mock server/.test(rows[0].textContent), rows[0].textContent);
        return press("down");
      }).then(function () {
        check("down reaches it", active().classList.contains("found"), active().className);
        return press("enter");
      }).then(function () {
        return until(function () { return shown("login") && /123 456/.test($("qc-code").textContent); }, "the login with a code");
      }).then(function () {
        check("the login names the server", /Mock server/.test($("login-title").textContent), $("login-title").textContent);
        check("the name field has the focus", active().id === "name-field", active().id);
        check("the code's link opens the account page", /\/account\?code=123456/.test($("qc-link").textContent), $("qc-link").textContent);
        return post("/_mock/quick-connect");
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library after the code", 10000);
      }).then(function () {
        var saved = JSON.parse(localStorage.getItem("streamiso.servers"));
        check("the server is kept, logged in", saved.length === 1 && saved[0].id === "mock-server" && /^tok-/.test(saved[0].token) &&
          saved[0].user.name === "Ana", saved);
        check("and opens next time", localStorage.getItem("streamiso.current") === "mock-server");
        return actions();
      }).then(function (log) {
        log0 = log;
        var asked = log.filter(function (e) { return e.action === "quick_connect"; })[0];
        check("the code names the TV", asked && /^LG TV/.test(asked.value), log);
        check("the library is read with the new login", !hasAction(log0, "refused"), log0);
      });
    },

    // The name and password, typed with the remote.
    function passwordLogin() {
      return post("/_mock/reset").then(function () {
        return loadApp(undefined, undefined, { server: { token: "", user: null } });
      }).then(function () {
        return until(function () { return shown("login") && active() && active().id === "name-field"; }, "the login");
      }).then(function () {
        return press("enter");
      }).then(function () {
        check("OK starts typing the name", S().focus.isLocked() && active().id === "name-input", active().id);
        $("name-input").value = "ana";
        return press("enter");
      }).then(function () {
        return press("down");
      }).then(function () {
        check("down reaches the password", active().id === "password-field", active().id);
        $("password-input").value = "wrong";
        S().focus.focus($("login-go"));
        return press("enter");
      }).then(function () {
        return until(function () { return /Wrong name or password/.test($("login-message").textContent); }, "the refusal");
      }).then(function () {
        check("a wrong password says so, in the TV's words", $("login-message").textContent === "Wrong name or password");
        $("password-input").value = "secret";
        return press("enter");
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(actions).then(function (log) {
        check("the password is not kept", $("password-input").value === "" && !/secret/.test(localStorage.getItem("streamiso.servers")));
        check("the login names the TV", log.some(function (e) { return e.action === "device" && /^LG TV/.test(e.value); }), log);
      });
    },

    // A login the server ended (logged out from the account page) leads to the login again.
    function loginEnded() {
      return post("/_mock/reset").then(function () {
        return loadApp(undefined, undefined, { server: { token: "tok-ended" } });
      }).then(function () {
        return until(function () { return shown("login"); }, "the login again");
      }).then(function () {
        check("no error dialog on the way", !shown("dialog"));
        var saved = JSON.parse(localStorage.getItem("streamiso.servers"));
        check("the ended login is forgotten", saved[0].token === "", saved);
      });
    },

    // Every call carries the login; covers, which <img> loads without headers, carry the media token.
    function loginOnEveryCall() {
      return toCatalog().then(function () { return openDisc(DVD_PLAIN); }).then(function () {
        return press("stop");
      }).then(function () {
        return backOnPage();
      }).then(function () {
        return press("back");
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(actions).then(function (log) {
        check("no call was refused", !hasAction(log, "refused"), log.filter(function (e) { return e.action === "refused"; }));
        check("the disc opened and closed in the session", hasAction(log, "play") && hasAction(log, "stop"), log);
        var cover = discCard(DVD_PLAIN).querySelector("img");
        check("covers carry the media token", /[?&]t=m1$/.test(cover.getAttribute("data-src")), cover.getAttribute("data-src"));
        return until(function () { return cover.naturalWidth > 0; }, "the cover", 4000).then(function () { return true; }, function () { return false; });
      }).then(function (loaded) {
        check("and the server sends them", loaded);
      });
    },

    // The server's form: its address, checked before it is kept; from the library through Switch server.
    function serverForm() {
      return toCatalog().then(function () {
        S().focus.focus($("catalog-seen"));
        return press("right");  // from the eye button to Switch server
      }).then(function () {
        check("right in the header reaches Switch server", active().id === "catalog-settings", active().id);
        return press("enter");
      }).then(function () {
        return until(function () { return shown("servers") && /Online/.test($("servers-list").textContent); }, "the servers screen");
      }).then(function () {
        check("the server in use has the focus", active().getAttribute("data-id") === "mock-server", active().className);
        check("it says who is logged in", /Logged in as Ana/.test(active().textContent), active().textContent);
        return press("right");
      }).then(function () {
        check("right reaches Edit", active().getAttribute("data-act") === "edit");
        return press("enter");
      }).then(function () {
        check("Edit opens the form with the address", shown("settings") && $("server-input").value === location.host, $("server-input").value);
        check("Save has the focus", active().id === "settings-save", active().id);
        S().focus.focus($("server-field"));
        return press("enter");
      }).then(function () {
        check("OK starts typing in the field", S().focus.isLocked() && active().id === "server-input", active().id);
        $("server-input").value = "not an address!";
        return press("enter");
      }).then(function () {
        check("OK leaves the field", !S().focus.isLocked() && active().id === "server-field", active().id);
        return press("down");
      }).then(function () {
        check("down reaches Save", active().id === "settings-save", active().id);
        return press("enter");
      }).then(function () {
        check("a bad address is refused", /does not look like/.test($("settings-message").textContent));
        $("server-input").value = "127.0.0.1:" + location.port;
        return press("enter");
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library at the new address");
      }).then(function () {
        var saved = JSON.parse(localStorage.getItem("streamiso.servers"));
        check("the same server at another address keeps its login", saved.length === 1 && saved[0].address === "http://127.0.0.1:" + location.port &&
          saved[0].token === "tok-test", saved);
        check("the app talks to it", S().api.server() === "http://127.0.0.1:" + location.port, S().api.server());
      });
    },

    // Remove: the TV forgets the server and logs out of it.
    function removeServer() {
      return toCatalog().then(function () {
        S().servers.show();
        return until(function () { return shown("servers") && doc().querySelector("#servers-list .server"); }, "the servers screen");
      }).then(clearLog).then(function () {
        return pressAll(["right", "right"]);
      }).then(function () {
        check("right twice reaches Remove", active().getAttribute("data-act") === "remove");
        return press("enter");
      }).then(function () {
        check("it asks first", shown("dialog") && /Remove Mock server/.test($("dialog-title").textContent), $("dialog-title").textContent);
        return press("enter");
      }).then(function () {
        return until(function () { return !doc().querySelector("#servers-list .server"); }, "the server gone");
      }).then(actions).then(function (log) {
        check("it logs out on the server", hasAction(log, "logout"), log);
        check("nothing is kept", localStorage.getItem("streamiso.servers") === null && localStorage.getItem("streamiso.current") === null);
      });
    },

    // The server's one address does not answer (nothing listens on port 9): the app says so, and tries no other.
    // Every session of the server plays a disc: the app says so, and plays once one is free.
    function everyPlayerBusy() {
      return post("/_mock/reset").then(toCatalog).then(function () {
        return post("/_mock/set", { busy: true });
      }).then(function () { return toPage(DVD_PLAIN); }).then(function () { return press("enter"); }).then(function () {
        return until(function () { return $("dialog") && !$("dialog").hidden; }, "the error", 15000);
      }).then(function () {
        var text = $("dialog").textContent;
        check("it says every player is busy", /Every player is busy/.test(text), text);
        return press("back");
      }).then(function () {
        return post("/_mock/set", { busy: false });
      }).then(function () { return openDisc(DVD_PLAIN); }).then(clearLog).then(function () {
        return S().api.cmd("toggle");
      }).then(actions).then(function (log) {
        check("the commands go to the session the server named", hasAction(log, "toggle"), log);
      });
    },

    function unreachableServer() {
      return post("/_mock/reset").then(function () {
        return loadApp("http://127.0.0.1:9");
      }).then(function () {
        return until(function () { return $("dialog") && !$("dialog").hidden; }, "the error", 15000);
      }).then(function () {
        check("it says the server does not answer", /Server unreachable/.test($("dialog-title").textContent), $("dialog-title").textContent);
        check("the app still talks to that address", S().api.server() === "http://127.0.0.1:9", S().api.server());
        return press("back");
      });
    },

    // The video stops while the disc plays: the app opens the stream again, not the disc, and gives up after a few.
    function reconnectVideo() {
      return toCatalog().then(function () { return openDisc(DVD_PLAIN); }).then(clearLog).then(function () {
        var first = doc().querySelector("#stage iframe");
        S().player.streamLost("test drop");
        check("the cover says the video is reconnecting", shown("loading") && /Reconnecting/.test($("loading-text").textContent), $("loading-text").textContent);
        return until(function () { var f = doc().querySelector("#stage iframe"); return f && f !== first && !shown("loading"); }, "a new stream");
      }).then(function () {
        return actions();
      }).then(function (log) {
        check("the disc was not opened again", !hasAction(log, "play"), log);
        function drop() {
          S().player.streamLost("test drop");
          return until(function () { return !shown("loading") || ($("dialog") && !$("dialog").hidden); }, "the stream back");
        }
        return drop().then(drop).then(drop);
      }).then(function () {
        check("too many drops end in a dialog", !$("dialog").hidden && /keeps stopping/.test($("dialog-title").textContent), $("dialog-title").textContent);
        return press("back");
      });
    },

    // Watching together: a session someone else opened shows under Watching now. OK joins it without opening or
    // starting the disc; the chat and the reactions show over the picture, a color key sends one, a command the TV
    // may not give says why, and leaving does not stop the disc.
    function watchingTogether() {
      // the library first: a disc the test before left open would stop, as its page goes, the one opened here
      return toCatalog().then(function () {
        return post("/_mock/watching", { id: "d00000000014" });
      }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector('[data-session="2"]'); }, "Watching now");
      }).then(function () {
        var titles = Array.prototype.map.call(doc().querySelectorAll(".section-title"), function (el) { return el.textContent; });
        var card = doc().querySelector('[data-session="2"]');
        check("Watching now comes first", titles[0] === "Watching now", titles);
        check("with who watches", /Bia/.test(card.textContent), card.textContent);
        return clearLog().then(function () {
          S().focus.focus(card);
          return press("enter");
        });
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the joined session");
      }).then(function () { return sleep(300); }).then(actions).then(function (log) {
        check("a joined session is left, not stopped", $("btn-stop").hidden && !$("btn-leave").hidden && $("btn-leave").getAttribute("aria-label") === "Back to the library");
        check("joining neither opens nor starts the disc", !hasAction(log, "play") && !hasAction(log, "start") && !hasAction(log, "resume_apply"), log);
        return post("/_mock/say", { text: "Oi, Ana!" });
      }).then(function () {
        return until(function () { return shown("chat") && /Bia/.test($("chat").textContent) && /Oi, Ana!/.test($("chat").textContent); }, "the chat line");
      }).then(function () {
        check("a message shows over the picture", true);
        return post("/_mock/say", { reaction: "\uD83D\uDD25" });
      }).then(function () {
        return until(function () { return doc().querySelector("#floats .float"); }, "the reaction");
      }).then(function () {
        check("a reaction floats up, with who sent it", /Bia/.test(doc().querySelector("#floats .float").textContent));
        return clearLog().then(function () { return press("red"); });
      }).then(function () { return sleep(400); }).then(actions).then(function (log) {
        check("the red key sends a heart", hasAction(log, "chat", "\u2764\ufe0f"), log);
        return press("info");
      }).then(function () {
        check("the bar shows the color keys", $("react-legend").children.length === 4 && /red/.test($("react-legend").children[0].className),
          $("react-legend").innerHTML);
        return press("back");
      }).then(function () {
        return post("/_mock/set", { no_control: true });
      }).then(function () { return press("right"); }).then(function () {
        return until(function () { return shown("osd") && /Only who controls/.test($("osd").textContent); }, "the refusal");
      }).then(function () {
        check("a command the TV may not give says why", true);
        return press("info");
      }).then(function () { return sleep(400); }).then(function () {
        check("the bar's disc buttons are off, and the others are not", $("bar").classList.contains("locked") &&
          win().getComputedStyle($("btn-toggle")).opacity === "0.35" && win().getComputedStyle($("btn-together")).opacity === "1");
        return clearLog();
      }).then(function () { return press("enter"); }).then(function () { return sleep(300); }).then(actions).then(function (log) {
        check("and OK on one sends nothing", !hasAction(log, "toggle"), log);
        S().focus.focus($("btn-together"));
        return press("enter");
      }).then(function () {
        check("who did not open the session does not decide who controls it", shown("together") && !doc().querySelector('#together [data-key="everyone"]'));
        return press("back");
      }).then(function () {
        return post("/_mock/set", { no_control: false });
      }).then(function () {
        return until(function () { return !$("bar").classList.contains("locked"); }, "the buttons on again", 3000);
      }).then(function () {
        check("the buttons are back as soon as the TV may control it", true);
        return clearLog().then(function () { return press("stop"); });
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog"; }, "the library");
      }).then(function () { return sleep(300); }).then(actions).then(function (log) {
        check("leaving a joined session goes back to the library, and does not stop it", !hasAction(log, "stop"), log);
      });
    },

    // The bar's Watching together: off until the TV that opened the disc turns it on; then the invitation's QR code,
    // who controls it, and turning it off again.
    function togetherPanel() {
      return toCatalog().then(function () { return openDisc(DVD_PLAIN); }).then(function () {
        return clearLog();
      }).then(function () { return press("info"); }).then(function () {
        S().focus.focus($("btn-together"));
        return press("enter");
      }).then(function () {
        return until(function () { return shown("together") && doc().querySelector('#together [data-key="on"]'); }, "the panel, off");
      }).then(function () {
        check("off at first, with the button to turn it on focused", active() === doc().querySelector('#together [data-key="on"]'),
          active() && active().textContent);
        var remote = doc().querySelector("#together .remote .link");
        check("the phone remote's QR code and link", !!doc().querySelector("#together .remote canvas") && !!remote &&
          /\/player\?session=2&remote=1$/.test(remote.textContent), remote && remote.textContent);
        return press("enter");
      }).then(function () {
        return until(function () { return doc().querySelector('#together [data-key="off"]'); }, "the panel, on");
      }).then(actions).then(function (log) {
        check("turning it on asks the server", hasAction(log, "together", true), log);
        var canvas = doc().querySelector("#together canvas");
        check("the invitation's QR code and link", !!canvas && canvas.width > 100 && /\/player\?session=2$/.test(doc().querySelector("#together .link").textContent),
          doc().querySelector("#together .link") && doc().querySelector("#together .link").textContent);
        S().focus.focus(doc().querySelector('#together [data-key="everyone"]'));
        return press("enter");
      }).then(function () { return sleep(400); }).then(actions).then(function (log) {
        check("keeping the control to the TV", hasAction(log, "control", { everyone: false, users: [] }), log);
        return until(function () { return /: no$/.test(doc().querySelector('#together [data-key="everyone"]').textContent); }, "the choice shown");
      }).then(function () {
        check("the panel stays open, as the bar", shown("together") && shown("bar"));
        return press("back");
      }).then(function () {
        check("Back closes the panel, back on its button", !shown("together") && active() === $("btn-together"), active() && active().id);
        return press("back");
      }).then(function () { return press("stop"); }).then(function () { return backOnPage(); });
    },

    // Watch together on a disc's page opens it with watching together on; a CD's page has no such button.
    function watchTogetherButton() {
      return toCatalog().then(function () { return toPage(CD_PLAIN); }).then(function () {
        check("a CD's page has no Watch together", !key("together"));
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && doc().querySelector(".card:focus"); }, "the catalog");
      }).then(function () { return toPage(DVD_PLAIN); }).then(function () {
        check("a DVD's page has Watch together", !!key("together") && key("together").textContent === "Watch together",
          key("together") && key("together").textContent);
        return clearLog();
      }).then(function () {
        S().focus.focus(key("together"));
        return press("enter");
      }).then(function () {
        return until(function () { return S().player.isOpen() && !shown("loading"); }, "the disc, together");
      }).then(actions).then(function (log) {
        check("it asks for the disc with watching together on", hasAction(log, "play", { id: DVD_PLAIN, resume: false, together: true }), log);
        return press("info");
      }).then(function () {
        S().focus.focus($("btn-together"));
        return press("enter");
      }).then(function () {
        return until(function () { return shown("together") && doc().querySelector('#together [data-key="off"]'); }, "the panel, on");
      }).then(function () {
        check("the panel shows it on, with the invitation", !!doc().querySelector("#together canvas"));
        return press("back");
      }).then(function () { return press("back"); }).then(function () { return press("stop"); }).then(function () { return backOnPage(); });
    },

    // Both languages have the same words, and the TV's language picks one.
    function translation() {
      var strings = S().strings, missing = [];
      Object.keys(strings.en).forEach(function (k) { if (strings["pt-BR"][k] === undefined) missing.push("pt-BR " + k); });
      Object.keys(strings["pt-BR"]).forEach(function (k) { if (strings.en[k] === undefined) missing.push("en " + k); });
      check("both languages have every key", !missing.length, missing);
      check("English by default (this browser)", S().language() === "en", S().language());
      check("a value goes into its place", S().t("cat.continueAt", { time: "1:05" }) === "Continue at 1:05");
      check("an error is told by its code", S().errorText({ code: "wrong_login", message: "Wrong name or password!" }) === "Wrong name or password");
      check("an unknown code keeps the server's words", S().errorText({ code: "from_the_future", message: "Something new" }) === "Something new");
      return post("/_mock/reset").then(function () {
        return loadApp(undefined, undefined, { "streamiso.lang": "pt-BR" });
      }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library in Portuguese");
      }).then(function () {
        var titles = Array.prototype.map.call(doc().querySelectorAll(".section-title"), function (el) { return el.textContent; });
        check("the library speaks Portuguese", titles[0] === "Continuar" && titles[1] === "Blu-rays" && titles[2] === "DVDs" && titles[3] === "CDs de música", titles);
        check("the page's own words too", $("catalog-settings").textContent === "Trocar servidor" && doc().documentElement.lang === "pt-BR",
          $("catalog-settings").textContent);
        check("and the buttons' names", doc().querySelector('[data-act="subs"]').getAttribute("aria-label") === "Legendas");
        check("a card's note", /Continuar em 42:15/.test(discCard(DVD_RESUME).textContent), discCard(DVD_RESUME).textContent);
        localStorage.removeItem("streamiso.lang");
      });
    },

    // A library of 600 more films opens in pieces, and a key costs the same as in a small one. Counted, not timed:
    // the milliseconds of a test machine say little about a TV.
    function bigLibrary() {
      var pieces = [], seen = 0;
      function all() { return doc().querySelectorAll("#catalog-list .card"); }
      return post("/_mock/reset").then(function () { return post("/_mock/big-library"); }).then(function () { return loadApp(); }).then(function () {
        new (win().MutationObserver)(function () {
          var n = all().length;
          if (n > seen) pieces.push(n - seen);
          seen = n;
        }).observe($("catalog-list"), { childList: true, subtree: true });
        return until(function () { return doc().querySelector(".card:focus"); }, "first card focused");
      }).then(function () {
        // Down at once, with cards still to come: a row at a time, none jumped over
        var steps = [];
        function down() {
          var from = Array.prototype.indexOf.call(all(), active());
          return press("down").then(function () { steps.push(Array.prototype.indexOf.call(all(), active()) - from); });
        }
        var p = Promise.resolve();
        for (var i = 0; i < 12; i++) p = p.then(down);
        return p.then(function () {
          check("down goes a row at a time while the library is built", steps.every(function (n) { return n > 0 && n <= 7; }), steps);
        });
      }).then(function () {
        return until(function () { return all().length > 600; }, "all the cards", 20000);
      }).then(function () {
        check("the first cards come alone", pieces[0] > 0 && pieces[0] <= 60, pieces[0]);
        var proto = win().Element.prototype, measure = proto.getBoundingClientRect, asked = 0;
        proto.getBoundingClientRect = function () { asked++; return measure.call(this); };
        return press("down").then(function () {
          proto.getBoundingClientRect = measure;
          check("a key measures few things", asked > 0 && asked < 150, asked);
        });
      }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector(".card:focus") && shown("catalog-letters"); }, "the letters");
      }).then(function () {
        // the last letter of the films, which may not be built yet
        var z = Array.prototype.filter.call(doc().querySelectorAll("#catalog-letters .letter"), function (b) { return b.textContent === "Z"; })[0];
        z.click();
        check("a letter goes to its first card, built or not", active().getAttribute("data-letter") === "Z", active().textContent);
        return post("/_mock/reset");
      });
    },

    // Coming back from a disc, a page is where it was left: a collection's, and the library even when the disc is not
    // where it was (watched for a while, it is in Continue; watched to its end, it is hidden).
    function samePlace() {
      var all, last, top, near;
      var scroll = function (id) { return $(id).scrollTop; };
      var inSight = function () { var r = active().getBoundingClientRect(); return r.top >= 0 && r.bottom <= 1080; };
      return post("/_mock/reset").then(function () { return post("/_mock/big-library"); }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(function () {
        all = S().catalog.discs().filter(function (d) { return d.kind === "dvd" && !d.resume && !S().catalog.groupOf(d); }).slice(-40);
        return post("/_mock/collection", { ids: all.map(function (d) { return d.id; }), collection: { key: "name:long", name: "Long" } });
      }).then(function () {
        return post("/api/disc/" + all[0].id + "/watched", { watched: true });
      }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector(".coll"); }, "the collection's card");
      }).then(function () {
        S().focus.focus(doc().querySelector(".coll"));
        return press("enter");
      }).then(function () {
        return until(function () { return S().currentScreen() === "collection"; }, "the collection's page");
      }).then(function () {
        var seen = $("cp-discs").querySelectorAll(".seen");
        check("a collection's page marks the watched discs on their covers", seen.length === S().catalog.discs().filter(function (d) {
          return d.watched && d.collection && d.collection.key === "name:long"; }).length && seen.length > 0 && seen[0].textContent === "Watched", seen.length);
        return pressAll(["down", "down", "down", "down", "up"]);
      }).then(function () {
        last = cardId();
        top = scroll("cp-scroll");
        return press("enter");
      }).then(function () { return until(onPlay, "the disc's page"); }).then(function () { return press("back"); }).then(function () {
        return until(function () { return S().currentScreen() === "collection"; }, "the collection again");
      }).then(function () {
        check("Back to a collection: the same place", top > 0 && scroll("cp-scroll") === top && cardId() === last, [top, scroll("cp-scroll"), last, cardId()]);
        return press("back");
      }).then(function () {
        return until(function () { return S().currentScreen() === "catalog" && doc().querySelector(".coll:focus"); }, "the library");
      }).then(function () {
        S().focus.focus($("catalog-list").querySelector(".grid.kind " + '.card[data-id="' + all[20].id + '"]') || (function () { throw new Error("no card"); })());
        near = active().nextElementSibling.getAttribute("data-id");
        top = scroll("catalog-scroll");
        return press("enter");
      }).then(function () { return until(onPlay, "the disc's page"); }).then(function () {
        return post("/_mock/resume", { id: all[20].id, time: 600 });
      }).then(function () { return press("back"); }).then(function () {
        return until(function () { return /Continue at/.test(discCard(all[20].id).textContent) && !doc().querySelector('.grid.kind [data-id="' + all[20].id + '"]'); }, "the disc in Continue");
      }).then(function () {
        check("a disc now in Continue: the library stays where it was, on the next card", cardId() === near && inSight() && scroll("catalog-scroll") > 0,
          [near, cardId(), top, scroll("catalog-scroll")]);
        return post("/_mock/reset");
      });
    },

    // Back from far down the library goes to the bar at once, and Down returns to the same card and place.
    function backToTheBar() {
      var card, top;
      return post("/_mock/reset").then(function () { return post("/_mock/big-library"); }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library");
      }).then(function () {
        return pressAll(["down", "down", "down", "down", "down", "down", "down", "down", "right"]);
      }).then(function () {
        S().tv.exited = false;
        card = active();
        top = $("catalog-scroll").scrollTop;
        return press("back");
      }).then(function () {
        check("Back goes to the tab shown, with the library at its top", top > 0 && $("catalog-scroll").scrollTop === 0 &&
          active() === doc().querySelector("#catalog-tabs .tab.on") && !S().tv.exited, [top, $("catalog-scroll").scrollTop]);
        return pressAll(["right", "down"]);
      }).then(function () {
        check("Down returns to the card and the place", active() === card && $("catalog-scroll").scrollTop === top, [top, $("catalog-scroll").scrollTop]);
        return pressAll(["back", "right", "enter"]);
      }).then(function () { return press("down"); }).then(function () {
        check("after another tab is chosen, Down goes to its first cards", !$("catalog-head").contains(active()) && $("catalog-scroll").scrollTop < 400,
          $("catalog-scroll").scrollTop);
        return post("/_mock/reset");
      });
    },

    // The language chosen for the user on the server wins over the TV's, once the library has asked for the user.
    function userLanguage() {
      return post("/_mock/reset").then(function () {
        return post("/_mock/set", { user_lang: "pt-BR" });
      }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return S().language() === "pt-BR" && doc().querySelector(".card:focus"); }, "the library in the user's language");
      }).then(function () {
        var titles = Array.prototype.map.call(doc().querySelectorAll(".section-title"), function (el) { return el.textContent; });
        check("the user's Portuguese, on an English TV", titles[0] === "Continuar" && doc().documentElement.lang === "pt-BR", titles);
        var kept = JSON.parse(localStorage.getItem("streamiso.servers"))[0].user;
        check("the language is kept with the login", kept.lang === "pt-BR", kept);
        return post("/_mock/set", { user_lang: "" });
      }).then(function () { return loadApp(); }).then(function () {
        return until(function () { return doc().querySelector(".card:focus"); }, "the library again");
      }).then(function () { return sleep(800); }).then(function () {
        check("no language chosen: the TV's", S().language() === "en", S().language());
        return post("/_mock/reset");
      });
    }
  ];

  // ?part=1/3: the first of three parts of the tests (tools/ci_tests.mjs). Each test starts the app again.
  var part = /[?&]part=(\d+)\/(\d+)/.exec(location.search);
  if (part) tests = tests.filter(function (t, i) { return i % Number(part[2]) === Number(part[1]) - 1; });

  function finish() {
    print(failed.length ? "bad" : "ok", "DONE passed=" + passed + " failed=" + failed.length + (failed.length ? " :: " + failed.join(" | ") : ""));
    ["streamiso.servers", "streamiso.current"].forEach(function (k) { localStorage.removeItem(k); });
  }

  function run(index) {
    if (index >= tests.length) { finish(); return; }
    var test = tests[index];
    print("", "-- " + test.name);
    Promise.resolve().then(test).catch(function (e) {
      check(test.name + " stopped", false, String(e.message || e));
    }).then(function () { run(index + 1); });
  }

  // pick() is pure, so it runs before the app has loaded.
  ["streamiso.servers", "streamiso.current"].forEach(function (k) { localStorage.removeItem(k); });
  frame.onload = function () {
    frame.onload = null;
    window.__pick = frame.contentWindow.Streamiso.focus.pick;
    run(0);
  };
  frame.src = "/app/index.html";
})();
