// Starts the app and sends every key to whatever is on screen.
//
// The way through: the servers screen (the first time, or to switch) -> a server's login, when the TV is not
// logged in there -> its library -> a disc's page -> the player, and back the same way. The server last used
// opens by itself the next time.
(function (S) {
  "use strict";

  var SCREENS = ["servers", "settings", "login", "catalog", "disc", "person", "playlist", "music", "collection", "player"];
  var current = null;
  var startedAt = Date.now();
  var SPLASH_MIN_MS = 900, SPLASH_FADE_MS = 400;

  S.show = function (name) {
    if (current === "login" && name !== "login") S.login.leave();
    current = name;
    SCREENS.forEach(function (id) { S.$(id).hidden = id !== name; });
    // The library lifts the splash itself, once its covers are there.
    if (name !== "catalog") S.splashDone();
  };

  // The app's splash stays a moment, so it does not only flash, then fades out.
  S.splashDone = function () {
    var splash = S.$("app-splash");
    if (!splash || splash.getAttribute("data-leaving")) return;
    splash.setAttribute("data-leaving", "1");
    setTimeout(function () {
      splash.className = "gone";
      setTimeout(function () { if (splash.parentNode) splash.parentNode.removeChild(splash); }, SPLASH_FADE_MS);
    }, Math.max(0, SPLASH_MIN_MS - (Date.now() - startedAt)));
  };
  S.currentScreen = function () { return current; };

  function controller() {
    return { player: S.player, settings: S.settings, servers: S.servers, login: S.login, disc: S.discPage, person: S.person,
      playlist: S.playlistPage, music: S.music, collection: S.collection }[current] || S.catalog;
  }

  // A key held down repeats faster than a slow TV draws. A repeat that comes before the last one shows is dropped,
  // so the focus stops when the key is let go instead of running on through the ones that queued up. The player
  // counts the repeats (scrub in player.js), so it gets them all.
  var drawing = false;
  function tooSoon(e) {
    if (e.repeat && drawing && current !== "player") return true;
    if (!drawing) {
      drawing = true;
      requestAnimationFrame(function () { setTimeout(function () { drawing = false; }, 0); });
    }
    return false;
  }

  function onKeyDown(e) {
    if (S.focus.isLocked()) { S.fields.handleEditingKey(e); return; }
    var name = S.tv.keyName(e);
    if (!name) return;
    e.preventDefault();
    if (tooSoon(e)) return;
    if (S.dialog.isOpen()) S.dialog.handleKey(name);
    else controller().handleKey(name);
  }

  // The layout is drawn for 1920x1080 and scaled to the window, which appinfo.json asks to be 1280x720 (see
  // docs/DEVELOPMENT.md). Some TVs report their final size only after the app has started, so this runs again a
  // little later. On a PC, a smaller window shows the layout scaled down.
  function fitWindow() {
    var w = window.innerWidth, h = window.innerHeight;
    if (!w || !h) return;
    var scale = Math.min(w / 1920, h / 1080);
    document.documentElement.style.zoom = Math.abs(scale - 1) < 0.01 ? "" : String(scale);
  }

  S.app = {
    // Opens a server: its library when the TV is logged in there, else its login, once it answers.
    connect: function (server) {
      S.discovery.stop();
      S.api.use(server.id);
      if (server.token) { S.catalog.show(); return; }
      S.api.probe(server).then(function (data) {
        if (!S.api.current() || S.api.current().id !== server.id) return;
        // What the server says it is now: its name may have changed in its settings.
        if (data.id && (data.id !== server.id || data.name !== server.name)) {
          server = S.api.save({ id: data.id, previousId: server.id, name: data.name, address: server.address,
            dropLogin: data.id !== server.id });
        }
        S.login.show(server, server.address, data);
      }, function (err) {
        S.servers.show();
        S.dialog.show({
          title: S.t(err.kind === "network" ? "cat.unreachable" : "cat.serverError"),
          text: err.kind === "network" ? S.t("srv.unreachableText", { server: server.address }) : S.errorText(err),
          buttons: [
            { label: S.t("tryAgain"), action: function () { S.app.connect(server); } },
            { label: S.t("ok"), action: function () {} }
          ],
          onBack: function () {}
        });
      });
    },
    // The server ended the TV's login: log in again.
    loginAgain: function () {
      var server = S.api.current();
      S.api.logout().then(function () { S.app.connect(S.api.current() || server); });
    }
  };

  // A page's handler to play a disc: leaving the player returns to that page.
  var playedFrom = null;
  function playFrom(page) {
    return function (disc, resume, start) { playedFrom = page; S.player.open(disc, resume, start); };
  }

  function start() {
    fitWindow();
    S.translatePage();
    window.addEventListener("resize", fitWindow);
    window.addEventListener("load", fitWindow);
    setTimeout(fitWindow, 500);
    setTimeout(fitWindow, 2000);
    S.tv.registerKeys();
    S.settings.init();
    S.servers.init();
    S.login.init();
    S.catalog.init({
      open: function (disc) { S.discPage.open(disc); },
      join: function (disc, session) { S.player.join(disc, session); },
      playlist: function (id) { S.playlistPage.open(id); },
      collection: function (key) { S.collection.open(key, function () { S.catalog.show(); }); },
      servers: function () { S.servers.show(); }
    });
    S.discPage.init({
      play: playFrom(S.discPage),
      back: function () { S.catalog.show(); }
    });
    S.playlistPage.init({
      play: function (p, from, disc) { playFrom(S.playlistPage)(disc, false, { playlist: p.id, from: from }); },
      back: function () { S.catalog.show(); }
    });
    S.music.init({ play: playFrom(S.music) });
    // Leaving a disc returns to the page it was played from: its own, a playlist's, an artist's.
    // Leaving a session joined from Watching now returns to the library.
    S.player.init({ exit: function (joined) {
      if (joined) S.catalog.show();
      else playedFrom.reopen();
    } });
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) S.player.onHidden();
    });
    window.addEventListener("pagehide", S.player.onClosing);
    S.focus.guard();
    var server = S.api.current();
    if (server) S.app.connect(server);
    else S.servers.show();
  }

  start();
})(window.Streamiso);
