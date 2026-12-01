/* v9: match poster generator. Loads after v8.js. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  var toast = function (m) { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  var when = function (d) { return new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); };
  var dateOnly = function (d) { return new Date(d).toLocaleDateString([], { weekday: "short", day: "numeric", month: "long", year: "numeric" }); };
  var E = function (s) { return esc(s); };
  var tab = "home";

  document.addEventListener("click", function (e) {
    var b = e.target.closest('[data-a9="poster"]');
    if (b) openPoster(b.dataset.mid, b.dataset.tid);
  });

  /* ================= MATCH POSTERS ================= */
  var THEMES = {
    green:  { name: "Neon green", a: "#39ff14", b: "#0b3d1a", bg: "#05070d" },
    blue:   { name: "Electric blue", a: "#38bdf8", b: "#0c2a4a", bg: "#04060f" },
    gold:   { name: "Gold", a: "#fbbf24", b: "#4a3406", bg: "#0a0805" },
    pink:   { name: "Hot pink", a: "#ff3d9a", b: "#4a0c2c", bg: "#0a040a" }
  };
  var posterState = null;

  function fit(ctx, text, maxW, size, weight) {
    var s = size;
    do { ctx.font = weight + " " + s + "px Impact, 'Arial Black', Arial, sans-serif"; s -= 4; } while (ctx.measureText(text).width > maxW && s > 28);
  }
  function drawPotw(cv, d, th) {
    var W = 1080, H = 1350, c = cv.getContext("2d"); cv.width = W; cv.height = H;
    c.fillStyle = th.bg; c.fillRect(0, 0, W, H);
    var g = c.createRadialGradient(W / 2, 640, 40, W / 2, 640, 860); g.addColorStop(0, th.b); g.addColorStop(1, th.bg); c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.save(); c.globalAlpha = 0.07; c.strokeStyle = th.a; c.lineWidth = 2;
    for (var i = -H; i < W; i += 54) { c.beginPath(); c.moveTo(i, H); c.lineTo(i + H, 0); c.stroke(); }
    c.restore();
    c.fillStyle = th.a; c.fillRect(0, 0, W, 16); c.fillRect(0, H - 16, W, 16);
    c.textAlign = "center"; c.textBaseline = "alphabetic";
    c.fillStyle = th.a; fit(c, "GAME BOI", 900, 56, ""); c.fillText("GAME BOI", W / 2, 95);
    c.fillStyle = "#fff"; fit(c, "PLAYER OF THE WEEK", 960, 104, ""); c.fillText("PLAYER OF THE WEEK", W / 2, 230);
    c.fillStyle = "rgba(255,255,255,.7)"; c.font = "32px Arial, sans-serif"; c.fillText(d.range, W / 2, 285);
    // crown
    c.save(); c.translate(W / 2, 330); c.fillStyle = th.a; c.beginPath();
    c.moveTo(-70, 70); c.lineTo(-85, 0); c.lineTo(-35, 35); c.lineTo(0, -25); c.lineTo(35, 35); c.lineTo(85, 0); c.lineTo(70, 70); c.closePath(); c.fill(); c.restore();
    // avatar
    var cx = W / 2, cy = 640, R = 190;
    c.fillStyle = th.a; c.beginPath(); c.arc(cx, cy, R + 14, 0, 7); c.fill();
    if (d.img) {
      c.save(); c.beginPath(); c.arc(cx, cy, R, 0, 7); c.clip();
      var k = Math.max(2 * R / d.img.width, 2 * R / d.img.height), w = d.img.width * k, h = d.img.height * k;
      c.drawImage(d.img, cx - w / 2, cy - h / 2, w, h); c.restore();
    } else {
      c.fillStyle = th.b; c.beginPath(); c.arc(cx, cy, R, 0, 7); c.fill();
      c.fillStyle = th.a; c.font = "bold 220px Arial, sans-serif"; c.fillText((d.player || "?").charAt(0).toUpperCase(), cx, cy + 75);
    }
    c.fillStyle = "#fff"; fit(c, d.player.toUpperCase(), 940, 120, ""); c.fillText(d.player.toUpperCase(), W / 2, 960);
    var st = [[d.wins, "WINS"], [d.draws, "DRAWS"], [d.losses, "LOSSES"], [d.gd, "GOAL DIFF"]];
    st.forEach(function (x, i) {
      var bx = 60 + i * 240;
      c.fillStyle = "rgba(255,255,255,.06)"; c.fillRect(bx, 1010, 220, 140);
      c.fillStyle = th.a; c.fillRect(bx, 1010, 220, 8);
      c.fillStyle = "#fff"; c.font = "bold 64px Arial, sans-serif"; c.fillText(String(x[0]), bx + 110, 1092);
      c.fillStyle = "rgba(255,255,255,.65)"; c.font = "bold 22px Arial, sans-serif"; c.fillText(x[1], bx + 110, 1132);
    });
    c.fillStyle = th.a; c.font = "bold 40px Arial, sans-serif"; c.fillText("PLAY. COMPETE. WIN.", W / 2, H - 100);
    c.fillStyle = "rgba(255,255,255,.55)"; c.font = "26px Arial, sans-serif"; c.fillText("Join free: " + d.url.replace(/^https?:\/\//, ""), W / 2, H - 55);
  }

  /* Football pitch background (mowed stripes, white markings) and a ball */
  function drawPitch(c, W, H) {
    for (var y = 0, k = 0; y < H; y += 90, k++) { c.fillStyle = k % 2 ? "#228b34" : "#1b7a2b"; c.fillRect(0, y, W, 90); }
    c.save(); c.strokeStyle = "rgba(255,255,255,.75)"; c.lineWidth = 6;
    c.strokeRect(40, 40, W - 80, H - 80);
    c.beginPath(); c.moveTo(40, H / 2); c.lineTo(W - 40, H / 2); c.stroke();
    c.beginPath(); c.arc(W / 2, H / 2, 160, 0, 7); c.stroke();
    c.fillStyle = "rgba(255,255,255,.55)"; c.beginPath(); c.arc(W / 2, H / 2, 10, 0, 7); c.fill();
    c.strokeRect(W / 2 - 280, 40, 560, 200); c.strokeRect(W / 2 - 130, 40, 260, 80);
    c.strokeRect(W / 2 - 280, H - 240, 560, 200); c.strokeRect(W / 2 - 130, H - 120, 260, 80);
    c.restore();
    var g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "rgba(2,10,5,.5)"); g.addColorStop(.5, "rgba(2,10,5,.22)"); g.addColorStop(1, "rgba(2,10,5,.6)");
    c.fillStyle = g; c.fillRect(0, 0, W, H);
  }
  function drawBall(c, x, y, R) {
    c.save();
    c.fillStyle = "rgba(0,0,0,.35)"; c.beginPath(); c.ellipse(x + R * .15, y + R * 1.02, R * .95, R * .22, 0, 0, 7); c.fill();
    var g = c.createRadialGradient(x - R * .3, y - R * .35, R * .1, x, y, R); g.addColorStop(0, "#fff"); g.addColorStop(1, "#cfd6dc");
    c.fillStyle = g; c.beginPath(); c.arc(x, y, R, 0, 7); c.fill();
    c.beginPath(); c.arc(x, y, R, 0, 7); c.clip();
    c.fillStyle = "#111"; c.strokeStyle = "#111"; c.lineWidth = R * .035;
    var pent = function (cx, cy, r, rot) { c.beginPath(); for (var i = 0; i < 5; i++) { var a = rot + i * 2 * Math.PI / 5; c.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); } c.closePath(); c.fill(); };
    pent(x, y, R * .3, -Math.PI / 2);
    for (var i = 0; i < 5; i++) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / 5;
      c.beginPath(); c.moveTo(x + R * .3 * Math.cos(a), y + R * .3 * Math.sin(a)); c.lineTo(x + R * .62 * Math.cos(a), y + R * .62 * Math.sin(a)); c.stroke();
      pent(x + R * .98 * Math.cos(a), y + R * .98 * Math.sin(a), R * .34, a + Math.PI);
    }
    c.restore();
    c.strokeStyle = "rgba(0,0,0,.35)"; c.lineWidth = 3; c.beginPath(); c.arc(x, y, R, 0, 7); c.stroke();
  }

  function drawPoster(cv, d, th) {
    if (d.kind === "potw") return drawPotw(cv, d, th);
    var W = 1080, H = 1350, c = cv.getContext("2d"); cv.width = W; cv.height = H;
    drawPitch(c, W, H);
    c.fillStyle = th.a; c.fillRect(0, 0, W, 16); c.fillRect(0, H - 16, W, 16);
    c.textAlign = "center"; c.textBaseline = "alphabetic";
    c.fillStyle = th.a; fit(c, "GAME BOI", 900, 64, ""); c.fillText("GAME BOI", W / 2 + 40, 110);
    c.save(); c.translate(W / 2 - 205, 52); c.scale(1.1, 1.1); c.fillStyle = th.a; c.fill(new Path2D("M32 3l25 14v30L32 61 7 47V17z")); c.fillStyle = th.bg; c.fill(new Path2D("M32 8l20.5 11.5v25L32 56 11.5 44.5v-25z")); c.translate(12.2, 9.4); c.scale(0.62, 0.62); c.fillStyle = th.a; c.fill(new Path2D("M14 26h36a8 8 0 0 1 8 9l-2 9a5 5 0 0 1-9 1l-3-5H20l-3 5a5 5 0 0 1-9-1l-2-9a8 8 0 0 1 8-9z"), "nonzero"); c.restore();
    c.fillStyle = "rgba(255,255,255,.7)"; c.font = "30px Arial, sans-serif"; c.fillText(d.game.toUpperCase(), W / 2, 160);
    c.fillStyle = "#fff"; fit(c, d.round ? "MATCH DAY" : "TOURNAMENT", 900, 110, ""); c.fillText(d.round ? "MATCH DAY" : "TOURNAMENT", W / 2, 300);
    c.fillStyle = th.a; c.font = "bold 40px Arial, sans-serif"; c.fillText(d.round ? d.round.toUpperCase() : (d.format || "").toUpperCase(), W / 2, 360);
    // players
    var box = function (x, y, name, sub, img) {
      c.fillStyle = "rgba(4,10,8,.6)"; c.strokeStyle = th.a; c.lineWidth = 4;
      c.beginPath(); c.roundRect ? c.roundRect(x, y, 430, 300, 28) : c.rect(x, y, 430, 300); c.fill(); c.stroke();
      c.fillStyle = th.a; c.beginPath(); c.arc(x + 215, y + 90, 58, 0, 7); c.fill();
      if (img) {
        c.save(); c.beginPath(); c.arc(x + 215, y + 90, 52, 0, 7); c.clip();
        var k = Math.max(104 / img.width, 104 / img.height), w = img.width * k, hh = img.height * k;
        c.drawImage(img, x + 215 - w / 2, y + 90 - hh / 2, w, hh); c.restore();
      } else {
        c.fillStyle = th.bg; c.font = "bold 62px Arial, sans-serif"; c.fillText((name || "?").charAt(0).toUpperCase(), x + 215, y + 112);
      }
      c.fillStyle = "#fff"; fit(c, name.toUpperCase(), 380, 56, ""); c.fillText(name.toUpperCase(), x + 215, y + 215);
      c.fillStyle = "rgba(255,255,255,.65)"; c.font = "28px Arial, sans-serif"; c.fillText(sub, x + 215, y + 262);
    };
    if (d.p1) {
      box(50, 430, d.p1, d.e1 ? "Rating " + d.e1 : "", d.i1); box(600, 430, d.p2, d.e2 ? "Rating " + d.e2 : "", d.i2);
      c.fillStyle = th.a; c.beginPath(); c.arc(W / 2, 580, 62, 0, 7); c.fill();
      c.fillStyle = th.bg; c.font = "64px Impact, 'Arial Black', sans-serif"; c.fillText("VS", W / 2, 604);
    } else {
      c.fillStyle = "#fff"; fit(c, d.name.toUpperCase(), 940, 120, ""); c.fillText(d.name.toUpperCase(), W / 2, 600);
    }
    var y0 = d.p1 ? 800 : 700;
    if (d.p1) { c.fillStyle = "#fff"; fit(c, d.name.toUpperCase(), 940, 64, ""); c.fillText(d.name.toUpperCase(), W / 2, y0); y0 += 40; }
    // info chips
    var rows = [["WHEN", d.when], ["GAME", d.game]];
    rows.forEach(function (r, i) {
      var y = y0 + 60 + i * 120;
      c.fillStyle = "rgba(4,10,8,.6)"; c.fillRect(90, y, 900, 90);
      c.fillStyle = th.a; c.fillRect(90, y, 10, 90);
      c.textAlign = "left"; c.fillStyle = "rgba(255,255,255,.6)"; c.font = "bold 26px Arial, sans-serif"; c.fillText(r[0], 130, y + 56);
      c.textAlign = "right"; c.fillStyle = "#fff"; fit(c, r[1], 620, 44, ""); c.fillText(r[1], 960, y + 62);
    });
    c.textAlign = "center";
    drawBall(c, 930, 1195, 78);
    c.fillStyle = th.a; c.font = "bold 40px Arial, sans-serif"; c.fillText("PLAY. COMPETE. WIN.", W / 2 - 60, H - 100);
    c.fillStyle = "rgba(255,255,255,.75)"; c.font = "26px Arial, sans-serif"; c.fillText("Join free: " + d.url.replace(/^https?:\/\//, ""), W / 2 - 60, H - 55);
  }

  function loadImg(u) { return new Promise(function (ok) { if (!u) return ok(null); var im = new Image(); im.crossOrigin = "anonymous"; im.onload = function () { ok(im); }; im.onerror = function () { ok(null); }; setTimeout(function () { ok(null); }, 6000); im.src = u; }); }

  async function openPoster(mid, tid) {
    toast("Making your poster…");
    var m = null, t = null, a = null, b = null;
    if (mid) {
      var mr = await sb.from("matches").select("id,round,p1,p2,tournament_id").eq("id", mid).single(); m = mr.data; tid = m && m.tournament_id;
    }
    var tr = await sb.from("tournaments").select("name,format,start_at,entry_fee,prize_pool,currency,games(name)").eq("id", tid).single(); t = tr.data;
    if (!t) { toast("Could not load this tournament."); return; }
    if (m && m.p1 && m.p2) {
      var pr = await sb.from("profiles").select("id,username,elo,avatar_url").in("id", [m.p1, m.p2]).limit(2);
      (pr.data || []).forEach(function (p) { if (p.id === m.p1) a = p; if (p.id === m.p2) b = p; });
    }
    var imgs = await Promise.all([loadImg(a && a.avatar_url), loadImg(b && b.avatar_url)]);
    var cur = t.currency || "SLE";
    posterState = {
      d: {
        game: (t.games && t.games.name) || "eFootball", name: t.name, format: t.format, round: m ? "Round " + m.round : "",
        p1: a ? a.username : "", p2: b ? b.username : "", e1: a && a.elo, e2: b && b.elo, i1: imgs[0], i2: imgs[1],
        when: dateOnly(t.start_at), prize: Number(t.prize_pool) ? Number(t.prize_pool).toLocaleString() + " " + cur : "Glory",
        fee: Number(t.entry_fee) ? Number(t.entry_fee).toLocaleString() + " " + cur : "FREE", url: location.origin + location.pathname + "#/t/" + tid
      }, theme: "green"
    };
    showPoster();
  }

  function showPoster() {
    var ov = document.createElement("div"); ov.className = "p9ov";
    ov.innerHTML = '<div class="p9box" role="dialog" aria-label="Poster"><button class="p9x" aria-label="Close">×</button><h3>Your poster is ready</h3><canvas id="p9c"></canvas>' +
      '<div class="a9chips" id="p9th">' + Object.keys(THEMES).map(function (k) { return '<button data-k="' + k + '"' + (k === "green" ? ' class="on"' : "") + '>' + THEMES[k].name + '</button>'; }).join("") + '</div>' +
      '<div class="p9btns"><button class="btn wide" id="p9dl">Download picture</button><button class="btn alt wide" id="p9sh">Share</button></div><a class="btn alt wide" id="p9wa" target="_blank" rel="noopener">💬 Send on WhatsApp</a></div>';
    document.body.appendChild(ov);
    var cv = ov.querySelector("#p9c"), redraw = function () { drawPoster(cv, posterState.d, THEMES[posterState.theme]); };
    redraw();
    ov.querySelector("#p9wa").href = "https://wa.me/?text=" + encodeURIComponent((posterState.d.p1 ? posterState.d.p1 + " vs " + posterState.d.p2 + " - " : "") + posterState.d.name + " on GAME BOI. " + posterState.d.url);
    var close = function () { ov.remove(); };
    ov.addEventListener("click", function (e) { if (e.target === ov || e.target.closest(".p9x")) close(); var k = e.target.closest("#p9th button"); if (k) { posterState.theme = k.dataset.k; ov.querySelectorAll("#p9th button").forEach(function (x) { x.classList.toggle("on", x === k); }); redraw(); } });
    var fname = "gameboi-" + (posterState.d.p1 ? posterState.d.p1 + "-vs-" + posterState.d.p2 : posterState.d.name).replace(/[^A-Za-z0-9]+/g, "-").toLowerCase() + ".png";
    ov.querySelector("#p9dl").onclick = function () { cv.toBlob(function (bl) { var u = URL.createObjectURL(bl), l = document.createElement("a"); l.href = u; l.download = fname; l.click(); setTimeout(function () { URL.revokeObjectURL(u); }, 4000); toast("Saved"); }, "image/png"); };
    ov.querySelector("#p9sh").onclick = function () {
      cv.toBlob(function (bl) {
        var f = new File([bl], fname, { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [f] })) navigator.share({ files: [f], title: posterState.d.name, text: posterState.d.name + " on GAME BOI" }).catch(function () { });
        else if (navigator.share) navigator.share({ title: posterState.d.name, url: posterState.d.url }).catch(function () { });
        else { navigator.clipboard && navigator.clipboard.writeText(posterState.d.url); toast("Link copied. Use Download to save the picture."); }
      }, "image/png");
    };
  }

  window.GBpotwPoster = async function (row) {
    toast("Making your poster…");
    var pr = await sb.from("profiles").select("avatar_url").eq("id", row.user_id).maybeSingle();
    var img = await loadImg(pr.data && pr.data.avatar_url);
    var end = new Date(), start = new Date(Date.now() - 6 * 864e5), f = function (d) { return d.toLocaleDateString([], { day: "numeric", month: "short" }); };
    var gd = row.goals_for - row.goals_against;
    posterState = { theme: "green", d: { kind: "potw", name: "Player of the Week " + row.username, player: row.username, img: img, wins: row.wins, draws: row.draws, losses: row.losses,
      gd: (gd > 0 ? "+" : "") + gd, range: f(start) + " - " + f(end) + " " + end.getFullYear(), url: location.origin + location.pathname } };
    showPoster();
  };

  /* Add poster buttons on the fixtures page, and a tournament poster on the tournament page */
  var oM = views["/m"];
  views["/m"] = async function (id) {
    var h = await oM(id);
    var r = await sb.from("matches").select("id,round,p1,p2").eq("tournament_id", id).order("seq");
    var by = {}; (r.data || []).forEach(function (m) { (by[m.round] = by[m.round] || []).push(m); });
    var flat = Object.keys(by).map(Number).sort(function (x, y) { return x - y; }).flatMap(function (k) { return by[k]; });
    var box = document.createElement("div"); box.innerHTML = h;
    box.querySelectorAll(".match").forEach(function (c, i) {
      var m = flat[i]; if (m && m.p2) c.insertAdjacentHTML("beforeend", '<button class="btn sm alt" data-a9="poster" data-mid="' + m.id + '">🎨 Poster</button>');
    });
    var h1 = box.querySelector("h1");
    if (h1) h1.insertAdjacentHTML("afterend", '<p><button class="btn sm" data-a9="poster" data-tid="' + E(id) + '">🎨 Make tournament poster</button></p>');
    return box.innerHTML;
  };
  var oT = views["/t"];
  views["/t"] = async function (id) {
    var h = await oT(id);
    var box = document.createElement("div"); box.innerHTML = h;
    var h1 = box.querySelector("h1");
    if (h1 && !box.querySelector('[data-a9="poster"]')) h1.insertAdjacentHTML("afterend", '<p><button class="btn sm alt" data-a9="poster" data-tid="' + E(id) + '">🎨 Make poster</button></p>');
    return box.innerHTML;
  };
  if (typeof route === "function") route();
})();
