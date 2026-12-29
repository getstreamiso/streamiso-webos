// The focus manager. One "scope" (a screen, a dialog, the player's bar) is active at a time. The focus stays
// on a [data-focusable] inside it, moves by screen position, and comes back if anything takes it away.
(function (S) {
  "use strict";

  var scope = null;
  var last = null;
  var locked = false;  // a text field is being edited, so its keys belong to the on-screen keyboard
  var MARGIN = 40;

  function isVisible(el) {
    var rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function candidates() {
    if (!scope) return [];
    var list = scope.hasAttribute("data-focusable") ? [scope] : [];
    return list.concat(Array.prototype.slice.call(scope.querySelectorAll("[data-focusable]")).filter(isVisible));
  }

  // Whether the focus is where it should be, asking only about the element that has it: measuring everything that
  // could have it, hundreds of cards in a library, takes a TV tens of milliseconds.
  function inPlace(el) {
    return !!el && (el === scope || (scope.contains(el) && el.hasAttribute("data-focusable") && isVisible(el)));
  }

  // What the focus may go to from an element. From a card of a big grid (.grid), only the cards around it in its own
  // grid and the ones at both ends of the others are asked where they are: a row holds 7, so the next row always is
  // among them, and the cost of a key does not grow with the library.
  var NEAR = 16;
  function near(current) {
    var all = scope ? Array.prototype.slice.call(scope.querySelectorAll("[data-focusable]")) : [];
    var home = current.parentNode;
    if (!home || !home.classList || !home.classList.contains("grid")) return all.filter(function (el) { return el !== current; });
    var out = [];
    for (var start = 0, end; start < all.length; start = end) {
      var parent = all[start].parentNode;
      for (end = start + 1; end < all.length && all[end].parentNode === parent; end++) { /* the ones side by side */ }
      var at = parent === home ? all.indexOf(current) : -1;
      for (var i = start; i < end; i++) {
        if (i === at) continue;
        if (!parent.classList.contains("grid") || (at < 0 ? i < start + NEAR || i >= end - NEAR : Math.abs(i - at) <= NEAR)) out.push(all[i]);
      }
    }
    return out;
  }

  // Picks the best rectangle in a direction, or -1. Up and Down go to the nearest row, however few things it has, and
  // in it to the one most in line. Things line up by where they start, as a row is read: under something wide (a
  // collection, a text field) comes the first thing below it, not the one below its middle.
  function pick(from, rects, direction) {
    var vertical = direction === "up" || direction === "down";
    var gaps = rects.map(function (r) {
      return direction === "down" ? r.top - from.bottom : direction === "up" ? from.top - r.bottom
        : direction === "right" ? r.left - from.right : from.left - r.right;
    });
    var overlap = function (r) {
      return vertical ? Math.min(from.right, r.right) - Math.max(from.left, r.left)
        : Math.min(from.bottom, r.bottom) - Math.max(from.top, r.top);
    };
    var nearest = -1;
    var inWay = rects.map(function (r, i) {
      // Rectangles may overlap a little, so a small negative gap still counts as "in that direction".
      // Left and Right never leave the row, so the end of a row is the end of the movement.
      var ok = gaps[i] >= -8 && (vertical || overlap(r) > 0);
      if (ok && (nearest < 0 || gaps[i] < gaps[nearest])) nearest = i;
      return ok;
    });
    var best = -1, bestScore = Infinity;
    rects.forEach(function (r, i) {
      if (!inWay[i]) return;
      // the nearest row: what is beside the nearest thing
      if (vertical && (r.top >= rects[nearest].bottom || r.bottom <= rects[nearest].top)) return;
      var offset = vertical ? Math.abs(r.left - from.left) : Math.abs((r.top + r.bottom) - (from.top + from.bottom)) / 2;
      var score = Math.max(gaps[i], 0) * 4 + offset + (overlap(r) > 0 ? 0 : 2000);
      if (score < bestScore) { bestScore = score; best = i; }
    });
    return best;
  }

  function scrollBox(el) {
    var box = el.parentElement;
    while (box && !box.hasAttribute("data-scroll")) box = box.parentElement;
    return box;
  }

  // Scrolls a row of a disc's page, or the library's tabs ([data-hscroll]), sideways just enough to show the element.
  function revealAcross(el) {
    var row = el.parentElement;
    while (row && !row.hasAttribute("data-hscroll")) row = row.parentElement;
    if (!row) return;
    var r = el.getBoundingClientRect();
    var b = row.getBoundingClientRect();
    if (r.left < b.left + MARGIN) row.scrollLeft -= b.left + MARGIN - r.left;
    else if (r.right > b.right - MARGIN) row.scrollLeft += r.right - (b.right - MARGIN);
  }

  // Scrolls the nearest [data-scroll] box just enough to show the element, with the section title above the
  // first row when there is one.
  function reveal(el) {
    revealAcross(el);
    var box = scrollBox(el);
    if (!box) return;
    var r = el.getBoundingClientRect();
    var b = box.getBoundingClientRect();
    if (r.top < b.top + MARGIN) box.scrollTop -= b.top + MARGIN - r.top;
    else if (r.bottom > b.bottom - MARGIN) box.scrollTop += r.bottom - (b.bottom - MARGIN);
    var section = el.parentElement && el.parentElement.previousElementSibling;
    if (section && section.classList.contains("section-title") && el.parentElement.firstElementChild === el) {
      var top = section.getBoundingClientRect().top;
      if (top < b.top) box.scrollTop -= b.top - top;
    }
  }

  function place(el) {
    last = el;
    el.focus({ preventScroll: true });
    reveal(el);
  }

  // Brings the focus back if it left the scope, for example into the video's iframe.
  function ensure() {
    if (locked || !scope) return;
    var active = document.activeElement;
    if (inPlace(active)) return;
    var list = candidates();
    if (active && active.tagName === "IFRAME") active.blur();
    try { window.focus(); } catch (e) { /* fine */ }
    var target = last && list.indexOf(last) >= 0 ? last : list[0];
    if (target) place(target);
  }

  S.focus = {
    pick: pick,
    reveal: reveal,
    ensure: ensure,
    // Makes a scope active, focusing target if given, otherwise the first thing in it.
    setScope: function (el, target) {
      scope = el;
      last = null;
      if (target) place(target);
      else ensure();
    },
    scope: function () { return scope; },
    state: function () { return { scope: scope, active: last }; },
    restore: function (state) {
      scope = state.scope;
      last = state.active;
      ensure();
    },
    focus: function (el) { if (scope && inPlace(el)) place(el); },
    // Returns true if the focus moved.
    move: function (direction) {
      ensure();
      var current = document.activeElement;
      var vertical = direction === "up" || direction === "down";
      // A column beside the rows ([data-side], the letters) is no part of them: only Left and Right go into it.
      var sides = vertical && scope ? Array.prototype.slice.call(scope.querySelectorAll("[data-side]")) : [];
      var others = [];  // each measured once
      near(current).forEach(function (el) {
        if (sides.some(function (side) { return side.contains(el) && !side.contains(current); })) return;
        var r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) others.push({ el: el, rect: r });
      });
      var from = current.getBoundingClientRect();
      var choose = function (list) { return pick(from, list.map(function (o) { return o.rect; }), direction); };
      // Up and Down go through all of a scrolled box before leaving it: a section scrolled out of sight is farther
      // on the screen than the bar above the box, which stays in place.
      var box = vertical ? scrollBox(current) : null;
      if (box) {
        var inside = others.filter(function (o) { return box.contains(o.el); });
        var next = choose(inside);
        if (next >= 0) { place(inside[next].el); return true; }
      }
      var index = choose(others);
      if (index < 0) return false;
      place(others[index].el);
      return true;
    },
    activate: function () {
      ensure();
      if (document.activeElement) document.activeElement.click();
    },
    lock: function (on) { locked = on; },
    isLocked: function () { return locked; },
    // The video's page asks for the focus again and again as it starts. Taking it back whenever the app's
    // window loses it, plus a slow check for anything that slips through, keeps the keys with the app.
    guard: function () {
      window.addEventListener("blur", function () { setTimeout(ensure, 0); });
      setInterval(ensure, 500);
    }
  };
})(window.Streamiso);
