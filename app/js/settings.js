// The form for a server: its address, with how this TV plays the video and what it can do beside it. Saving checks
// that a StreamISO server answers there.
(function (S) {
  "use strict";

  var editing = null;  // the server being changed, or null for a new one
  var message;

  var PREFERENCES = ["auto", "plain", "webrtc"];

  function input(id) { return S.$(id); }

  function routeName(mode) { return S.t(mode === "iframe" ? "diag.iframe" : mode === "plain" ? "diag.plain" : "diag.none"); }

  function diagnostics() {
    var mode = S.stream.mode();
    var rows = [
      ["diag.version", S.version],
      ["diag.engine", navigator.userAgent],
      ["diag.webrtc", S.t(typeof window.RTCPeerConnection === "function" ? "diag.webrtcYes" : "diag.webrtcNo")],
      ["diag.route", routeName(mode)],
      ["diag.address", S.tv.localAddress() || S.t("diag.unknown")],
      ["diag.server", S.api.server() || S.t("diag.noServer")],
      ["diag.screen", S.t("diag.screenText", { w: window.innerWidth, h: window.innerHeight, sw: screen.width, sh: screen.height,
        ratio: window.devicePixelRatio, scale: document.documentElement.style.zoom || "1" })]
    ];
    var labels = rows.map(function (r) { return S.t(r[0]); });
    var width = Math.max.apply(null, labels.map(function (l) { return l.length; })) + 2;
    return rows.map(function (r, i) { return labels[i] + new Array(width - labels[i].length + 1).join(" ") + r[1]; }).join("\n");
  }

  function showChoices() {
    var preference = S.stream.preference();
    // The route Automatic picked shows under About this TV.
    S.$("settings-video").textContent = S.t("set.videoChoice", { choice: S.t("video." + preference) });
    S.$("settings-diag").textContent = diagnostics();
  }

  // How this TV plays the video, for every server: Automatic, Plain video, WebRTC.
  function nextVideoChoice() {
    var at = PREFERENCES.indexOf(S.stream.preference());
    S.stream.setPreference(PREFERENCES[(at + 1) % PREFERENCES.length]);
    showChoices();
  }

  function fail(text) {
    message.className = "message";
    message.textContent = text;
  }

  // Checks that a StreamISO server answers at the address, then saves it.
  function save() {
    var address = S.api.normalize(input("server-input").value);
    if (!address) return fail(S.t("set.badAddress"));
    message.className = "message ok";
    message.textContent = S.t("set.connecting", { server: address });
    var server = { address: address };
    S.api.probe(server).then(function (data) {
      message.textContent = "";
      server.id = data.id || address;
      server.name = data.name;
      if (editing) {
        server.previousId = editing.id;
        // Another server at the same address: the old login is not its login.
        server.dropLogin = server.id !== editing.id;
      }
      S.app.connect(S.api.save(server));
    }, function (err) {
      if (err.kind === "network") fail(S.t("set.noAnswer", { server: address }));
      else if (err.code === "not_streamiso") fail(S.t("set.notStreamiso", { server: address }));
      else fail(S.t("set.error", { error: S.errorText(err) }));
    });
  }

  S.settings = {
    init: function () {
      message = S.$("settings-message");
      S.fields.init(S.$("settings"), showChoices);
      S.$("settings").addEventListener("click", function (e) {
        var act = e.target.closest("[data-act]");
        if (!act) return;
        var name = act.getAttribute("data-act");
        if (name === "save") save();
        else if (name === "video") nextVideoChoice();
        else if (name === "cancel") S.settings.back();
      });
    },
    // server: the one to change, or nothing to add one.
    show: function (server) {
      editing = server || null;
      input("server-input").value = editing ? editing.address.replace(/^http:\/\//, "") : "";
      message.textContent = "";
      showChoices();
      S.$("settings-title").textContent = editing ? S.t("set.edit", { name: editing.name || "StreamISO" }) : S.t("set.add");
      S.show("settings");
      S.focus.setScope(S.$("settings"), editing ? S.$("settings-save") : S.$("server-field"));
    },
    back: function () { S.servers.show(); },
    handleKey: function (name) {
      if (name === "back") S.settings.back();
      else if (name === "enter") S.focus.activate();
      else if (name === "left" || name === "right" || name === "up" || name === "down") S.focus.move(name);
    }
  };
})(window.Streamiso);
