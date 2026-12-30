// The player. The same keys do different things depending on what is on screen:
//   DVD starting:    the bar stays closed, so nothing covers the disc's own menu. Back or Info open it.
//   DVD, bar closed: Left and Right always go to the disc through the API. Up, Down and OK go to it in a menu,
//                    and open the bar during a film. During a film Back is Return, the Menu key of a DVD remote:
//                    back to the menu of what is playing. In a menu Back opens the bar (a remote without an Info
//                    key has no other way to it there), and Info always does.
//   DVD, bar open:   arrows move between the buttons. Back closes it, and so do a few seconds without a key.
//   Blu-ray:         as a DVD always in a menu: all arrows and OK go to the disc, Back or Info open the bar, and
//                    the bar's Disc menu opens the disc's pop-up menu over the film.
//   CD:              there is no video menu, so arrows move through the track list and the buttons.
//                    Back leaves the player.
// Media keys work everywhere in the player. The focus never goes into the stream.
(function (S) {
  "use strict";

  var config = { bdOpeningMs: 60000, readyTimeoutMs: 25000, barHideMs: 6000, pollMs: 1000, groupMs: 1000, osdMs: 2500, idleGraceMs: 5000, startRetries: 20, soundCheckMs: 2000, scrubCommitMs: 600, navWindowMs: 5000 };
  var ARROWS = { left: 1, right: 1, up: 1, down: 1 };
  // The color keys send these reactions of the server's list: ❤️ 😂 👏 🔥
  var COLORS = { red: 0, green: 1, yellow: 4, blue: 5 };
  var COLOR_ORDER = ["red", "green", "yellow", "blue"];
  var CHAT_LINES = 4, CHAT_MS = 8000, FLOAT_MS = 3200;
  var SCRUB_RUN_MS = 700;
  var STATUS_SETTLE_MS = 300;
  var MENU_MAX_SECONDS = 300;
  // More drops than this within the window, and the player stops reconnecting by itself.
  var MAX_RECONNECTS = 3;
  var RECONNECT_WINDOW_MS = 5 * 60 * 1000;
  // The same icons as StreamISO's web player.
  var ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
  var session = null;
  var onExit = null;
  var S$ = S.$;

  function osd(text) {
    var el = S$("osd");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(osd.timer);
    osd.timer = setTimeout(function () { el.hidden = true; }, config.osdMs);
  }

  function cmd(action, value) {
    if (session) session.lastCmd = Date.now();
    return S.api.cmd(action, value).catch(function (err) {
      if (err.status === 503) osd(S.t("pl.notReady"));
      else if (err.status !== 409) osd(err.kind === "network" ? S.t("pl.noAnswer") : S.errorText(err));
      throw err;
    });
  }
  // Whether the TV does not control the session (watching together), so its buttons are off; refused() says it.
  function locked() { return !!(session && session.group && !session.group.can_control); }
  function refused() {
    if (locked()) osd(S.t("err.not_in_control"));
    return locked();
  }
  function fire(action, value) { cmd(action, value).catch(function () { /* already shown */ }); }

  // Up, Down and OK open the bar during a film, but a disc's menu needs them. On real discs a menu reports title 0
  // and a duration of seconds to a few minutes, so a short title counts as a menu, as it does for StreamISO's
  // resume. A menu may still look like a film, so these keys also stay with the disc right after using it.
  // When the status goes from a menu to a film, the disc's own keys took it there, and the film needs the bar:
  // the keys come back at once instead of after navWindowMs. A menu that looks like a film never makes that move,
  // so it keeps the window.
  // A Blu-ray counts as always in a menu: the background of its menu is a long video, so the length says
  // nothing, and its pop-up menu shows over the film. Back or Info open the bar, where Disc menu opens the pop-up.
  // Opened at a title (a film, an episode, a chapter or where it was left), a Blu-ray plays without its menus: its
  // status lists none, and the keys are the film's.
  function noMenus() {
    var st = session.status;
    return !!(session.bluray && st && st.menus && !st.menus.length);
  }
  function inMenu() {
    if (noMenus()) return false;
    if (session.bluray) return true;
    var st = session.status;
    return !st || !st.length || st.title === 0 || st.length < MENU_MAX_SECONDS;
  }
  function keysGoToDisc() {
    return inMenu() || Date.now() - session.lastNav < config.navWindowMs;
  }
  // Return: the Root menu of the part of the disc that is playing, where the disc's author sends the Menu key of
  // a DVD remote, often the menu the film or extra was started from.
  function sendReturn() {
    if (refused()) return;
    session.lastNav = Date.now();  // the menu it opens needs Up and Down
    fire("return");
    osd(S.t("pl.return"));
  }
  function sendNav(value) {
    if (refused()) return;
    session.lastNav = Date.now();
    fire("nav", value);
  }

  // Skip opening and Skip credits (the status's "skip"): the part that can be skipped at this point of the title,
  // or "". While it shows, OK skips it, as the button of StreamISO's web player; the bar keeps its keys.
  function skipNow() {
    var st = session.status;
    if (!st || !st.skip || session.kind === "cd" || inMenu()) return "";
    if (locked()) return "";
    var t = st.time || 0, intro = st.skip.intro, credits = st.skip.credits;
    if (intro && t >= intro[0] && t < intro[1] - 2) return "intro";
    if (credits && t >= credits && (!st.length || t < st.length - 2)) return "credits";
    return "";
  }
  function skipPart(part) {
    var next = part === "credits" && session.status.skip.next;
    osd(S.t(part === "intro" ? "pl.skippingIntro" : next ? "pl.skipCreditsNext" : "pl.skippingCredits"));
    session.status.skip = null;  // gone at once: the next status says what is left
    renderSkip();
    fire("skip", part);
  }
  function renderSkip() {
    var part = session.barOpen ? "" : skipNow();
    S$("skip").hidden = !part;
    if (part) {
      put("skip-label", S.t(part === "intro" ? "pl.skipIntro" : session.status.skip.next ? "pl.skipCreditsNext" : "pl.skipCredits"));
    }
  }

  // ------------------------------------------------------------- the bar (DVD)
  function bumpBar() {
    clearTimeout(session.barTimer);
    if (session.kind === "cd" || session.panel) return;
    session.barTimer = setTimeout(closeBar, config.barHideMs);
  }
  function openBar() {
    session.barOpen = true;
    S$("bar").hidden = false;
    renderStatus();
    S.focus.setScope(S$("bar"), S$("btn-toggle"));
    bumpBar();
  }
  function closeBar() {
    if (!session) return;
    clearTimeout(session.barTimer);
    commitScrub();
    closePop();
    if (session.panel) { session.panel = false; S$("together").hidden = true; }
    session.barOpen = false;
    S$("bar").hidden = true;
    S.focus.setScope(S$("sink"));
    renderSkip();
  }

  function closePop() {
    if (!session.pop) return;
    session.pop = null;
    S$("pop").hidden = true;
    S.focus.setScope(S$("bar"), session.popButton);
  }
  function openPop(button, title, items, action) {
    if (refused()) return;
    if (!items || !items.length) { osd(S.t("pl.noneOnDisc", { what: title })); return; }
    var list = S$("pop-list");
    list.innerHTML = "";
    items.forEach(function (item) {
      var b = document.createElement("button");
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("data-focusable", "");
      var name = item.id === -1 ? S.t("pl.off") : item.name;
      b.textContent = name;
      b.addEventListener("click", function () {
        fire(action, item.id);
        osd(title + ": " + name);
        closePop();
      });
      list.appendChild(b);
    });
    S$("pop-title").textContent = title;
    session.pop = true;
    session.popButton = button;
    S$("pop").hidden = false;
    S.focus.setScope(S$("pop"));
  }

  // ---------------------------------------------------------------- the actions
  function seekBy(seconds) {
    if (refused()) return;
    var st = session.status;
    if (!st || !st.length) { osd(S.t("pl.notHere")); return; }
    var target = Math.max(0, Math.min(st.length, (st.time || 0) + seconds));
    st.time = target;
    renderStatus();
    osd((seconds > 0 ? "+" : "−") + Math.abs(seconds) + " s   " + S.formatTime(target));
    fire("seek", Math.floor(target));
  }

  // The progress line: each press moves a preview, and the jump happens when the presses stop. Holding the
  // key moves faster, because a film is too long to cross in steps of 10 seconds.
  function scrub(direction) {
    if (refused()) return;
    var st = session.status;
    if (!st || !st.length) { osd(S.t("pl.notHere")); return; }
    var now = Date.now();
    var run = session.scrub;
    if (!run) run = session.scrub = { target: st.time || 0, presses: 0, last: 0 };
    run.presses = now - run.last < SCRUB_RUN_MS ? run.presses + 1 : 1;
    run.last = now;
    var size = run.presses > 12 ? 60 : run.presses > 4 ? 30 : 10;
    run.target = Math.max(0, Math.min(st.length - 1, run.target + direction * size));
    renderStatus();
    clearTimeout(session.scrubTimer);
    session.scrubTimer = setTimeout(commitScrub, config.scrubCommitMs);
  }
  function commitScrub() {
    if (!session || !session.scrub) return;
    clearTimeout(session.scrubTimer);
    var target = Math.floor(session.scrub.target);
    session.scrub = null;
    if (session.status) session.status.time = target;
    renderStatus();
    osd(S.formatTime(target));
    fire("seek", target);
  }
  function toggle() {
    if (refused()) return;
    var playing = session.status && session.status.state === "playing";
    if (session.status) session.status.state = playing ? "paused" : "playing";
    renderStatus();
    osd(S.t(playing ? "pl.paused" : "pl.playing"));
    fire("toggle");
  }
  // The media keys Play and Pause only act when they would change something.
  function playOnly(wanted) {
    var playing = session.status && session.status.state === "playing";
    if (playing !== wanted) toggle();
  }
  // The previous or next item of the playlist playing.
  function queueStep(direction) {
    if (refused()) return;
    var q = session.status && session.status.playlist;
    if (!q) return;
    var to = q.index + direction;
    if (to < 0 || to >= q.count) { osd(S.t("pl.notHere")); return; }
    osd(S.t(direction > 0 ? "pl.queueNext" : "pl.queuePrev"));
    fire(direction > 0 ? "playlist_next" : "playlist_prev");
  }

  function step(direction) {
    if (refused()) return;
    // a mix plays one track of each CD: the next one is the mix's, not the CD's
    var q = session.status && session.status.playlist;
    if (q && q.mix) { queueStep(direction); return; }
    osd(S.t(direction > 0 ? "pl.next" : "pl.previous"));
    fire(direction > 0 ? "chapter_next" : "chapter_prev");
  }

  var ACTIONS = {
    prev: function () { step(-1); },
    next: function () { step(1); },
    back10: function () { seekBy(-10); },
    fwd10: function () { seekBy(10); },
    toggle: toggle,
    commit: commitScrub,
    audio: function (button) { openPop(button, S.t("pl.audio"), session.status && session.status.audio, "audio"); },
    subs: function (button) { openPop(button, S.t("pl.subtitles"), session.status && session.status.subtitles, "subtitle"); },
    menu: function () { if (refused()) return; fire("menu"); closeBar(); },
    together: function (button) { openTogether(button); },
    qprev: function () { queueStep(-1); },
    qnext: function () { queueStep(1); },
    lyrics: function () {
      S.lyrics.choose(!S.lyrics.wanted());
      renderLyrics();
      if (session.status) renderTracks(session.status, true);
    },
    // the menu of the part that is playing, as the Menu key of a DVD remote: often the one it was started from
    back: function () { if (refused()) return; closeBar(); sendReturn(); },
    leave: function () { leave(); }
  };

  // Both the remote and the bridge in the stream's page end up here.
  function mediaKey(name) {
    switch (name) {
      case "playpause": toggle(); return true;
      case "play": playOnly(true); return true;
      case "pause": playOnly(false); return true;
      case "forward": seekBy(10); return true;
      case "rewind": seekBy(-10); return true;
      case "next": step(1); return true;
      case "prev": step(-1); return true;
      case "stop": leave(); return true;
      default: return false;
    }
  }

  // ------------------------------------------------------------- watching together
  // The session's chat and reactions, over the picture as they come. The first answer only says where the chat is.
  function pollGroup() {
    var current = session;
    if (!current || current.groupBusy) return;
    current.groupBusy = true;
    S.api.group(current.groupLast).then(function (g) {
      current.groupBusy = false;
      if (current !== session) return;
      var first = current.groupLast === null;
      var was = current.group;
      current.group = g;
      // the color keys only send reactions while watching together is on
      if (!was || was.together !== g.together) renderLegend(g.together ? g.reactions || [] : []);
      renderLocked();
      if (current.panel) renderTogether();
      current.groupLast = g.last;  // a group that starts over (another disc) keeps its ids going
      if (!first) (g.messages || []).forEach(showMessage);
    }, function () { current.groupBusy = false; });
  }

  // The buttons that act on the disc, off while the TV does not control the session.
  function renderLocked() {
    var off = locked();
    S$("bar").classList.toggle("locked", off);
    S$("cd-tracks").classList.toggle("locked", off);
    if (!off) return;
    closePop();
    if (session.scrub) { clearTimeout(session.scrubTimer); session.scrub = null; renderStatus(); }
  }

  function showMessage(m) {
    if (m.reaction) floatUp(m.reaction, m.user.name);
    else if (m.text) chatLine(m.user.name, m.text);
  }

  function chatLine(name, text) {
    var box = S$("chat");
    var line = document.createElement("div");
    line.className = "line";
    var who = document.createElement("b");
    who.textContent = name + " ";
    line.appendChild(who);
    line.appendChild(document.createTextNode(text));
    box.appendChild(line);
    while (box.children.length > CHAT_LINES) box.removeChild(box.firstChild);
    box.hidden = false;
    setTimeout(function () {
      if (line.parentNode) line.parentNode.removeChild(line);
      if (!box.children.length) box.hidden = true;
    }, CHAT_MS);
  }

  function floatUp(emoji, name) {
    var el = document.createElement("div");
    el.className = "float";
    el.style.left = (6 + Math.random() * 26) + "%";
    el.appendChild(document.createTextNode(emoji));
    var who = document.createElement("span");
    who.textContent = name;
    el.appendChild(who);
    S$("floats").appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, FLOAT_MS);
  }

  // The color keys and their reactions, on the bar.
  function renderLegend(list) {
    var box = S$("react-legend");
    box.innerHTML = "";
    COLOR_ORDER.forEach(function (color) {
      var emoji = list[COLORS[color]];
      if (!emoji) return;
      var item = document.createElement("span");
      item.className = "key " + color;
      item.textContent = emoji;
      box.appendChild(item);
    });
  }

  function react(color) {
    if (!session.group || !session.group.together) return;
    var list = session.group.reactions;
    var emoji = list && list[COLORS[color]];
    if (!emoji) return;
    S.api.react(emoji).then(pollGroup, function (err) {
      osd(err.kind === "network" ? S.t("pl.noAnswer") : S.errorText(err));
    });
  }

  // The bar's Watching together panel: turning it on or off (whoever opened the disc), the invitation's QR code, who
  // watches and who controls the session. It is drawn again as the group changes, the focus kept on the same choice.
  function openTogether(button) {
    if (!session.group) { osd(S.t("pl.noAnswer")); return; }
    closePop();
    session.panel = true;
    session.panelButton = button;
    clearTimeout(session.barTimer);
    S$("together").hidden = false;
    renderTogether();
  }

  function closeTogether() {
    if (!session.panel) return;
    session.panel = false;
    S$("together").hidden = true;
    S.focus.setScope(S$("bar"), session.panelButton);
    bumpBar();
  }

  function choice(key, text, action) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn";
    b.tabIndex = -1;
    b.setAttribute("data-focusable", "");
    b.setAttribute("data-key", key);
    b.textContent = text;
    b.addEventListener("click", action);
    return b;
  }

  function line(className, text) {
    var p = document.createElement("p");
    p.className = className;
    p.textContent = text;
    return p;
  }

  // The QR code of the invitation, drawn on a canvas: dark squares on white, with the quiet zone around.
  function qrCanvas(text) {
    var canvas = document.createElement("canvas");
    try {
      var qr = window.qrcode(0, "M");
      qr.addData(text);
      qr.make();
      var n = qr.getModuleCount(), cell = Math.max(4, Math.floor(300 / (n + 8))), size = cell * (n + 8);
      canvas.width = canvas.height = size;
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = "#000";
      for (var r = 0; r < n; r++) {
        for (var c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + 4) * cell, (r + 4) * cell, cell, cell);
      }
    } catch (e) { canvas.hidden = true; }
    return canvas;
  }

  function people(g) {
    var out = [];
    function add(u) { if (!out.some(function (p) { return p.id === u.id; })) out.push(u); }
    if (g.opened_by) add(g.opened_by.user);
    (g.viewers || []).forEach(function (v) { add(v.user); });
    (g.control.users || []).forEach(add);
    return out;
  }

  function changed(promise, text) {
    promise.then(function () {
      if (text) osd(text);
      pollGroup();
    }, function (err) { osd(err.kind === "network" ? S.t("pl.noAnswer") : S.errorText(err)); });
  }

  function renderTogether() {
    var g = session.group, body = S$("together-body");
    // whoever opened the session decides who controls it (a server before 0.9.5: whoever controls it)
    var decides = g.can_set_control === undefined ? g.can_control : g.can_set_control;
    var active = document.activeElement, keep = active && body.contains(active) ? active.getAttribute("data-key") : null;
    body.innerHTML = "";
    if (!g.together) {
      body.appendChild(line("intro", S.t("tg.offIntro")));
      if (g.can_switch) {
        body.appendChild(choice("on", S.t("tg.turnOn"), function () { changed(S.api.setTogether(true), S.t("tg.turnedOn")); }));
      } else {
        body.appendChild(line("muted", S.t("tg.offNotYours")));
      }
      if (g.can_control) {  // the phone as the TV's remote control, watching together or not
        var remote = document.createElement("div");
        remote.className = "invite remote";
        remote.appendChild(qrCanvas(S.api.remoteUrl()));
        var said = document.createElement("div");
        said.appendChild(line("", S.t("tg.remoteScan")));
        said.appendChild(line("muted link", S.api.remoteUrl()));
        remote.appendChild(said);
        body.appendChild(remote);
      }
    } else {
      var invite = document.createElement("div");
      invite.className = "invite";
      invite.appendChild(qrCanvas(S.api.inviteUrl()));
      var words = document.createElement("div");
      words.appendChild(line("", S.t("tg.scan")));
      words.appendChild(line("muted link", S.api.inviteUrl()));
      invite.appendChild(words);
      body.appendChild(invite);
      var openerId = g.opened_by ? g.opened_by.user.id : 0;
      var everyone = g.control.everyone;
      var list = document.createElement("div");
      list.className = "people";
      if (decides) {
        list.appendChild(choice("everyone", S.t("tg.everyone") + ": " + S.t(everyone ? "tg.yes" : "tg.no"), function () {
          changed(S.api.setControl(!everyone, g.control.users.map(function (u) { return u.id; })));
        }));
      }
      people(g).forEach(function (p) {
        var controls = everyone || p.id === openerId || g.control.users.some(function (u) { return u.id === p.id; });
        if (p.id === openerId) { list.appendChild(line("member", p.name + " · " + S.t("tg.host"))); return; }
        if (decides && !everyone) {
          list.appendChild(choice("user-" + p.id, p.name + " · " + S.t("tg.controls") + ": " + S.t(controls ? "tg.yes" : "tg.no"), function () {
            var ids = g.control.users.map(function (u) { return u.id; }).filter(function (id) { return id !== p.id; });
            if (!controls) ids.push(p.id);
            changed(S.api.setControl(false, ids));
          }));
        } else {
          list.appendChild(line("member", p.name + (controls && !everyone ? " · " + S.t("tg.controls") : "")));
        }
      });
      body.appendChild(list);
      if (g.can_switch) {
        body.appendChild(choice("off", S.t("tg.turnOff"), function () { changed(S.api.setTogether(false), S.t("tg.turnedOff")); }));
      }
    }
    var again = keep && body.querySelector('[data-key="' + keep + '"]');
    S.focus.setScope(S$("together"), again || body.querySelector("[data-focusable]") || null);
    if (!body.querySelector("[data-focusable]")) S.focus.setScope(S$("together"));
  }

  // ------------------------------------------------------------------ rendering
  function renderTracks(st, again) {
    var current = typeof st.track === "number" ? st.track : -1;
    if (current === session.track && !again) return;
    session.track = current;
    var list = S$("cd-tracks"), items = list.children;
    for (var i = 0; i < items.length; i++) items[i].classList.toggle("current", i === current);
    // the track playing in sight, unless the viewer is looking through the list
    var el = items[current];
    if (el && !list.contains(document.activeElement)) list.scrollTop = el.offsetTop - list.offsetTop - (list.clientHeight - el.offsetHeight) / 2;
  }

  // The row of the track playing, when the tracks show.
  function playingTrack() { return S$("cd-tracks").hidden ? null : S$("cd-tracks").children[session.track] || null; }

  // A CD's lyrics in the place of its tracks, or its tracks, as chosen on this TV.
  function renderLyrics() {
    var on = S.lyrics.wanted(), st = session.status;
    var label = S.t(on ? "pl.tracksView" : "pl.lyrics");
    S$("btn-lyrics-text").textContent = label;
    S$("btn-lyrics").setAttribute("aria-label", label);
    S$("cd-tracks").hidden = on;
    S$("cd-lyrics").hidden = !on;
    if (!on) S.lyrics.hide();
    else if (st && typeof st.track === "number") {
      var disc = st.disc || (session.info && session.info.id);
      S.lyrics.update(disc, st.track + 1, session.scrub ? session.scrub.target : st.time || 0, st.state === "playing");
    }
  }

  // Writes a text only when it is another one: the same text written again still makes the TV draw its box again.
  function put(id, text) {
    var el = S$(id);
    if (el.textContent !== text) el.textContent = text;
  }

  // Only changes text and classes: replacing a button here would drop the focus. A film's bar that is closed is left
  // alone, with the picture playing over it; opening it draws it.
  function renderStatus() {
    var st = session && session.status;
    if (!st) return;
    if (!session.barOpen && session.kind !== "cd") { renderSkip(); return; }
    var playing = st.state === "playing";
    var toggleButton = S$("btn-toggle");
    var wanted = S.t(playing ? "pl.pause" : "pl.play");
    if (toggleButton.getAttribute("aria-label") !== wanted || !toggleButton.firstChild) {
      toggleButton.setAttribute("aria-label", wanted);
      toggleButton.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
    }
    renderCaption();
    var length = st.length || 0;
    var now = session.scrub ? session.scrub.target : st.time || 0;
    put("time-now", length ? S.formatTime(now) : "");
    put("time-left", length ? "−" + S.formatTime(length - now) : "");
    S$("progress-fill").style.width = (length ? Math.min(100, now / length * 100) : 0) + "%";
    var extra = "";
    if (session.kind === "cd") {
      if (typeof st.track === "number") extra = st.tracks ? S.t("pl.trackOf", { n: st.track + 1, total: st.tracks }) : S.t("pl.track", { n: st.track + 1 });
      renderTracks(st);
      renderLyrics();
    } else if (st.title === 0 || !length) {
      extra = S.t("pl.dvdMenu");
    } else if (typeof st.chapter === "number") {
      extra = S.t("pl.chapter", { n: st.chapter + 1 });
    }
    var q = st.playlist;
    if (q) extra = (extra ? extra + "  \u00b7  " : "") + S.t("pl.queue", { name: q.name, i: q.index + 1, n: q.count });
    S$("bar").classList.toggle("queue-on", !!q);
    put("bar-extra", extra);
    renderSkip();
  }

  function renderCaption() {
    var active = document.activeElement;
    var inBar = active && S$("bar").contains(active);
    put("bar-caption", inBar ? active.getAttribute("aria-label") || "" : "");
  }

  // The disc's splash: its cover, its name, and the steps of the opening until the disc starts. After that it
  // only comes back with a note (a Blu-ray's program starting, the video reconnecting, VLC starting again).
  function showLoading(text) {
    S$("loading").hidden = false;
    note(text);
    renderSteps();
  }

  function note(text) { S$("loading-text").textContent = text || ""; }

  // What the splash shows of the disc: first what the library knows, then what the server says it opened.
  function fillSplash(disc, info) {
    info = info || {};
    var cover = info.cover ? S.api.mediaUrl(info.cover) : S.api.coverUrl(disc);
    var art = S$("splash-art");
    if (art.getAttribute("src") !== cover) {
      art.onload = function () {
        S.drawBlurred(S$("splash-bg"), art);
        S$("loading").classList.add("has-art");
      };
      art.onerror = function () { S$("loading").classList.remove("has-art"); };
      art.src = cover;
    }
    var fill = info.cover_fill !== undefined ? info.cover_fill : disc.cover_fill;
    art.className = fill ? "fill" : "";
    S$("loading").classList.toggle("cd", disc.kind === "cd");
    S$("loading-title").textContent = info.name || info.title || disc.title || "";
    S$("splash-details").textContent = splashDetails(disc, info);
  }

  function splashDetails(disc, info) {
    var parts = [];
    var artist = info.artist || disc.artist;
    var year = info.year || disc.year;
    var season = info.season !== undefined && info.season !== null ? info.season : disc.season;
    var number = info.disc !== undefined && info.disc !== null ? info.disc : disc.disc;
    if (artist) parts.push(artist);
    if (season !== undefined && season !== null) parts.push(S.t("splash.season", { n: season }));
    if (number !== undefined && number !== null) parts.push(S.t("splash.disc", { n: number }));
    if (year) parts.push(String(year));
    return parts.join(" \u00b7 ");
  }

  // The first step lasts until VLC answers with the disc open, the second until the video has arrived.
  function renderSteps() {
    var steps = S$("splash-steps");
    steps.hidden = !session || session.started;
    if (steps.hidden) return;
    var at = !session.vlcUp ? 0 : !session.streamReady ? 1 : 2;
    var items = steps.children;
    // a CD has no picture: its sound connects
    var connecting = session.kind === "cd" ? "splash.connectingSound" : "splash.connecting";
    if (items[1] && items[1].getAttribute("data-t") !== connecting) {
      items[1].setAttribute("data-t", connecting);
      items[1].textContent = S.t(connecting);
    }
    for (var i = 0; i < items.length; i++) {
      items[i].className = i < at ? "done" : i === at ? "now" : "";
    }
  }

  function buildCd(info) {
    // an <img> sends no login: the cover carries the media token
    S.setPicture(S$("cd-cover"), info.cover ? S.api.mediaUrl(info.cover) : S.api.coverUrl(session.disc));
    S$("cd-title").textContent = info.title || "";
    S$("cd-artist").textContent = info.artist || "";
    var list = S$("cd-tracks");
    var inList = list.contains(document.activeElement);
    list.innerHTML = "";
    (info.tracks || []).forEach(function (t, i) {
      var li = document.createElement("li");
      li.tabIndex = -1;
      li.setAttribute("data-focusable", "");
      [["n", String(t.n)], ["t", t.title], ["d", t.length ? S.formatTime(t.length) : ""]].forEach(function (cell) {
        var span = document.createElement("span");
        span.className = cell[0];
        span.textContent = cell[1];
        li.appendChild(span);
      });
      li.addEventListener("click", function () {
        if (refused()) return;
        fire("track", i);
        osd(S.t("pl.track", { n: t.n }));
      });
      list.appendChild(li);
    });
    S$("cd").hidden = false;
    S$("bar").hidden = false;
    renderLyrics();
    // another CD of a mix or a playlist: the focus stays in the list, on the track playing
    var at = session.status && list.children[session.status.track];
    if (inList && at) S.focus.focus(at);
  }


  // ---------------------------------------------------------------------- errors
  function failure(title, text, retry) {
    if (!session || session.failed) return;
    session.failed = true;
    clearInterval(session.poll);
    clearTimeout(session.readyTimer);
    var buttons = [{ label: S.t(session.joined ? "pl.backToLibrary" : "pl.stop"), action: function () { leave(); } }];
    if (retry) buttons.unshift({ label: S.t("tryAgain"), action: retry });
    S.dialog.show({ title: title, text: text, buttons: buttons, onBack: function () { leave(); } });
  }

  function reopen() {
    var disc = session.disc, resume = session.resume, start = session.start;
    teardown();
    S.player.open(disc, resume, start);
  }

  // A step of stream.js in the viewer's language.
  function stepText(step) { return step && S.hasText("step." + step) ? S.t("step." + step) : step || S.t("step.none"); }

  // The network is only worth blaming once the TV has answered the server's offer.
  function streamFailure() {
    var step = session.stream && session.stream.step ? session.stream.step() : "asking the server for the plain video";
    var text = S.t("pl.noPicture", { s: Math.round(config.readyTimeoutMs / 1000), step: stepText(step) });
    if (/network/.test(step)) text += "\n" + S.t("pl.checkNetwork");
    failure(S.t("pl.videoNotStarted"), text, reopen);
  }

  // ------------------------------------------------------------- the opening flow
  // Discs open paused. Once VLC is up and the video has arrived: jump to the saved position, then start.
  function tryStart() {
    var current = session;
    if (!current || current.starting || current.started || !current.streamReady || !current.vlcUp) return;
    current.starting = true;
    // Someone who joined does not start the disc: whoever opened it did (or paused it).
    if (current.joined) { started(); return; }
    var attempts = 0;
    function attempt() {
      if (current !== session) return;
      var first = current.info.resume ? S.api.cmd("resume_apply") : Promise.resolve();
      first.then(function () { return S.api.cmd("start"); }).then(function () {
        // a CD opened at one of its tracks (from its page): that track, once it plays
        if (current.start && current.start.track) return S.api.cmd("track", current.start.track - 1).catch(function () {});
      }).then(function () {
        if (current !== session) return;
        started();
      }, function () {
        if (current !== session) return;
        // 503 means VLC is not ready yet. Both commands are safe to send again.
        if (++attempts >= config.startRetries) failure(S.t("pl.discNotStarted"), S.t("pl.vlcRefused"), reopen);
        else setTimeout(attempt, 1000);
      });
    }
    attempt();
  }

  function started() {
    session.started = true;
    clearTimeout(session.readyTimer);
    // A Blu-ray's own program (Java) takes about 20 seconds to start, on a still picture. The cover stays up,
    // with a word on why, until the disc's time moves (its first studio logo), or a minute at most.
    session.bdOpening = session.bluray;
    if (session.bdOpening) {
      showLoading(S.t("pl.bdOpening"));
      var opening = session;
      setTimeout(function () {
        if (opening !== session || !session.bdOpening) return;
        session.bdOpening = false;
        S$("loading").hidden = true;
      }, config.bdOpeningMs);
    } else {
      S$("loading").hidden = true;
    }
    session.stream.unlock();
    // The stream only reports a change, so a sound that stays blocked has to be noticed from here.
    var current = session;
    setTimeout(function () {
      if (current === session && session.audible === false) S$("hint").hidden = false;
    }, config.soundCheckMs);
    if (session.kind === "cd") {
      var items = S$("cd-tracks").children;
      var at = session.status && typeof session.status.track === "number" ? session.status.track : 0;
      S.focus.setScope(S$("player"), (!S.lyrics.wanted() && items[at]) || S$("btn-toggle"));
    }
    // A DVD starts with the bar closed: many discs open on a menu, and the bar would cover its buttons.
  }

  function poll() {
    var current = session;
    if (!current || current.statusBusy) return;  // a slow server is not asked again on top
    current.statusBusy = true;
    var sentAt = Date.now();
    S.api.status().then(function (st) {
      current.statusBusy = false;
      if (current !== session || current.failed) return;
      current.failures = 0;
      // Asked before the last command took effect: it would undo what the screen already shows.
      if (current.started && sentAt < current.lastCmd + STATUS_SETTLE_MS) return;
      if (st.state === "offline") {
        current.vlcUp = false;
        if (current.started) showLoading(S.t("pl.vlcStarting"));
        else { note(S.t("pl.vlcStarting")); renderSteps(); }
        return;
      }
      if (st.state === "idle") {
        if (current.started || Date.now() - current.openedAt > config.idleGraceMs) {
          failure(S.t("pl.nothingPlaying"), S.t("pl.closedOnServer"));
        }
        return;
      }
      current.vlcUp = true;
      // the next disc, opened by itself when this one ended (the settings' autoplay_next): its title on the bar
      if (st.disc && current.discId && st.disc !== current.discId) {
        current.discId = st.disc;
        S.api.player().then(function (info) {
          if (current !== session) return;
          switchDisc(current, info);
        }, function () { /* the old title stays */ });
      }
      if (st.disc) current.discId = st.disc;
      var wasMenu = current.status && inMenu();
      current.status = st;
      document.body.classList.toggle("no-menus", noMenus());
      if (wasMenu && !inMenu()) current.lastNav = 0;
      if (current.bdOpening && st.state === "playing" && st.time > 0) current.bdOpening = false;
      if (current.started) S$("loading").hidden = !current.bdOpening && !current.reconnecting;
      else { note(current.streamReady ? S.t("pl.startingDisc") : ""); renderSteps(); }
      renderStatus();
      tryStart();
    }, function (err) {
      current.statusBusy = false;
      if (current !== session || current.failed) return;
      if (err.kind !== "network") return;
      if (++current.failures >= 3) {
        failure(S.t("pl.unreachable"), S.t("pl.noAnswerPlaying", { server: S.api.server() }), function () {
          current.failed = false;
          current.failures = 0;
          current.poll = setInterval(poll, config.pollMs);
        });
      }
    });
  }

  // Another disc opened in the session by itself (the next of a season, the next item of a playlist): the bar
  // names it, and a CD after a DVD (or the other way round) shows as one.
  function switchDisc(current, info) {
    current.info = info;
    current.disc = S.catalog.disc(info.id) || { id: info.id, kind: info.kind, format: info.format, title: info.title };
    current.kind = info.kind === "cd" ? "cd" : "dvd";
    current.bluray = info.format === "bluray";
    current.track = -1;
    document.body.classList.toggle("cd-mode", current.kind === "cd");
    S$("bar-title").textContent = info.title || "";
    if (current.kind === "cd") buildCd(info);
    else S$("cd").hidden = true;
  }

  function startStream(info) {
    session.info = info;
    fillSplash(session.disc, info);
    S$("bar-title").textContent = info.title || session.disc.title;
    if (session.kind === "cd") buildCd(info);
    var mode = S.stream.mode();
    if (mode === "none") {
      failure(S.t("pl.noWebrtc"), S.t("pl.noWebrtcText"));
      return;
    }
    var current = session;
    if (mode === "plain") {
      // The server starts the plain video and gives its URL once it can be played.
      S.api.plainVideo().then(function (url) {
        if (current === session) openStream(url);
      }, function (err) {
        if (current === session) failure(S.t("pl.plainNotStarted"), S.errorText(err), reopen);
      });
    } else {
      openStream(info.url);
    }
    session.readyTimer = setTimeout(function () {
      if (session && !session.streamReady) streamFailure();
    }, config.readyTimeoutMs);
    session.poll = setInterval(poll, config.pollMs);
    poll();
    session.groupPoll = setInterval(pollGroup, config.groupMs);
    pollGroup();
  }

  // The video stopped while the disc plays on (the network, the server's encoder or the TV's player). Only the
  // stream is opened again; the disc stays where it is. A stream that keeps dropping ends in a dialog.
  function reconnect(reason) {
    var current = session;
    if (!current || current.failed || current.reconnecting) return;
    var now = Date.now();
    current.drops = (current.drops || []).filter(function (t) { return now - t < RECONNECT_WINDOW_MS; });
    current.drops.push(now);
    if (current.drops.length > MAX_RECONNECTS) {
      failure(S.t("pl.keepsStopping"), S.t("pl.keepsStoppingText", { n: current.drops.length, reason: reason }),
        retryAfterFailure(function () { current.drops = []; reconnect(reason); }));
      return;
    }
    current.reconnecting = true;
    current.streamReady = false;
    clearTimeout(current.readyTimer);
    if (current.stream) current.stream.close();
    current.stream = null;
    S$("stage").innerHTML = "";
    showLoading(S.t("pl.reconnecting", { reason: reason }));
    function open(url) {
      if (current !== session) return;
      openStream(url);
      current.readyTimer = setTimeout(function () {
        if (current !== session || current.streamReady) return;
        current.reconnecting = false;
        failure(S.t("pl.notBack"), S.t("pl.lastStep", { step: stepText(current.stream && current.stream.step()) }),
          retryAfterFailure(function () { reconnect(reason); }));
      }, config.readyTimeoutMs);
    }
    if (S.stream.mode() === "plain") {
      S.api.plainVideo().then(open, function (err) {
        if (current !== session) return;
        current.reconnecting = false;
        failure(S.t("pl.plainNotStarted"), S.errorText(err), retryAfterFailure(function () { reconnect(reason); }));
      });
    } else {
      open(current.info.url);
    }
  }

  // A dialog's "Try again" after failure(), which stopped the status poll.
  function retryAfterFailure(again) {
    var current = session;
    return function () {
      if (current !== session) return;
      current.failed = false;
      current.failures = 0;
      current.poll = setInterval(poll, config.pollMs);
      again();
    };
  }

  function openStream(url) {
    session.stream = S.stream.open(url, S$("stage"), {
      onReady: function () {
        if (!session) return;
        session.streamReady = true;
        renderSteps();
        if (session.reconnecting) {
          session.reconnecting = false;
          clearTimeout(session.readyTimer);
          S$("loading").hidden = !session.bdOpening;
          session.stream.unlock();
          return;
        }
        tryStart();
      },
      onLost: function (reason) { S.player.streamLost(S.hasText("lost." + reason) ? S.t("lost." + reason) : reason); },
      onError: function (code) {
        failure(S.t("pl.notAccepted"), S.t("pl.plainError", { code: code }) + "\n\n" + navigator.userAgent, reopen);
      },
      onAudio: function (ok) {
        if (!session) return;
        session.audible = ok;
        S$("hint").hidden = ok || !session.started;
      },
      onKey: function (action) {
        if (!session) return;
        // Same meaning as the remote, for a key pressed while the page briefly held the focus.
        if (action === "toggle") S.player.handleKey("playpause");
        else if (action === "back" || action === "stop" || action === "next" || action === "prev" ||
                 action === "forward" || action === "rewind") S.player.handleKey(action);
        else if (action.indexOf("nav-") === 0) S.player.handleKey(action === "nav-activate" ? "enter" : action.slice(4));
      }
    });
  }

  function teardown() {
    if (!session) return;
    clearInterval(session.poll);
    clearInterval(session.groupPoll);
    clearTimeout(session.readyTimer);
    clearTimeout(session.barTimer);
    clearTimeout(session.scrubTimer);
    if (session.stream) session.stream.close();
    session = null;
    S.lyrics.close();
    S.tv.keepScreenOn(false);
    S$("stage").innerHTML = "";
    S$("bar").hidden = true;
    S$("pop").hidden = true;
    S$("together").hidden = true;
    S$("cd").hidden = true;
    S$("hint").hidden = true;
    S$("skip").hidden = true;
    S$("osd").hidden = true;
    S$("chat").hidden = true;
    S$("chat").innerHTML = "";
    S$("floats").innerHTML = "";
    S$("react-legend").innerHTML = "";
    document.body.classList.remove("cd-mode");
    document.body.classList.remove("no-menus");
  }

  // A session joined from Watching now plays on for the others.
  function leave() {
    if (S.dialog.isOpen()) S.dialog.close();
    var joined = !!(session && session.joined);
    if (!joined) S.api.stop().catch(function () { /* the library shows if the server is gone */ });
    teardown();
    onExit(joined);
  }

  // --------------------------------------------------------------------- the API
  S.player = {
    config: config,
    init: function (handlers) {
      onExit = handlers.exit;
      S$("bar").addEventListener("click", function (e) {
        var button = e.target.closest("[data-act]");
        if (button && session) ACTIONS[button.getAttribute("data-act")](button);
      });
      S$("bar").addEventListener("focusin", renderCaption);
    },
    isOpen: function () { return !!session; },
    // start: { title, chapter } opens a DVD at one of its titles or chapters instead; { track } a CD at a track;
    // { together: true } with watching together on; { mix, name } a mix or a radio of the CDs (S.music.start), from
    // a disc of it.
    open: function (disc, resume, start) { begin(disc, resume, start, null); },
    // Joins a session someone else opened (Watching now): it plays on as it is, and leaving does not stop it.
    join: function (disc, id) { begin(disc, false, null, id); },
    handleKey: handleKey,
    // The app went to the background (Home, Source): do not let the film run on with nobody watching.
    onHidden: function () {
      if (session && !session.joined && session.started && session.status && session.status.state === "playing") {
        session.status.state = "paused";
        fire("toggle");
      }
    },
    // The stream stopped (see stream.js). Before the disc started, the start-up timeout reports what went wrong.
    streamLost: function (reason) { if (session && session.started) reconnect(reason); },
    onClosing: function () { if (session && !session.joined) S.api.stopBeacon(); }
  };

  function begin(disc, resume, start, joinId) {
    S.show("player");
    session = {
      disc: disc, resume: resume && !S.jumps(start), start: start || null, kind: disc.kind === "cd" ? "cd" : "dvd", bluray: disc.format === "bluray", bdOpening: false, openedAt: Date.now(),
      status: null, stream: null, info: null, failures: 0, track: -1, lastCmd: 0, lastNav: 0,
      streamReady: false, vlcUp: false, starting: false, started: false, failed: false,
      audible: null, barOpen: false, pop: null, joined: !!joinId, group: null, groupLast: null, groupBusy: false, statusBusy: false, panel: false
    };
    document.body.classList.toggle("cd-mode", session.kind === "cd");
    S$("btn-stop").hidden = session.joined;  // leaving stops the disc, except one joined: it plays on for the others
    S$("btn-leave").hidden = !session.joined;
    S$("splash-art").removeAttribute("src");  // the last disc's cover does not show meanwhile
    S$("loading").classList.remove("has-art");
    fillSplash(disc, start && start.mix ? { name: start.name } : null);
    showLoading("");
    S.focus.setScope(S$("sink"));
    S.tv.keepScreenOn(true);
    var current = session;
    var opening = joinId ? (S.api.join(joinId), S.api.player())
      : start && start.mix ? S.api.playMix(start.mix).then(S.api.player)
      : start && start.playlist ? S.api.playPlaylist(start.playlist, start.from).then(S.api.player)
      : S.api.play(disc.id, resume, start).then(S.api.player);
    opening.then(function (info) {
      if (current !== session) return;
      if (!info.id) { failure(S.t("pl.nothingPlaying"), S.t("pl.notOpened"), reopen); return; }
      if (start && start.mix) current.disc = S.catalog.disc(info.id) || current.disc;  // the mix chose it
      startStream(info);
    }, function (err) {
      if (current !== session) return;
      failure(S.t(err.kind === "network" ? "pl.unreachable" : "pl.discNotOpened"),
        err.kind === "network" ? S.t("pl.noAnswerFrom", { server: S.api.server() }) : S.errorText(err), reopen);
    });
  }

  function handleKey(name) {
    if (!session) return;
    // A key press is what lets an engine turn the sound on.
    if (session.started && session.audible === false && session.stream) session.stream.unlock();

    if (!session.started) {
      if (name === "back" || name === "stop") leave();
      return;
    }
    if (COLORS[name] !== undefined) { react(name); return; }
    if (mediaKey(name)) {
      if (session && session.barOpen) bumpBar();
      return;
    }
    var onProgress = document.activeElement === S$("progress");
    if (session.kind === "cd") {
      if (name === "back") leave();
      else if (document.activeElement === S$("cd-lyrics") && name === "enter") toggle();
      else if (document.activeElement === S$("cd-lyrics") && (name === "up" || name === "down") && S.lyrics.scroll(name)) return;
      else if (name === "enter") S.focus.activate();
      else if (onProgress && (name === "left" || name === "right")) scrub(name === "right" ? 1 : -1);
      // Left or Right leaves the tracks (or the lyrics) for the controls, without going down the whole list, and Up
      // from the controls comes back to the track playing.
      else if ((name === "left" || name === "right") && S$("cd").contains(document.activeElement)) S.focus.focus(S$("btn-toggle"));
      else if (name === "up" && onProgress && playingTrack()) S.focus.focus(playingTrack());
      else if (ARROWS[name]) S.focus.move(name);
      return;
    }
    if (!session.barOpen) {
      var part = name === "enter" ? skipNow() : "";
      if (part) skipPart(part);
      else if (name === "info" || (name === "back" && (inMenu() || noMenus() || locked()))) openBar();
      else if (name === "back") sendReturn();
      else if (name === "left" || name === "right") sendNav(name);
      else if (name === "up" || name === "down" || name === "enter") {
        if (keysGoToDisc()) sendNav(name === "enter" ? "activate" : name);
        else openBar();
      }
      return;
    }
    bumpBar();
    if (name === "back") { if (session.panel) closeTogether(); else if (session.pop) closePop(); else closeBar(); }
    else if (name === "info") closeBar();
    else if (name === "enter") S.focus.activate();
    else if (onProgress && (name === "left" || name === "right")) scrub(name === "right" ? 1 : -1);
    else if (ARROWS[name]) S.focus.move(name);
  }
})(window.Streamiso);
