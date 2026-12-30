// A person's page, as on the web page: their photo, name, birth and death, birthplace and biography, then the
// discs of the library they are in, with their role. A person in a disc's cast opens it; OK on a disc opens that
// disc's page, and Back from there returns here. Back here returns to the disc's page it was opened from.
(function (S) {
  "use strict";

  var opening = 0;          // counts the pages opened, so the answer of one closed meanwhile is dropped
  var onBack = null;

  function element(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  // "1940-04-25" -> "25 de abril de 1940" / "April 25, 1940"; as given when the engine cannot.
  function dateText(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
    if (!m) return iso || "";
    try {
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(S.language() === "pt-BR" ? "pt-BR" : "en-US",
        { day: "numeric", month: "long", year: "numeric" });
    } catch (e) {
      return iso;
    }
  }

  function initials(name) {
    var words = String(name || "").trim().split(/\s+/);
    return ((words[0] || "").charAt(0) + (words.length > 1 ? words[words.length - 1].charAt(0) : "")).toUpperCase();
  }

  function roleText(x) {
    if (x.kind === "director") return S.t("dp.director");
    if (x.kind === "creator") return S.t("dp.creator");
    return x.role || "";
  }

  // A disc they are in: its cover, its name and their role there.
  function card(d, role, onOpen) {
    var b = element("button", "card " + d.kind);
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("data-focusable", "");
    b.setAttribute("data-id", d.id);
    var cover = element("span", "cover");
    var img = document.createElement("img");
    img.decoding = "async"; // a row of pictures does not hold up the keys
    img.alt = "";
    img.src = S.api.coverUrl(d);
    if (d.cover_fill) img.className = "fill";
    cover.appendChild(img);
    S.marks(cover, d);
    b.appendChild(cover);
    b.appendChild(element("span", "card-title", d.title));
    b.appendChild(element("span", "card-resume", role));
    b.addEventListener("click", onOpen);
    return b;
  }

  function clear(name) {
    S.$("ps-name").textContent = name || "";
    S.$("ps-facts").textContent = "";
    S.$("ps-bio").textContent = "";
    S.$("ps-initials").textContent = initials(name);
    S.$("ps-img").hidden = true;
    S.$("ps-img").removeAttribute("src");
    S.$("ps-discs").innerHTML = "";
    S.$("ps-in").hidden = true;
  }

  function draw(p, id, back, again, top) {
    clear(p.name);
    if (p.photo) {
      var img = S.$("ps-img");
      img.onload = function () { img.hidden = false; };
      img.src = S.api.mediaUrl(p.photo);
    }
    var facts = [];
    if (p.birthday) facts.push(S.t("ps.born", { date: dateText(p.birthday) }));
    if (p.deathday) facts.push(S.t("ps.died", { date: dateText(p.deathday) }));
    if (p.place_of_birth) facts.push(p.place_of_birth);
    S.$("ps-facts").textContent = facts.join("  ·  ");
    S.$("ps-bio").textContent = p.biography || "";
    var grid = S.$("ps-discs");
    (p.discs || []).forEach(function (x) {
      var d = S.catalog.disc(x.id);
      if (!d) return;
      grid.appendChild(card(d, roleText(x), function () {
        opening++;
        var top = S.$("ps-scroll").scrollTop;
        S.discPage.openFrom(d, function () { show(id, back, x.id, top); });
      }));
    });
    S.$("ps-in").hidden = !grid.firstChild;
    var target = again && grid.querySelector('[data-id="' + String(again).replace(/["\\]/g, "\\$&") + '"]');
    if (target) S.$("ps-scroll").scrollTop = top;
    S.focus.setScope(S.$("person"), target || grid.firstChild || null);
  }

  // again: the disc whose card had the focus, when coming back to the page; top: how far down the page was.
  function show(id, back, again, top) {
    onBack = back;
    var mine = ++opening;
    S.show("person");
    S.$("ps-scroll").scrollTop = 0;
    clear("");
    S.focus.setScope(S.$("person"));
    S.api.person(id).then(function (p) {
      if (mine === opening) draw(p, id, back, again, top);
    }, function (err) {
      if (mine !== opening) return;
      if (err.status === 401 && S.api.loginEnded) { S.app.loginAgain(); return; }
      S.dialog.show({ title: S.t("ps.notLoaded"), text: S.errorText(err), buttons: [{ label: S.t("back"), action: function () { leave(); } }],
        onBack: function () { leave(); } });
    });
  }

  function leave() {
    opening++;
    if (onBack) onBack();
  }

  S.person = {
    open: function (id, back) { show(id, back); },
    // for the music pages, which look the same
    card: card,
    dateText: dateText,
    initials: initials,
    handleKey: function (name) {
      if (name === "back") leave();
      else if (name === "enter") S.focus.activate();
      else if (name === "left" || name === "right" || name === "down") S.focus.move(name);
      else if (name === "up" && !S.focus.move("up")) S.$("ps-scroll").scrollTop = 0;
    }
  };
})(window.Streamiso);
