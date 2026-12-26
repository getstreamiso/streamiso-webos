// Finds StreamISO servers on the TV's network. A TV app cannot send UDP, so it cannot ask the server's discovery
// port; instead it asks every address of its network (the 254 next to its own) for GET /api/info on StreamISO's
// port, a few at a time, and lists those that answer. Each server is listed once, by the id it gives.
//   S.discovery.search(onFound(server), onDone(searched)) -> stops the search before
//   S.discovery.stop()
(function (S) {
  "use strict";

  var config = { port: 8080, timeoutMs: 1500, parallel: 32 };
  var run = null;

  function stop() {
    if (run) run.stopped = true;
    run = null;
  }

  // onDone(false) when the TV does not know its own address, so there is nothing to search.
  function search(onFound, onDone) {
    stop();
    var me = run = { stopped: false, next: 0, active: 0, seen: {} };
    // On a TV that has only just started, its address may still be on its way.
    S.tv.ready(function () { if (!me.stopped) scan(me, onFound, onDone); });
  }

  function scan(me, onFound, onDone) {
    var own = S.tv.localAddress();
    if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(own)) {
      setTimeout(function () { if (run === me) run = null; onDone(false); }, 0);
      return;
    }
    var prefix = own.replace(/\d+$/, "");
    var hosts = [];
    for (var i = 1; i < 255; i++) hosts.push(prefix + i);

    function ask(host) {
      var at = "http://" + host + ":" + config.port;
      me.active++;
      S.api.info(at, config.timeoutMs).then(function (info) {
        var id = info.id || at;
        if (me.stopped || me.seen[id]) return;
        me.seen[id] = true;
        onFound({ id: id, name: info.name || "StreamISO", address: at });
      }, function () { /* nothing there */ }).then(function () {
        me.active--;
        if (me.stopped) return;
        if (me.next >= hosts.length && !me.active) {
          run = null;
          onDone(true);
        } else {
          launch();
        }
      });
    }
    function launch() {
      while (!me.stopped && me.active < config.parallel && me.next < hosts.length) ask(hosts[me.next++]);
    }
    launch();
  }

  S.discovery = { config: config, search: search, stop: stop, searching: function () { return !!run; } };
})(window.Streamiso);
