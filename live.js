/* live.js: "LIVE NOW" for matches. Players paste the link of a live video (YouTube, Facebook, TikTok, Twitch, Instagram, Kick);
   everyone in the tournament is told, and a red LIVE badge + Watch button shows on the fixtures and the home page. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  var E = function (s) { return esc(s); };
  var toast = function (m) { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  var isLive = function (m) { return m && m.live_url && m.live_since && Date.now() - new Date(m.live_since).getTime() < 6 * 3600e3; };
  var setup = function (e) { return /function|schema cache|column/i.test((e && e.message) || ""); };

  var tgt = function (u) { return String(u).charAt(0) === "#" ? "" : ' target="_blank" rel="noopener"'; };
  function liveBtns(m, canLive) {
    if (isLive(m)) return '<a class="btn sm live-watch"' + tgt(m.live_url) + ' href="' + E(m.live_url) + '"><i class="live-dot"></i> LIVE · Watch</a>' +
      (canLive ? '<button class="btn sm alt" data-endlive="' + m.id + '">End live</button>' : "");
    return canLive && m.p2 && m.status === "scheduled" ? '<button class="btn sm alt" data-golive="' + m.id + '">🔴 Go live</button>' : "";
  }

  /* fixtures page */
  var oM = views["/m"];
  if (oM) views["/m"] = async function (id) {
    var out = await Promise.all([oM.apply(this, arguments),
      sb.from("matches").select("id,round,p1,p2,status,live_url,live_since").eq("tournament_id", id).order("seq"),
      sb.from("tournaments").select("host_id").eq("id", id).maybeSingle()]);
    var h = out[0]; if (out[1].error || !user) return h;
    var by = {}; (out[1].data || []).forEach(function (m) { (by[m.round] = by[m.round] || []).push(m); });
    var flat = Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).flatMap(function (k) { return by[k]; });
    var host = out[2].data && out[2].data.host_id === user.id;
    var box = document.createElement("div"); box.innerHTML = h;
    box.querySelectorAll(".match").forEach(function (c, i) {
      var m = flat[i]; if (!m) return;
      var can = host || m.p1 === user.id || m.p2 === user.id || (typeof isAdmin !== "undefined" && isAdmin);
      var b = liveBtns(m, can); if (!b) return;
      if (isLive(m)) c.classList.add("is-live");
      c.insertAdjacentHTML("beforeend", b);
    });
    return box.innerHTML;
  };

  /* match chat page */
  var oC = views["/mc"];
  if (oC) views["/mc"] = async function (id) {
    var out = await Promise.all([oC.apply(this, arguments), sb.from("matches").select("id,p1,p2,status,live_url,live_since,tournaments(host_id)").eq("id", id).maybeSingle()]);
    var h = out[0], m = out[1].data; if (!m || !user) return h;
    var can = m.p1 === user.id || m.p2 === user.id || (m.tournaments && m.tournaments.host_id === user.id) || (typeof isAdmin !== "undefined" && isAdmin);
    if (!can) return isLive(m) ? h.replace("</h1>", "</h1><p>" + liveBtns(m, false) + "</p>") : h;
    var b = liveBtns(m, true);
    return b ? h.replace("</h1>", '</h1><div class="live-box">' + (isLive(m) ? "" : '<small>Show this match to everyone with a live video.</small>') + b + '</div>') : h;
  };

  /* home page strip */
  var oH = views["/"];
  views["/"] = async function () {
    var out = await Promise.all([oH.apply(this, arguments),
      sb.from("matches").select("id,live_url,live_since,tournaments(name),a:profiles!matches_p1_fkey(username),b:profiles!matches_p2_fkey(username)")
        .not("live_url", "is", null).gt("live_since", new Date(Date.now() - 6 * 3600e3).toISOString()).order("live_since", { ascending: false }).limit(5)]);
    var h = out[0], rows = out[1].data || []; if (out[1].error || !rows.length) return h;
    var strip = '<div class="live-strip"><h3><i class="live-dot"></i> Live now</h3>' + rows.map(function (m) {
      return '<div class="live-row"><span><b>' + E(m.a && m.a.username) + ' vs ' + E(m.b && m.b.username) + '</b><small>' + E(m.tournaments && m.tournaments.name) + '</small></span><a class="btn sm live-watch"' + tgt(m.live_url) + ' href="' + E(m.live_url) + '">Watch</a></div>';
    }).join("") + '</div>';
    var i = h.indexOf('<div class="sec"><h2>Featured games');
    return i > -1 ? h.slice(0, i) + strip + h.slice(i) : h + strip;
  };

  /* go live sheet */
  function sheet(id) {
    var s = document.createElement("div"); s.className = "ms-ov";
    s.innerHTML = '<div class="ms-box" role="dialog" aria-label="Go live"><div class="ms-grab"></div><button class="ms-x" aria-label="Close">×</button><h3>🔴 Go live</h3>' +
      '<p class="muted sm">Show your match to everyone inside Game Boi. No link needed.</p>' +
      '<a class="btn wide" id="liveApp" href="#/live/' + E(id) + '">📺 Go live in Game Boi</a>' +
      '<p class="live-or">or use a link from YouTube, Facebook or TikTok</p>' +
      '<input id="liveUrl" type="url" inputmode="url" placeholder="https://… (live video link)" autocomplete="off"><p class="muted sm" id="liveErr"></p><button class="btn alt wide" id="liveGo">Start with this link</button></div>';
    document.body.appendChild(s);
    var close = function () { s.remove(); };
    s.addEventListener("click", async function (e) {
      if (e.target === s || e.target.closest(".ms-x") || e.target.closest("#liveApp")) return close();
      if (e.target.id === "liveGo") {
        var btn = e.target; btn.disabled = true;
        var r = await sb.rpc("go_live", { p_match: id, p_url: s.querySelector("#liveUrl").value });
        if (r.error) { btn.disabled = false; s.querySelector("#liveErr").textContent = setup(r.error) ? "Live matches are not switched on yet." : r.error.message; return; }
        close(); toast("You are live! Players have been told."); route();
      }
    });
    setTimeout(function () { var i = s.querySelector("#liveUrl"); i && i.focus(); }, 50);
  }
  document.addEventListener("click", async function (e) {
    var g = e.target.closest("[data-golive]"); if (g) return sheet(g.dataset.golive);
    var x = e.target.closest("[data-endlive]");
    if (x) { var r = await sb.rpc("stop_live", { p_match: x.dataset.endlive }); if (r.error) return toast(r.error.message); toast("Live ended"); route(); }
  });
  if (typeof route === "function") route();
})();
