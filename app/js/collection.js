// The collections, as on the web page: several films of a story ("Harry Potter", as TMDB says) or discs put together
// in the editor. The library shows each as a wide card above everything else, over a picture of one of its films,
// with the covers of the first ones; OK opens its page, with its films in the order they came out.
(function (S) {
  "use strict";

  var onBack = null;

  function element(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  // The name without the word TMDB ends it with ("Jurassic Park: Coleção"); one named in the editor as it is.
  function nameOf(c) {
    if (c.key.indexOf("tmdb:") !== 0) return c.name;
    return c.name.replace(/[\s:\-\u2013(\[]+(?:the\s+)?(?:cole[c\u00e7][a\u00e3]o|colecci[o\u00f3]n|collection)[)\]]?$/i, "").trim() || c.name;
  }

  // The film (or the season) a disc is of: the discs of one film count once.
  function filmOf(d) {
    var g = S.catalog.groupOf(d);
    return g ? g.key : d.id;
  }

  // The first disc of each film.
  function filmsOf(discs) {
    var seen = {};
    return discs.filter(function (d) {
      var k = filmOf(d);
      return seen[k] ? false : (seen[k] = true);
    });
  }

  // The collections with two films or more among the discs, by name. The discs of one film alone are none, unless
  // the collection was named in the editor.
  function of(discs) {
    var by = {};
    discs.forEach(function (d) {
      if (!d.collection) return;
      var k = d.collection.key;
      if (!by[k]) by[k] = { key: k, name: nameOf(d.collection), discs: [] };
      by[k].discs.push(d);
    });
    return Object.keys(by).map(function (k) { return by[k]; }).filter(function (c) {
      c.discs = S.catalog.inOrder(c.discs);
      c.films = filmsOf(c.discs);
      return c.films.length > 1 || (c.discs.length > 1 && c.key.indexOf("tmdb:") !== 0);
    }).sort(function (a, b) { return a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });
  }

  // "1993–2001 · 3 films" (discs, when it holds more than films), and how many were watched.
  function textOf(c) {
    var parts = [];
    var years = c.discs.map(function (d) { return Number(d.year) || 0; }).filter(function (y) { return y > 0; });
    var lo = Math.min.apply(null, years), hi = Math.max.apply(null, years);
    if (years.length) parts.push(lo === hi ? String(lo) : lo + "\u2013" + hi);
    var onlyFilms = c.films.length > 1 && c.discs.every(function (d) {
      var s = S.catalog.seasonOf(d);
      return d.kind !== "cd" && !(s && s.season !== null);
    });
    parts.push(onlyFilms ? S.t("cat.films", { n: c.films.length }) : S.t("cat.discs", { n: c.discs.length }));
    var seen = c.discs.filter(function (d) { return d.watched; }).length;
    if (seen) parts.push(S.t("cat.seenOf", { n: seen, total: c.discs.length }));
    return parts.join(" \u00b7 ");
  }

  function backdropOf(c) {
    var d = c.discs.filter(function (x) { return x.backdrop; })[0];
    return d ? S.api.mediaUrl(d.backdrop) : "";
  }

  // The pictures come as the card nears the screen (catalog.js, img[data-src]).
  function picture(className, url) {
    var img = element("img", className);
    img.alt = "";
    img.setAttribute("data-src", url);
    return img;
  }

  function card(c, onOpen) {
    var b = element("button", "coll");
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("data-focusable", "");
    b.setAttribute("data-group", "collection:" + c.key);
    var backdrop = backdropOf(c);
    b.appendChild(picture("coll-bg" + (backdrop ? "" : " dim"), backdrop || S.api.coverUrl(c.films[0])));
    b.appendChild(element("span", "coll-shade"));
    // all of it watched, as a season's card says; some of it, in the words under its name
    if (c.discs.every(function (d) { return d.watched; })) {
      b.appendChild(element("span", "seen", S.t(c.discs.every(function (d) { return d.kind === "cd"; }) ? "cat.listened" : "cat.watched")));
    }
    var text = element("span", "coll-text");
    text.appendChild(element("span", "coll-name", c.name));
    text.appendChild(element("span", "coll-sub", textOf(c)));
    b.appendChild(text);
    var covers = element("span", "coll-covers");
    c.films.slice(0, 3).forEach(function (d) { covers.appendChild(picture(d.kind === "cd" ? "cd" : "", S.api.coverUrl(d))); });
    b.appendChild(covers);
    b.addEventListener("click", onOpen);
    return b;
  }

  // again: the disc whose card had the focus, when coming back to the page; top: how far down the page was.
  function show(key, back, again, top) {
    var c = of(S.catalog.discs()).filter(function (x) { return x.key === key; })[0];
    if (!c) { back(); return; }
    onBack = back;
    S.show("collection");
    S.$("cp-scroll").scrollTop = 0;
    var backdrop = backdropOf(c);
    S.$("cp-art").style.backgroundImage = backdrop ? "url(" + JSON.stringify(backdrop) + ")" : "none";
    S.$("cp-name").textContent = c.name;
    S.$("cp-facts").textContent = textOf(c);
    var grid = S.$("cp-discs");
    grid.innerHTML = "";
    c.discs.forEach(function (d) {
      var number = [d.season ? "S" + d.season : "", d.disc ? "D" + d.disc : ""].join(" ").trim();
      var under = [d.year ? String(d.year) : "", number];  // watched, in progress: on the cover
      grid.appendChild(S.person.card(d, under.filter(function (x) { return x; }).join(" \u00b7 "), function () {
        var at = S.$("cp-scroll").scrollTop;
        S.discPage.openFrom(d, function () { show(key, back, d.id, at); });
      }));
    });
    var target = again && grid.querySelector('[data-id="' + String(again).replace(/["\\]/g, "\\$&") + '"]');
    if (target) S.$("cp-scroll").scrollTop = top;
    S.focus.setScope(S.$("collection"), target || grid.firstChild);
  }

  S.collection = {
    of: of,
    nameOf: nameOf,
    card: card,
    open: function (key, back) { show(key, back); },
    handleKey: function (name) {
      if (name === "back") onBack();
      else if (name === "enter") S.focus.activate();
      else if (name === "left" || name === "right" || name === "down") S.focus.move(name);
      else if (name === "up" && !S.focus.move("up")) S.$("cp-scroll").scrollTop = 0;
    }
  };
})(window.Streamiso);
