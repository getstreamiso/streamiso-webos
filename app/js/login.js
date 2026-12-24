// Logging in to a server. Typing a password with a remote is slow, so the screen shows a Quick Connect code at
// once: typed in StreamISO on a phone or a computer (Account, Quick Connect), it logs the TV in as that person.
// The name and password are there too. A code lasts 5 minutes; a new one replaces it by itself.
(function (S) {
  "use strict";

  var config = { pollMs: 3000 };
  var server = null;   // the server logging in to
  var at = "";         // its address that answered
  var qc = null;       // the code being shown: { secret, timer }
  var busy = false;
  var message;

  function fail(text) {
    message.className = "message";
    message.textContent = text;
  }

  function stopCode() {
    if (qc) clearTimeout(qc.timer);
    qc = null;
    // A code nobody waits for any more must not stay on screen.
    S.$("qc-code").textContent = "";
    S.$("qc-link").textContent = "";
    S.$("qc-status").textContent = "";
  }

  // Gets a code and asks every few seconds whether someone typed it.
  function newCode() {
    stopCode();
    var mine = qc = { secret: "", timer: 0 };
    S.$("qc-code").textContent = "· · ·";
    S.$("qc-status").textContent = "";
    S.api.quickConnect(at).then(function (answer) {
      if (mine !== qc) return;
      mine.secret = answer.secret;
      var code = String(answer.code);
      S.$("qc-code").textContent = code.slice(0, 3) + " " + code.slice(3);
      S.$("qc-link").textContent = S.t("login.qcLink", { url: at + "/account?code=" + code });
      S.$("qc-status").textContent = S.t("login.qcWaiting");
      mine.timer = setTimeout(poll, config.pollMs);
    }, function (err) {
      if (mine !== qc) return;
      S.$("qc-code").textContent = "";
      S.$("qc-status").textContent = S.errorText(err) || S.t("login.noAnswer", { server: at });
      mine.timer = setTimeout(newCode, config.pollMs * 5);
    });
  }

  function poll() {
    var mine = qc;
    if (!mine) return;
    S.api.quickConnectPoll(at, mine.secret).then(function (answer) {
      if (mine !== qc) return;
      if (answer.authorized) { stopCode(); done(answer); }
      else mine.timer = setTimeout(poll, config.pollMs);
    }, function (err) {
      if (mine !== qc) return;
      // Expired: another code. No answer: try again a little later.
      if (err.code === "no_such_request") newCode();
      else mine.timer = setTimeout(poll, config.pollMs);
    });
  }

  function passwordLogin() {
    if (busy) return;
    var name = S.fields.value("name-input"), password = S.$("password-input").value;
    if (!name || !password) { fail(S.t("login.fillIn")); return; }
    busy = true;
    message.className = "message ok";
    message.textContent = S.t("login.loggingIn");
    S.api.login(at, name, password).then(function (answer) {
      busy = false;
      S.$("password-input").value = "";
      stopCode();
      done(answer);
    }, function (err) {
      busy = false;
      fail(err.kind === "network" ? S.t("login.noAnswer", { server: at }) : S.errorText(err));
    });
  }

  function done(answer) {
    message.textContent = "";
    S.api.keepLogin(server.id, answer);
    S.catalog.show();
  }

  S.login = {
    config: config,
    init: function () {
      message = S.$("login-message");
      S.fields.init(S.$("login"));
      S.$("login").addEventListener("click", function (e) {
        var act = e.target.closest("[data-act]");
        if (!act) return;
        var name = act.getAttribute("data-act");
        if (name === "login") passwordLogin();
        else if (name === "cancel") S.login.back();
      });
    },
    // Shows the login of a server whose address answered (at), with what GET /api/info said about it.
    show: function (s, address, info) {
      server = s;
      at = address;
      busy = false;
      message.textContent = "";
      S.$("login-title").textContent = S.t("login.title", { name: s.name || "StreamISO" });
      S.$("login-address").textContent = at.replace(/^http:\/\//, "");
      S.$("name-input").value = s.user ? s.user.name : "";
      S.$("password-input").value = "";
      S.$("login-jellyfin").hidden = !(info && info.jellyfin_login);
      var setup = !!(info && info.setup_needed);
      S.$("login-setup").hidden = !setup;
      S.$("login-setup").textContent = setup ? S.t("login.setup", { server: at }) : "";
      S.$("login-forms").hidden = setup;
      S.show("login");
      if (setup) {
        stopCode();
        S.focus.setScope(S.$("login"), S.$("login-back"));
      } else {
        newCode();
        S.focus.setScope(S.$("login"), S.$("name-field"));
      }
    },
    back: function () {
      stopCode();
      S.servers.show();
    },
    leave: stopCode,
    handleKey: function (name) {
      if (name === "back") S.login.back();
      else if (name === "enter") S.focus.activate();
      else if (name === "left" || name === "right" || name === "up" || name === "down") S.focus.move(name);
    }
  };
})(window.Streamiso);
