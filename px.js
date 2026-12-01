/* px: result screenshot proofs on the match chat page, player search page, WhatsApp share on tournaments.
   Needs the match_proofs table + private "match-proofs" bucket (supabase_schema_v8_proofs_refunds_payouts.sql). */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  var toast = function (m) { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  var E = function (s) { return esc(s); };
  var BUCKET = "match-proofs";
  var setup = function (e) { return /relation|does not exist|schema cache|bucket|policy|row-level/i.test((e && e.message) || ""); };

  /* ---------- screenshot proofs ---------- */
  var oMC = views["/mc"];
  if (oMC) views["/mc"] = async function (id) {
    var h = await oMC(id);
    if (h.indexOf('id="chatbox"') < 0) return h;
    setTimeout(function () { loadProofs(id); }, 0);
    return h + '<h3>Result screenshots</h3><p class="help">Playing a match? Add a screenshot of the final score so nobody can argue. Up to 3 per player.</p>' +
      '<div id="proofs" data-id="' + E(id) + '"><p class="muted">Loading…</p></div>' +
      '<label class="btn alt px-add">📷 Add screenshot<input type="file" id="proofIn" accept="image/*" hidden></label>';
  };
  async function loadProofs(id) {
    var box = document.getElementById("proofs"); if (!box) return;
    var r = await sb.from("match_proofs").select("id,user_id,path,created_at,profiles(username)").eq("match_id", id).order("created_at");
    if (r.error) { box.innerHTML = '<p class="muted">' + (setup(r.error) ? "Screenshots are not switched on yet." : E(r.error.message)) + '</p>'; return; }
    var rows = r.data || []; if (!rows.length) { box.innerHTML = '<p class="muted">No screenshots yet.</p>'; return; }
    var s = await sb.storage.from(BUCKET).createSignedUrls(rows.map(function (x) { return x.path; }), 3600);
    var url = {}; (s.data || []).forEach(function (x) { if (x.signedUrl) url[x.path] = x.signedUrl; });
    box.innerHTML = '<div class="px-grid">' + rows.map(function (x) {
      var u = url[x.path]; var mine = user && x.user_id === user.id;
      return '<figure>' + (u ? '<a href="' + E(u) + '" target="_blank" rel="noopener"><img loading="lazy" alt="Screenshot by ' + E(x.profiles && x.profiles.username) + '" src="' + E(u) + '"></a>' : '<div class="px-miss">Unavailable</div>') +
        '<figcaption>' + E(x.profiles && x.profiles.username) + (mine ? ' <button class="px-del" data-pdel="' + x.id + '" data-path="' + E(x.path) + '">Delete</button>' : "") + '</figcaption></figure>';
    }).join("") + '</div>';
  }
  async function shrink(file) {
    var bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    var cv = document.createElement("canvas"); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    return new Promise(function (ok) { cv.toBlob(ok, "image/jpeg", 0.82); });
  }
  document.addEventListener("change", async function (e) {
    if (e.target.id !== "proofIn") return;
    var f = e.target.files[0], box = document.getElementById("proofs"); e.target.value = "";
    if (!f || !box || !user) return;
    if (!/^image\//.test(f.type)) return toast("Please choose a picture.");
    toast("Uploading…");
    try {
      var blob = await shrink(f), id = box.dataset.id, path = id + "/" + user.id + "-" + Date.now() + ".jpg";
      var up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg" });
      if (up.error) return toast(setup(up.error) ? "Screenshots are not switched on yet." : up.error.message);
      var ins = await sb.from("match_proofs").insert({ match_id: id, user_id: user.id, path: path });
      if (ins.error) { await sb.storage.from(BUCKET).remove([path]); return toast(ins.error.message); }
      toast("Screenshot added"); loadProofs(id);
    } catch (x) { toast("Could not add that picture."); }
  });
  document.addEventListener("click", async function (e) {
    var b = e.target.closest("[data-pdel]"); if (!b) return;
    if (!confirm("Delete this screenshot?")) return;
    var r = await sb.from("match_proofs").delete().eq("id", b.dataset.pdel);
    if (r.error) return toast(r.error.message);
    await sb.storage.from(BUCKET).remove([b.dataset.path]);
    var box = document.getElementById("proofs"); if (box) loadProofs(box.dataset.id);
  });

  /* ---------- player search ---------- */
  views["/players"] = async function () {
    setTimeout(initPlayers, 0);
    return '<h1>Players</h1><p class="help">Find a player to see their rating, wins and badges.</p>' +
      '<input id="pl-q" placeholder="Search by username" aria-label="Search players" autocomplete="off"><div id="pl-list" class="px-plist"><p class="muted">Loading…</p></div>';
  };
  async function initPlayers() {
    var list = document.getElementById("pl-list"), q = document.getElementById("pl-q"); if (!list) return;
    var r = await sb.from("profiles").select("id,username,elo,suspended").order("elo", { ascending: false, nullsFirst: false }).limit(300);
    if (r.error) { list.innerHTML = '<div class="empty">' + E(r.error.message) + '</div>'; return; }
    var all = (r.data || []).filter(function (p) { return !p.suspended; });
    var draw = function () {
      var t = q.value.trim().toLowerCase();
      var rows = all.map(function (p, i) { return { p: p, rank: i + 1 }; }).filter(function (x) { return !t || x.p.username.toLowerCase().indexOf(t) > -1; }).slice(0, 60);
      list.innerHTML = rows.map(function (x) {
        return '<a class="card px-pl" href="#/p/' + E(x.p.id) + '"><span class="px-rk">#' + x.rank + '</span><b>' + E(x.p.username) + '</b><span class="muted">Rating ' + E(x.p.elo || 1000) + '</span></a>';
      }).join("") || '<div class="empty">No player with that name.</div>';
    };
    q.oninput = draw; draw();
  }
  var oLB = views["/leaderboard"];
  if (oLB) views["/leaderboard"] = async function () {
    var h = await oLB.apply(this, arguments);
    return h.replace("</h1>", '</h1><p><a class="btn sm alt" href="#/players">🔎 Find a player</a></p>');
  };

  /* ---------- WhatsApp on tournament page ---------- */
  var oT = views["/t"];
  views["/t"] = async function (id) {
    var h = await oT.apply(this, arguments);
    var m = /<h1[^>]*>(.*?)<\/h1>/.exec(h); if (!m || h.indexOf("px-wa") > -1) return h;
    var name = m[1].replace(/<[^>]+>/g, "");
    var u = location.origin + location.pathname + "#/t/" + id;
    var a = '<p class="px-wa"><a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent("Join " + name + " on GAME BOI: " + u) + '">💬 Share on WhatsApp</a></p>';
    return h.replace(m[0], m[0] + a);
  };
  if (typeof route === "function") route();
})();
