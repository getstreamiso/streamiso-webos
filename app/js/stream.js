// Shows the stream. There are two ways, with the same interface:
//   open(url, mount, events) -> { step(), unlock(), close() }
//   events: onReady(), onAudio(ok), onKey(action), onLost(reason), onError(detail)
//
// WebRTC: the player's stream page in an iframe, the route StreamISO's docs/API.md describes. The page is plain
// ES5 and makes the WebRTC connection itself (and makes it again if it drops). Plain video (HLS): for engines
// whose WebRTC cannot connect.
(function (S) {
  "use strict";

  function openIframe(url, mount, events) {
    var frame = document.createElement("iframe");
    var step = "loading the stream page";
    frame.tabIndex = -1;
    frame.setAttribute("allow", "autoplay");
    frame.src = url;
    frame.addEventListener("load", function () {
      if (step === "loading the stream page") step = "waiting for the first picture";
    });
    function onMessage(e) {
      var data = e.data;
      if (e.source !== frame.contentWindow || !data || data.streamiso !== true) return;
      if (data.type === "video-ready") { step = "playing"; events.onReady(); }
      else if (data.type === "audio-state") events.onAudio(!!data.ok);
      // A key that reached the page while it held the focus, before the app took the focus back.
      else if (data.type === "key" && typeof data.action === "string") events.onKey(data.action);
    }
    window.addEventListener("message", onMessage);
    mount.appendChild(frame);
    return {
      step: function () { return step; },
      unlock: function () {
        if (frame.contentWindow) frame.contentWindow.postMessage({ streamiso: true, type: "start" }, "*");
      },
      close: function () {
        window.removeEventListener("message", onMessage);
        frame.src = "about:blank";
        if (frame.parentNode) frame.parentNode.removeChild(frame);
      }
    };
  }

  // Plain video (HLS) from the server's /api/stream/hls, played by the TV's own player. For engines whose WebRTC
  // cannot connect. The picture is a few seconds late, and nothing else changes: commands still go through
  // the API, and the TV's player has no autoplay limits for an installed app.
  function openPlain(url, mount, events) {
    var video = document.createElement("video");
    var step = "waiting for the plain video";
    var reported = false, gone = false, lastTime = -1, stillSince = 0;
    function lost(reason) {
      if (gone) return;
      gone = true;
      clearInterval(watch);
      if (events.onLost) events.onLost(reason);
    }
    // The server keeps sending the screen even while the disc is paused, so a picture that stops moving for a
    // while means the stream stopped (the server, the network, or the TV's player).
    var watch = setInterval(function () {
      if (!reported) return;
      if (video.currentTime !== lastTime) { lastTime = video.currentTime; stillSince = Date.now(); return; }
      if (Date.now() - stillSince > STALL_MS) lost("the plain video stopped arriving");
    }, 1000);
    video.addEventListener("ended", function () { if (reported) lost("the plain video ended"); });
    video.autoplay = true;
    mount.appendChild(video);
    video.addEventListener("playing", function ready() {
      step = "playing";
      if (reported) return;
      if (!video.videoWidth) { setTimeout(ready, 200); return; }
      reported = true;
      events.onReady();
      events.onAudio(true);
    });
    video.addEventListener("error", function () {
      var code = video.error ? video.error.code : 0;
      if (code) events.onError("The TV's player could not play the plain video (error " + code + ").");
    });
    video.src = url;
    var played = video.play();
    if (played && played.catch) played.catch(function () { /* autoplay starts it */ });
    return {
      step: function () { return step; },
      unlock: function () {
        var again = video.play();
        if (again && again.catch) again.catch(function () {});
      },
      close: function () {
        gone = true;
        clearInterval(watch);
        video.removeAttribute("src");
        try { video.load(); } catch (e) { /* releases the TV's player */ }
        if (video.parentNode) video.parentNode.removeChild(video);
      }
    };
  }

  var PREFERENCE_KEY = "streamiso.video";
  // How long a plain video may stand still before the player opens the stream again.
  var STALL_MS = 15000;

  // The Chrome major version in the user agent, or 0 when it is not Chrome.
  function chromeVersion() {
    var match = /Chrome\/(\d+)/.exec(navigator.userAgent);
    return match ? parseInt(match[1], 10) : 0;
  }

  function webrtcMode() {
    return typeof window.RTCPeerConnection === "function" ? "iframe" : "none";
  }

  S.stream = {
    // "auto", "webrtc" or "plain", chosen in Settings.
    preference: function () {
      var value = "";
      try { value = localStorage.getItem(PREFERENCE_KEY) || ""; } catch (e) { /* storage is optional */ }
      return value === "webrtc" || value === "plain" ? value : "auto";
    },
    setPreference: function (value) {
      try { localStorage.setItem(PREFERENCE_KEY, value); } catch (e) { /* lasts until the app closes */ }
    },
    // "iframe" (WebRTC), "plain" (HLS), or "none".
    // Automatic takes the plain video where WebRTC cannot work: no RTCPeerConnection, or an engine before Chrome 48,
    // the first with DTLS 1.2. webOS 3 runs apps on Chrome 38, whose WebRTC failed against Neko with "unsupported
    // protocol version"; it has not been tried against the player.
    mode: function () {
      var preference = S.stream.preference();
      if (preference === "plain") return "plain";
      var webrtc = webrtcMode();
      if (preference === "webrtc") return webrtc;
      var version = chromeVersion();
      if (webrtc === "none" || (version && version < 48)) return "plain";
      return webrtc;
    },
    open: function (url, mount, events) {
      var mode = S.stream.mode();
      return (mode === "plain" ? openPlain : openIframe)(url, mount, events);
    },
    openIframe: openIframe,
    openPlain: openPlain
  };
})(window.Streamiso);
