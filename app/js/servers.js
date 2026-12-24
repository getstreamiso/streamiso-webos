// The servers screen: the servers this TV knows, each with whether it answers and who is logged in, and the
// StreamISO servers found on the network. OK on a server opens it (its library, or its login); a known one can
// be changed or removed. It is the first screen until a server is chosen, and "Switch server" in the library
// comes back here.
(function (S) {
  "use strict";

  var found = [];      // servers found on the network that the TV does not know yet
  var searched = false;

  function element(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function button(className, text, act) {
    var b = element("button", className, text);
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("data-focusable", "");
    if (act) b.setAttribute("data-act", act);
    return b;
  }
  function address(s) { return s.first.replace(/^http:\/\//, "") + (s.second ? "  ·  " + s.second.replace(/^http:\/\//, "") : ""); }

  // A known server's row: the server itself, then Edit and Remove.
  function knownRow(s) {
    var row = element("div", "server-row");
    var main = button("server", undefined, "open");
    main.setAttribute("data-id", s.id);
    main.appendChild(element("span", "server-name", s.name || "StreamISO"));
    main.appendChild(element("span", "server-address muted", address(s)));
    main.appendChild(element("span", "server-user muted", s.token && s.user ? S.t("srv.loggedIn", { name: s.user.name }) : S.t("srv.notLoggedIn")));
    var state = element("span", "server-state", S.t("srv.checking"));
    main.appendChild(state);
    row.appendChild(main);
    var edit = button("btn", S.t("srv.edit"), "edit");
    var remove = button("btn", S.t("srv.remove"), "remove");
    edit.setAttribute("data-id", s.id);
    remove.setAttribute("data-id", s.id);
    row.appendChild(edit);
    row.appendChild(remove);
    // Whether it answers now.
    S.api.probe(s, true).then(function () {
      state.textContent = S.t("srv.online");
      state.className = "server-state online";
    }, function (err) {
      state.textContent = S.t(err.kind === "network" ? "srv.offline" : "srv.notStreamiso");
      state.className = "server-state offline";
    });
    return row;
  }

  function foundRow(f) {
    var row = element("div", "server-row");
    var main = button("server found", undefined, "add-found");
    main.setAttribute("data-id", f.id);
    main.appendChild(element("span", "server-name", f.name));
    main.appendChild(element("span", "server-address muted", address(f)));
    main.appendChild(element("span", "server-user muted", S.t("srv.foundHint")));
    row.appendChild(main);
    return row;
  }

  function renderFound() {
    var known = {};
    S.api.servers().forEach(function (s) { known[s.id] = true; });
    var list = S.$("found-list");
    var keep = document.activeElement && list.contains(document.activeElement) ? document.activeElement.getAttribute("data-id") : null;
    list.innerHTML = "";
    found.filter(function (f) { return !known[f.id]; }).forEach(function (f) { list.appendChild(foundRow(f)); });
    S.$("found-title").hidden = !searched && !S.discovery.searching();
    var status = S.discovery.searching() ? S.t("srv.searching") : !searched ? "" : list.children.length ? "" : S.t("srv.noneFound");
    S.$("found-status").textContent = status;
    if (keep) {
      var again = list.querySelector("[data-id=\"" + keep.replace(/["\\]/g, "\\$&") + "\"]");
      if (again) S.focus.focus(again);
    }
  }

  function search() {
    found = [];
    searched = false;
    S.discovery.search(function (f) {
      found.push(f);
      renderFound();
    }, function (ran) {
      searched = true;
      renderFound();
      if (!ran) S.$("found-status").textContent = S.t("srv.noAddress");
    });
    renderFound();
  }

  function render(focusId) {
    var list = S.$("servers-list");
    list.innerHTML = "";
    var servers = S.api.servers();
    servers.forEach(function (s) { list.appendChild(knownRow(s)); });
    S.$("servers-none").hidden = servers.length > 0;
    renderFound();
    var target = focusId && list.querySelector("[data-id=\"" + focusId.replace(/["\\]/g, "\\$&") + "\"]");
    S.focus.setScope(S.$("servers"), target || list.querySelector(".server") || S.$("servers-add"));
  }

  function byId(id) { return S.api.servers().filter(function (s) { return s.id === id; })[0]; }

  function remove(s) {
    S.dialog.show({
      title: S.t("srv.removeTitle", { name: s.name || "StreamISO" }),
      text: S.t("srv.removeText"),
      buttons: [
        { label: S.t("srv.remove"), action: function () { S.api.remove(s.id).then(function () { S.servers.show(); }); } },
        { label: S.t("cancel"), action: function () {} }
      ],
      onBack: function () {}
    });
  }

  S.servers = {
    init: function () {
      S.$("servers").addEventListener("click", function (e) {
        var act = e.target.closest("[data-act]");
        if (!act) return;
        var name = act.getAttribute("data-act"), id = act.getAttribute("data-id");
        if (name === "open") S.app.connect(byId(id));
        else if (name === "edit") S.settings.show(byId(id));
        else if (name === "remove") remove(byId(id));
        else if (name === "add") S.settings.show(null);
        else if (name === "search") search();
        else if (name === "add-found") {
          var f = found.filter(function (x) { return x.id === id; })[0];
          if (f) S.app.connect(S.api.save({ id: f.id, name: f.name, first: f.first }, f.first));
        }
      });
    },
    show: function () {
      S.show("servers");
      var current = S.api.current();
      render(current && current.id);
      // The first time, or when no known server answers, the network is searched at once.
      if (!S.api.servers().length && !searched && !S.discovery.searching()) search();
    },
    // Back: the library of the server in use, if there is one to go back to.
    back: function () {
      S.discovery.stop();
      var current = S.api.current();
      if (current && current.token) S.catalog.show();
      else S.tv.exit();
    },
    handleKey: function (name) {
      if (name === "back") S.servers.back();
      else if (name === "enter") S.focus.activate();
      else if (name === "left" || name === "right" || name === "up" || name === "down") S.focus.move(name);
    }
  };
})(window.Streamiso);
