/* room.js: watch and broadcast a live match inside Game Boi (no links).
   The broadcaster shares their screen (desktop browsers) or camera (phones); viewers connect straight to them with
   WebRTC. Connection set-up messages travel over Supabase Realtime. Up to 8 viewers can watch one broadcast. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  var E = function (s) { return esc(s); };
  var MAX = 8, ICE = { iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }] };
  var S = null; // current room state

  function cleanup(endLive) {
    if (!S) return; var s = S; S = null;
    try { clearInterval(s.joinTimer); } catch (e) { }
    try { if (s.role === "b") s.send({ t: "end" }); } catch (e) { }
    Object.keys(s.peers).forEach(function (k) { try { s.peers[k].close(); } catch (e) { } });
    if (s.stream) s.stream.getTracks().forEach(function (t) { try { t.onended = null; t.stop(); } catch (e) { } });
    try { sb.removeChannel(s.ch); } catch (e) { }
    if (endLive && s.role === "b" && s.live) { try { sb.rpc("stop_live", { p_match: s.id }); } catch (e) { } }
  }
  window.addEventListener("hashchange", function () { if (S && !/^#\/live\//.test(location.hash)) cleanup(true); });
  window.addEventListener("pagehide", function () { cleanup(true); });

  views["/live"] = async function (id) {
    if (S) cleanup(true);
    var r = await sb.from("matches").select("id,p1,p2,status,live_url,live_since,live_by,tournament_id,a:profiles!matches_p1_fkey(username),b:profiles!matches_p2_fkey(username),tournaments(name,host_id)").eq("id", id).maybeSingle();
    var m = r.data; if (!m) return '<h1>Live match</h1><div class="empty">Match not found.</div><p><a class="btn alt" href="#/tournaments">Back</a></p>';
    var can = user && (user.id === m.p1 || user.id === m.p2 || (m.tournaments && m.tournaments.host_id === user.id) || (typeof isAdmin !== "undefined" && isAdmin));
    setTimeout(function () { init(m, !!can); }, 0);
    var title = E(m.a && m.a.username) + ' vs ' + E(m.b && m.b.username);
    var canScreen = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
    var controls = can ? (
      '<div class="rm-ctl" id="rmCtl"><p class="muted sm">' + (canScreen ? "Share your game screen, or use your camera." : "Phones cannot share the screen from a browser, so use your camera and point it at the game screen.") + '</p>' +
      (canScreen ? '<button class="btn wide" id="rmScreen">🖥️ Share my screen</button>' : "") +
      '<button class="btn ' + (canScreen ? "alt " : "") + 'wide" id="rmCam">📷 Use my camera</button>' +
      '<label class="rm-mic"><input type="checkbox" id="rmMic" checked> Include my voice</label></div>') : "";
    return '<h1>🔴 ' + title + '</h1><p class="muted">' + E(m.tournaments && m.tournaments.name) + '</p>' +
      '<div class="rm-stage"><video id="rmVid" autoplay playsinline muted></video><div class="rm-msg" id="rmMsg">Connecting…</div><button class="btn sm rm-unmute" id="rmUnmute" hidden>🔊 Tap for sound</button></div>' +
      '<div class="rm-bar"><span id="rmCount"></span><button class="btn sm alt" id="rmStop" hidden>⏹ Stop broadcast</button></div>' + controls +
      '<p><a class="btn sm alt" href="#/mc/' + E(id) + '">💬 Match chat</a> <a class="btn sm alt" href="#/m/' + E(m.tournament_id) + '">Fixtures</a></p>';
  };

  function $(id) { return document.getElementById(id); }
  function say(t) { var e = $("rmMsg"); if (e) { e.textContent = t; e.hidden = !t; } }

  function init(m, can) {
    var id = m.id, me = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)), ch = sb.channel("live-" + id, { config: { broadcast: { self: false } } });
    var s = S = { id: id, me: me, ch: ch, peers: {}, role: "v", live: false, send: function (p) { ch.send({ type: "broadcast", event: "sig", payload: JSON.parse(JSON.stringify(p)) }); } };
    var video = $("rmVid");
    ch.on("broadcast", { event: "sig" }, function (x) { var p = x.payload || {}; if (S === s) (s.role === "b" ? onB : onV)(p); });
    ch.subscribe(function (st) { if (st === "SUBSCRIBED" && S === s && s.role === "v") startViewer(); });

    /* ----- viewer ----- */
    var pending = [], pc = null, got = false;
    function startViewer() {
      say("Waiting for the broadcast to start…");
      var ask = function () { if (!got) s.send({ t: "join", from: me }); };
      ask(); s.joinTimer = setInterval(ask, 3000);
    }
    async function onV(p) {
      if (p.t === "ready") { if (!got) s.send({ t: "join", from: me }); return; }
      if (p.to !== me && p.t !== "end") return;
      if (p.t === "full") { say("This broadcast is full. Try the match chat for updates."); clearInterval(s.joinTimer); return; }
      if (p.t === "end") { got = false; if (pc) { try { pc.close(); } catch (e) { } pc = null; } video.srcObject = null; say("The broadcast has ended."); return; }
      if (p.t === "offer" && !got) {
        got = true; clearInterval(s.joinTimer); say("Connecting to the broadcaster…");
        pc = new RTCPeerConnection(ICE); s.peers.b = pc;
        pc.ontrack = function (e) { video.srcObject = e.streams[0]; say(""); video.play().catch(function () { }); var u = $("rmUnmute"); if (u) u.hidden = false; };
        pc.onicecandidate = function (e) { if (e.candidate) s.send({ t: "ice", to: p.from, from: me, c: e.candidate }); };
        pc.onconnectionstatechange = function () { if (pc && (pc.connectionState === "failed")) { say("Could not connect. Your network may block live video. Try Wi-Fi."); got = false; s.joinTimer = setInterval(function () { if (!got) s.send({ t: "join", from: me }); }, 3000); } };
        await pc.setRemoteDescription(p.sdp);
        pending.splice(0).forEach(function (c) { pc.addIceCandidate(c).catch(function () { }); });
        var ans = await pc.createAnswer(); await pc.setLocalDescription(ans);
        s.send({ t: "answer", to: p.from, from: me, sdp: pc.localDescription });
      } else if (p.t === "ice") {
        if (pc && pc.remoteDescription) pc.addIceCandidate(p.c).catch(function () { }); else pending.push(p.c);
      }
    }

    /* ----- broadcaster ----- */
    async function onB(p) {
      if (p.t === "join" && s.stream) {
        if (Object.keys(s.peers).length >= MAX && !s.peers[p.from]) return s.send({ t: "full", to: p.from });
        if (s.peers[p.from]) { try { s.peers[p.from].close(); } catch (e) { } }
        var pc2 = new RTCPeerConnection(ICE); s.peers[p.from] = pc2;
        s.stream.getTracks().forEach(function (t) { pc2.addTrack(t, s.stream); });
        pc2.onicecandidate = function (e) { if (e.candidate) s.send({ t: "ice", to: p.from, from: me, c: e.candidate }); };
        pc2.onconnectionstatechange = function () { if (["failed", "closed", "disconnected"].indexOf(pc2.connectionState) > -1 && s.peers[p.from] === pc2) { delete s.peers[p.from]; } count(); };
        var off = await pc2.createOffer(); await pc2.setLocalDescription(off);
        s.send({ t: "offer", to: p.from, from: me, sdp: pc2.localDescription });
      } else if (p.t === "answer" && p.to === me && s.peers[p.from]) {
        s.peers[p.from].setRemoteDescription(p.sdp).catch(function () { }); setTimeout(count, 1500);
      } else if (p.t === "ice" && p.to === me && s.peers[p.from]) {
        s.peers[p.from].addIceCandidate(p.c).catch(function () { });
      }
    }
    function count() {
      var n = Object.keys(s.peers).filter(function (k) { return s.peers[k].connectionState === "connected"; }).length;
      var e = $("rmCount"); if (e) e.textContent = s.role === "b" ? "👀 " + n + " watching (max " + MAX + ")" : "";
    }
    async function begin(kind) {
      var ctl = $("rmCtl"), mic = $("rmMic") && $("rmMic").checked, stream;
      try {
        if (kind === "screen") {
          stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
          if (mic) { try { var ms = await navigator.mediaDevices.getUserMedia({ audio: true }); ms.getAudioTracks().forEach(function (t) { stream.addTrack(t); }); } catch (e) { } }
        } else {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: !!mic });
        }
      } catch (e) { say("Could not start: " + (e && e.name === "NotAllowedError" ? "you did not allow sharing." : "your device cannot share.")); return; }
      var r = await sb.rpc("go_live", { p_match: id, p_url: null });
      if (r.error) { stream.getTracks().forEach(function (t) { t.stop(); }); say(r.error.message); return; }
      s.role = "b"; s.stream = stream; s.live = true; clearInterval(s.joinTimer);
      video.srcObject = stream; video.muted = true; video.play().catch(function () { });
      say(""); if (ctl) ctl.hidden = true; $("rmStop").hidden = false; count();
      stream.getVideoTracks().forEach(function (t) { t.onended = function () { stop(); }; });
      s.send({ t: "ready" });
    }
    function stop() { cleanup(true); location.hash = "#/mc/" + id; }
    if (can) {
      var sc = $("rmScreen"), cm = $("rmCam"), sp = $("rmStop");
      if (sc) sc.onclick = function () { begin("screen"); };
      if (cm) cm.onclick = function () { begin("cam"); };
      if (sp) sp.onclick = stop;
    }
    var um = $("rmUnmute"); if (um) um.onclick = function () { video.muted = false; video.play().catch(function () { }); um.hidden = true; };
    if (can) say("Choose how to share, then you are live.");
  }
  if (typeof route === "function") route();
})();
