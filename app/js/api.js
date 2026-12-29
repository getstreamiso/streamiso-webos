// The StreamISO HTTP API, and the servers the app knows. See docs/API.md in the StreamISO repository.
//
// A server is { id, name, address, token, user }: its id and name from GET /api/info, its one address, and the
// login (the token of POST /api/auth/token or Quick Connect, sent as "Authorization: Bearer"). The app talks to
// one at a time, the current one, which opens by itself the next time.
(function (S) {
  "use strict";

  var SERVERS_KEY = "streamiso.servers", CURRENT_KEY = "streamiso.current";
  var TIMEOUT_MS = 10000;
  var LOOKUP_MS = 40000;  // what the server may have to ask another service for
  // Long enough for a server that is on, short enough for a glance at whether it answers.
  var PROBE_MS = 4000;
  var STATUS_MS = 4000;
  // The routes of the player session the TV plays in: POST /api/play/<disc> names it (the server has a few, a disc
  // playing in each).
  var session = "/api/sessions/1";

  function read(key) {
    try { return localStorage.getItem(key) || ""; } catch (e) { return ""; /* storage is optional */ }
  }
  function write(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch (e) { /* lasts until the app closes */ }
  }

  function clean(s) {
    return {
      id: String(s.id || s.address || ""), name: String(s.name || ""), address: String(s.address || ""),
      token: String(s.token || ""), user: s.user && s.user.name ? userOf(s.user) : null
    };
  }

  // What the app keeps of a user: the name shown, whether an administrator, and the language chosen on the
  // server ("en", "pt-BR"; "" for the TV's own, see i18n.js).
  function userOf(u) {
    return { name: String(u.name || ""), admin: !!u.admin, lang: u.lang === "en" || u.lang === "pt-BR" ? u.lang : "" };
  }

  var servers = [];
  try {
    servers = (JSON.parse(read(SERVERS_KEY) || "[]") || []).filter(function (s) { return s && s.address; }).map(clean);
  } catch (e) { servers = []; }
  var currentId = read(CURRENT_KEY);

  var base = "";        // the address of the current server that answered last
  var mediaToken = "";  // for covers, which <img> loads without the login's header (a day long, renewed with the library)

  function find(id) {
    for (var i = 0; i < servers.length; i++) if (servers[i].id === id) return servers[i];
    return null;
  }
  function current() { return find(currentId); }
  function saveAll() {
    write(SERVERS_KEY, servers.length ? JSON.stringify(servers) : "");
    write(CURRENT_KEY, currentId);
  }
  function startAt(s) { base = s ? s.address : ""; }
  startAt(current());

  // "192.168.0.10" -> "http://192.168.0.10:8080". Returns "" for something that is not an address.
  function normalize(text) {
    var value = String(text || "").trim().replace(/\/+$/, "");
    if (!value) return "";
    if (!/^https?:\/\//i.test(value)) value = "http://" + value;
    var match = /^(https?:\/\/)([^\/:\s]+)(:\d+)?$/i.exec(value);
    if (!match) return "";
    return match[1].toLowerCase() + match[2] + (match[3] || ":8080");
  }

  function ApiError(kind, message, status, code, params) {
    this.kind = kind;  // "network" (no answer) or "http" (an error answer)
    this.message = message;
    this.status = status || 0;
    this.code = code || "";  // the server's code for it, such as "wrong_login" (S.errorText translates it)
    this.params = params || null;
  }

  // token: the login to send; undefined for the current server's, "" for none.
  // method: "PUT" instead of POST, for a body that replaces a setting.
  function request(at, path, body, timeoutMs, token, method) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, timeoutMs || TIMEOUT_MS);
    var options = { method: body === undefined ? "GET" : method || "POST", signal: controller.signal, headers: {} };
    if (token === undefined) token = current() ? current().token : "";
    if (token) options.headers.Authorization = "Bearer " + token;
    if (body !== undefined) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    return fetch(at + path, options).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        clearTimeout(timer);
        if (!res.ok) {
          // The login ended (logged out from the account page, or unused for a year): ask for it again.
          if (res.status === 401 && token && current() && token === current().token) S.api.loginEnded = true;
          throw new ApiError("http", data.error || "HTTP " + res.status, res.status, data.code, data.params);
        }
        return data;
      });
    }, function () {
      clearTimeout(timer);
      throw new ApiError("network", "No answer from " + at);
    });
  }


  // The name the server lists this TV by, among the user's devices.
  function deviceName() {
    var model = S.tv.model();
    return "LG TV" + (model ? " " + model : "");
  }

  S.api = {
    normalize: normalize,
    loginEnded: false,

    // ---------------------------------------------------------------- the servers
    servers: function () { return servers.map(clean); },
    current: function () { var s = current(); return s ? clean(s) : null; },
    server: function () { return base; },
    // Makes a server the current one.
    use: function (id) {
      currentId = find(id) ? id : "";
      S.api.loginEnded = false;
      mediaToken = "";
      startAt(current());
      saveAll();
    },
    // Adds a server, or changes the one with its id (or, for a server found again by its address, that one).
    // dropLogin: the address now leads to another server, so the old login is not its login.
    save: function (s) {
      var old = find(s.id) || (s.previousId && find(s.previousId));
      var keepLogin = !s.dropLogin;
      s = clean(s);
      if (old) {
        if (!s.token && old.token && keepLogin) { s.token = old.token; s.user = old.user; }
        servers[servers.indexOf(old)] = s;
      } else {
        servers.push(s);
      }
      if (old && old.id === currentId) currentId = s.id;
      if (s.id === currentId) base = s.address;
      saveAll();
      return clean(s);
    },
    remove: function (id) {
      var s = find(id);
      if (!s) return Promise.resolve();
      servers.splice(servers.indexOf(s), 1);
      if (currentId === id) { currentId = ""; base = ""; }
      saveAll();
      // Ends the login on the server too, so it leaves the user's devices. Best effort: it may be off.
      return s.token ? request(s.address, "/api/auth/logout", {}, PROBE_MS, s.token).catch(function () {}) : Promise.resolve();
    },
    // Keeps a login of the current server: the answer of POST /api/auth/token or of Quick Connect.
    keepLogin: function (id, answer) {
      var s = find(id);
      if (!s) return;
      s.token = answer.token;
      s.user = answer.user ? userOf(answer.user) : null;
      if (answer.media_token) mediaToken = answer.media_token;
      if (id === currentId) S.api.loginEnded = false;
      saveAll();
    },
    // Ends the current server's login, here and on the server.
    logout: function () {
      var s = current();
      if (!s || !s.token) return Promise.resolve();
      var token = s.token;
      s.token = "";
      s.user = null;
      saveAll();
      return request(s.address, "/api/auth/logout", {}, PROBE_MS, token).catch(function () {});
    },

    // ---------------------------------------------------------------- before logging in
    // What a server says it is (any address, no login): { product, version, id, name, setup_needed, jellyfin_login }.
    info: function (at, timeoutMs) {
      return request(at, "/api/info", undefined, timeoutMs, "").then(function (data) {
        if (data.product !== "StreamISO") throw new ApiError("http", "Not a StreamISO server", 0, "not_streamiso");
        return data;
      });
    },
    // The same, of a server. quick: a few seconds only, for a glance (the servers screen) rather than to connect.
    probe: function (s, quick) { return S.api.info(s.address, quick ? PROBE_MS : 0); },
    login: function (at, name, password) {
      return request(at, "/api/auth/token", { username: name, password: password, device: deviceName() }, TIMEOUT_MS, "");
    },
    quickConnect: function (at) { return request(at, "/api/quickconnect", { device: deviceName() }, TIMEOUT_MS, ""); },
    quickConnectPoll: function (at, secret) {
      return request(at, "/api/quickconnect/" + encodeURIComponent(secret), undefined, TIMEOUT_MS, "");
    },

    // The current server's user as it is now (GET /api/me): kept, so a name or language changed on the server
    // shows here too.
    me: function () {
      return request(base, "/api/me").then(function (u) {
        var s = current();
        if (s && s.token && u && u.name) {
          s.user = userOf(u);
          saveAll();
        }
        return u;
      });
    },

    // ---------------------------------------------------------------- the library and the player
    // Reads the library of the current server.
    discs: function () {
      var s = current();
      if (!s) return Promise.reject(new ApiError("http", "No server", 0, "no_server"));
      return request(s.address, "/api/discs").then(function (data) {
        if (data.media_token) mediaToken = data.media_token;
        return data;
      });
    },
    coverUrl: function (disc) {
      return base + "/api/cover/" + encodeURIComponent(disc.id) + "?v=" + encodeURIComponent(disc.cover_v || "") +
        (mediaToken ? "&t=" + encodeURIComponent(mediaToken) : "");
    },
    // A cover path the server gave (/api/cover/<id>?v=...), with the media token.
    mediaUrl: function (path) {
      if (/^https?:/i.test(path)) return path;
      return base + path + (mediaToken ? (path.indexOf("?") < 0 ? "?" : "&") + "t=" + encodeURIComponent(mediaToken) : "");
    },
    // Forgets where a disc was left, so it leaves "Continue watching".
    clearResume: function (id) { return request(base, "/api/disc/" + encodeURIComponent(id) + "/resume/clear", {}); },
    // A disc's page: what the library says of it, plus a CD's tracks, a DVD's titles, chapters and episodes, and its people.
    detail: function (id) { return request(base, "/api/disc/" + encodeURIComponent(id)); },
    // A person's page: { name, biography, birthday, deathday, place_of_birth, photo, discs: [{ id, role, kind }] }.
    person: function (id) { return request(base, "/api/person/" + encodeURIComponent(id)); },
    // An artist's page, by the name on their CDs (MusicBrainz and Wikipedia): { name, mbid, type, area, begin, end,
    // about, photo... }; what Wikipedia says of a CD ({ about }); and the lyrics of its track n (from 1): { plain,
    // synced: [{ t, text }], instrumental, source }. The first time, the server asks those services: it can take a while.
    artist: function (name) { return request(base, "/api/artist?name=" + encodeURIComponent(name), undefined, LOOKUP_MS); },
    album: function (id) { return request(base, "/api/disc/" + encodeURIComponent(id) + "/album", undefined, LOOKUP_MS); },
    lyrics: function (id, n) { return request(base, "/api/disc/" + encodeURIComponent(id) + "/lyrics/" + n, undefined, LOOKUP_MS); },
    // The menu, audio and subtitle languages a DVD opens with, for this account: { menu, audio, subtitles }, each
    // a code, "" for the default, and subtitles may be "off".
    setLangs: function (id, langs) { return request(base, "/api/disc/" + encodeURIComponent(id) + "/langs", langs, TIMEOUT_MS, undefined, "PUT"); },
    setWatched: function (id, on) { return request(base, "/api/disc/" + encodeURIComponent(id) + "/watched", { watched: !!on }); },
    setFavorite: function (id, on) { return request(base, "/api/disc/" + encodeURIComponent(id) + "/favorite", { favorite: !!on }); },
    // start: { title, chapter } opens a DVD there (from 1) instead of where it was left; { together: true } with
    // watching together on.
    play: function (id, resume, start) {
      var body = { resume: !!resume && !S.jumps(start) };
      if (start && start.title) {
        body.title = start.title;
        if (start.chapter) body.chapter = start.chapter;
      }
      if (start && start.together) body.together = true;
      return request(base, "/api/play/" + encodeURIComponent(id), body).then(function (data) {
        if (data && data.session) session = "/api/sessions/" + encodeURIComponent(data.session);
        return data;
      });
    },
    // The account's playlists ({ id, name, count, covers }), one with its items, and one played from its item from.
    playlists: function () { return request(base, "/api/playlists").then(function (data) { return data.playlists || []; }); },
    playlist: function (id) { return request(base, "/api/playlists/" + encodeURIComponent(id)); },
    playPlaylist: function (id, from) {
      return request(base, "/api/playlists/" + encodeURIComponent(id) + "/play", { from: from || 0 }).then(function (data) {
        if (data && data.session) session = "/api/sessions/" + encodeURIComponent(data.session);
        return data;
      });
    },
    // Plays a mix (shuffled) or a radio of the CDs, as a playlist: { by: "artist", "genre" or "year", value, radio }.
    playMix: function (mix) {
      return request(base, "/api/mix/play", mix).then(function (data) {
        if (data && data.session) session = "/api/sessions/" + encodeURIComponent(data.session);
        return data;
      });
    },
    // What is open in the session: the stream's address, the disc and, for a CD, its tracks.
    player: function () { return request(base, session).then(function (data) { return data.player || {}; }); },
    // Asked every second, one at a time: an answer that takes long is given up soon, for a newer one.
    status: function () { return request(base, session + "/status", undefined, STATUS_MS); },
    stop: function () { return request(base, session + "/stop", {}); },
    // Best effort, for when the app is closing and cannot wait for an answer. An engine without keepalive (webOS
    // before 5) sends it synchronously instead, so the request still leaves before the page goes.
    stopBeacon: function () {
      var s = current();
      if (!s || !base) return;
      var url = base + session + "/stop", auth = "Bearer " + s.token;
      try {
        if (window.Request && "keepalive" in Request.prototype) {
          fetch(url, { method: "POST", keepalive: true, headers: { Authorization: auth } });
        } else {
          var xhr = new XMLHttpRequest();
          xhr.open("POST", url, false);
          xhr.setRequestHeader("Authorization", auth);
          xhr.send("");
        }
      } catch (e) { /* closing anyway */ }
    },
    // Starts the plain video (HLS) for a TV whose WebRTC cannot connect, and gives its full URL. The server
    // answers once it can be played, which takes a few seconds.
    plainVideo: function () {
      return request(base, session + "/hls", {}, 20000).then(function (data) { return S.api.mediaUrl(data.url); });
    },
    cmd: function (action, value) {
      var body = { action: action };
      if (value !== undefined) body.value = value;
      return request(base, session + "/command", body);
    },
    // Watching together: the server's sessions, joining one (the routes above then drive it), its group (who watches
    // and controls it, and its chat after a message id) and a reaction sent to it.
    sessions: function () { return request(base, "/api/sessions").then(function (data) { return data.sessions || []; }); },
    join: function (id) { session = "/api/sessions/" + encodeURIComponent(id); },
    group: function (after) { return request(base, session + "/group" + (after ? "?after=" + encodeURIComponent(after) : "")); },
    react: function (emoji) { return request(base, session + "/chat", { reaction: emoji }); },
    // Watching together on or off (whoever opened the disc), and who may control the session: { everyone, users: [ids] }.
    setTogether: function (on) { return request(base, session + "/together", { on: !!on }, TIMEOUT_MS, undefined, "PUT"); },
    setControl: function (everyone, users) {
      return request(base, session + "/control", { everyone: !!everyone, users: users || [] }, TIMEOUT_MS, undefined, "PUT");
    },
    // The session's player page, which invites to it: opened on a phone or a computer, it joins the session.
    inviteUrl: function () { return base + "/player?session=" + session.split("/").pop(); },
    // The web page's phone remote for the session: it drives the TV without watching.
    remoteUrl: function () { return base + "/player?session=" + session.split("/").pop() + "&remote=1"; }
  };
})(window.Streamiso);
