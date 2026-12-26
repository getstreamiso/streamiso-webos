// The StreamISO HTTP API, and the servers the app knows. See docs/API.md in the StreamISO repository.
//
// A server is { id, name, first, second, choice, token, user }: its id and name from GET /api/info, its address
// and a second one for the same server (such as its Tailscale address away from home), which of them to use
// ("auto" tries the first and, if it does not answer, the second), and the login (the token of
// POST /api/auth/token or Quick Connect, sent as "Authorization: Bearer"). The app talks to one at a time, the
// current one, which opens by itself the next time.
(function (S) {
  "use strict";

  var SERVERS_KEY = "streamiso.servers", CURRENT_KEY = "streamiso.current";
  var CHOICES = ["auto", "first", "second"];
  var TIMEOUT_MS = 10000;
  // Long enough for a server that is on, short enough not to keep the viewer waiting before the second address.
  var PROBE_MS = 4000;
  // The player session the TV plays in. StreamISO has one for now.
  var SESSION = "/api/sessions/main";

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
      id: String(s.id || s.first || ""), name: String(s.name || ""), first: String(s.first || ""), second: String(s.second || ""),
      choice: CHOICES.indexOf(s.choice) < 0 || (s.choice === "second" && !s.second) ? "auto" : s.choice,
      token: String(s.token || ""), user: s.user && s.user.name ? { name: String(s.user.name), admin: !!s.user.admin } : null
    };
  }

  var servers = [];
  try {
    servers = (JSON.parse(read(SERVERS_KEY) || "[]") || []).filter(function (s) { return s && s.first; }).map(clean);
  } catch (e) { servers = []; }
  var currentId = read(CURRENT_KEY);
  // Before there were accounts the app kept one address and an API key. Those go: the server wants a login now.
  ["streamiso.server", "streamiso.server2", "streamiso.key", "streamiso.serverChoice"].forEach(function (k) { write(k, ""); });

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
  function startAt(s) {
    base = !s ? "" : s.choice === "second" && s.second ? s.second : s.first;
  }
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

  // The addresses of a server to try, in order.
  function candidates(s) {
    if (s.choice === "first" || !s.second) return [s.first];
    if (s.choice === "second") return [s.second];
    return [s.first, s.second];
  }

  // Calls the first of a server's addresses that answers. An address that answers with an error (a wrong
  // login) is the right server, so the error is not a reason to try the next. Gives { at, data }.
  // lastMs: how long the last address may take to answer.
  function firstAnswer(s, path, token, lastMs) {
    var list = candidates(s);
    function attempt(i) {
      var last = i === list.length - 1;
      return request(list[i], path, undefined, last ? lastMs || TIMEOUT_MS : PROBE_MS, token).then(function (data) {
        return { at: list[i], data: data };
      }, function (err) {
        if (err.kind === "network" && !last) return attempt(i + 1);
        err.at = list[i];
        throw err;
      });
    }
    return attempt(0);
  }

  // The name the server lists this TV by, among the user's devices.
  function deviceName() {
    var model = S.tv.model();
    return "LG TV" + (model ? " " + model : "");
  }

  S.api = {
    normalize: normalize,
    choices: CHOICES,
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
    // at: the address that answered, which the app then talks to.
    // dropLogin: the address now leads to another server, so the old login is not its login.
    save: function (s, at) {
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
      if (s.id === currentId) base = at || s.first;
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
      return s.token ? request(s.first, "/api/auth/logout", {}, PROBE_MS, s.token).catch(function () {}) : Promise.resolve();
    },
    // Keeps a login of the current server: the answer of POST /api/auth/token or of Quick Connect.
    keepLogin: function (id, answer) {
      var s = find(id);
      if (!s) return;
      s.token = answer.token;
      s.user = answer.user ? { name: answer.user.name, admin: !!answer.user.admin } : null;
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
      return request(base || s.first, "/api/auth/logout", {}, PROBE_MS, token).catch(function () {});
    },

    // ---------------------------------------------------------------- before logging in
    // What a server says it is (any address, no login): { product, version, id, name, setup_needed, jellyfin_login }.
    info: function (at, timeoutMs) {
      return request(at, "/api/info", undefined, timeoutMs, "").then(function (data) {
        if (data.product !== "StreamISO") throw new ApiError("http", "Not a StreamISO server", 0, "not_streamiso");
        return data;
      });
    },
    // The same, from the first of a server's addresses that answers: { at, data }. quick: a few seconds
    // only, for a glance (the servers screen) rather than to connect.
    probe: function (s, quick) {
      return firstAnswer(clean(s), "/api/info", "", quick ? PROBE_MS : 0).then(function (r) {
        if (r.data.product !== "StreamISO") throw new ApiError("http", "Not a StreamISO server", 0, "not_streamiso");
        return r;
      });
    },
    login: function (at, name, password) {
      return request(at, "/api/auth/token", { username: name, password: password, device: deviceName() }, TIMEOUT_MS, "");
    },
    quickConnect: function (at) { return request(at, "/api/quickconnect", { device: deviceName() }, TIMEOUT_MS, ""); },
    quickConnectPoll: function (at, secret) {
      return request(at, "/api/quickconnect/" + encodeURIComponent(secret), undefined, TIMEOUT_MS, "");
    },

    // ---------------------------------------------------------------- the library and the player
    // Reads the library from the current server's first address that answers, which becomes the one the app talks to.
    discs: function () {
      var s = current();
      if (!s) return Promise.reject(new ApiError("http", "No server", 0, "no_server"));
      return firstAnswer(s, "/api/discs").then(function (r) {
        base = r.at;
        if (r.data.media_token) mediaToken = r.data.media_token;
        return r.data;
      }, function (err) {
        base = err.at || base;
        throw err;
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
    // The menu, audio and subtitle languages a DVD opens with, for this account: { menu, audio, subtitles }, each
    // a code, "" for the default, and subtitles may be "off".
    setLangs: function (id, langs) { return request(base, "/api/disc/" + encodeURIComponent(id) + "/langs", langs, TIMEOUT_MS, undefined, "PUT"); },
    setWatched: function (id, on) { return request(base, "/api/disc/" + encodeURIComponent(id) + "/watched", { watched: !!on }); },
    setFavorite: function (id, on) { return request(base, "/api/disc/" + encodeURIComponent(id) + "/favorite", { favorite: !!on }); },
    // start: { title, chapter } opens a DVD there (from 1) instead of where it was left.
    play: function (id, resume, start) {
      var body = { resume: !!resume && !start };
      if (start && start.title) {
        body.title = start.title;
        if (start.chapter) body.chapter = start.chapter;
      }
      return request(base, SESSION + "/play/" + encodeURIComponent(id), body);
    },
    // What is open in the session: the stream's address, the disc and, for a CD, its tracks.
    player: function () { return request(base, SESSION).then(function (data) { return data.player || {}; }); },
    status: function () { return request(base, SESSION + "/status"); },
    stop: function () { return request(base, SESSION + "/stop", {}); },
    // Best effort, for when the app is closing and cannot wait for an answer. An engine without keepalive (webOS
    // before 5) sends it synchronously instead, so the request still leaves before the page goes.
    stopBeacon: function () {
      var s = current();
      if (!s || !base) return;
      var url = base + SESSION + "/stop", auth = "Bearer " + s.token;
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
      return request(base, SESSION + "/hls", {}, 20000).then(function (data) { return S.api.mediaUrl(data.url); });
    },
    cmd: function (action, value) {
      var body = { action: action };
      if (value !== undefined) body.value = value;
      return request(base, SESSION + "/command", body);
    }
  };
})(window.Streamiso);
