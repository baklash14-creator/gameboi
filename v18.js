/* GAME BOI v18: (1) hosts upload a tournament poster, shown on the tournament page and the tournament cards;
   (2) match predictions: pick the winner before a match is played, 3 points for a correct pick, leaderboard.
   Needs supabase_schema_v18_predictions_poster.sql. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  const toast = m => { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  const needSql = e => /predict|poster_url|prediction_board|match_crowd|schema cache|does not exist/i.test((e && e.message) || "");
  const safeImg = u => /^https:\/\//i.test(u || "") ? u : "";
  const wrap = h => { const b = document.createElement("div"); b.innerHTML = h; return b; };

  /* ---------- poster: show ---------- */
  const oT = views["/t"];
  if (oT) views["/t"] = async (id, ...r) => {
    const h = await oT(id, ...r);
    try {
      const t = await sb.from("tournaments").select("poster_url,name").eq("id", id).maybeSingle();
      const u = safeImg(t.data && t.data.poster_url); if (!u || typeof h !== "string") return h;
      const b = wrap(h), bn = b.querySelector(".banner"), img = `<figure class="pos-fig"><img src="${esc(u)}" alt="${esc(t.data.name)} poster" loading="lazy"></figure>`;
      if (bn) bn.insertAdjacentHTML("afterend", img); else b.insertAdjacentHTML("afterbegin", img);
      return b.innerHTML;
    } catch (e) { return h; }
  };
  if (typeof tcards === "function") {
    const oc = tcards;
    window.tcards = d => {
      const h = oc(d); try {
        const map = {}; (d || []).forEach(t => { if (t && t.poster_url && safeImg(t.poster_url)) map[t.id] = t.poster_url; });
        if (!Object.keys(map).length) return h;
        const b = wrap(h);
        b.querySelectorAll("a.card[href^='#/t/']").forEach(a => { const id = a.getAttribute("href").slice(4); if (map[id]) { const i = document.createElement("img"); i.className = "pos-th"; i.loading = "lazy"; i.alt = ""; i.src = map[id]; a.insertBefore(i, a.firstChild); } });
        return b.innerHTML;
      } catch (e) { return h; }
    };
  }

  /* ---------- poster: upload (host, on the fixtures page) ---------- */
  async function resize(file) {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1080 / Math.max(bmp.width, bmp.height)), cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    return new Promise(ok => cv.toBlob(ok, "image/jpeg", 0.86));
  }
  document.addEventListener("change", async e => {
    if (e.target.id !== "pos-in") return;
    const f = e.target.files[0], tid = e.target.dataset.tid; e.target.value = ""; if (!f || !user) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return toast("Please choose a JPG, PNG or WebP picture.");
    toast("Uploading poster…");
    try {
      const blob = await resize(f); if (!blob) return toast("Could not read that picture.");
      if (blob.size > 2000000) return toast("That picture is too big. Choose a smaller one.");
      const path = user.id + "/poster-" + tid + "-" + Date.now() + ".jpg";
      const up = await sb.storage.from("listing-images").upload(path, blob, { contentType: "image/jpeg" });
      if (up.error) return toast(up.error.message);
      const url = sb.storage.from("listing-images").getPublicUrl(path).data.publicUrl;
      const r = await sb.rpc("set_tournament_poster", { p_t: tid, p_url: url });
      if (r.error) return toast(needSql(r.error) ? "Poster upload is not set up yet (run the v18 SQL)." : r.error.message);
      toast("Poster saved"); route();
    } catch (x) { toast("Could not use that picture."); }
  });
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-pos-del]"); if (!b) return;
    const r = await sb.rpc("set_tournament_poster", { p_t: b.dataset.posDel, p_url: "" });
    toast(r.error ? r.error.message : "Poster removed"); if (!r.error) route();
  });

  /* ---------- predictions + poster card on #/m/<id> ---------- */
  const oM = views["/m"];
  views["/m"] = async (id, ...r) => {
    let h = await oM(id, ...r);
    if (typeof h !== "string") return h;
    try {
      const [t, ms] = await Promise.all([
        sb.from("tournaments").select("id,host_id,format,poster_url").eq("id", id).maybeSingle(),
        sb.from("matches").select("id,round,p1,p2,status,score1,score2,a:profiles!matches_p1_fkey(username),b:profiles!matches_p2_fkey(username)").eq("tournament_id", id).order("seq")]);
      if (!t.data) return h;
      let cards = "";
      const host = user && (t.data.host_id === user.id || (typeof isAdmin !== "undefined" && isAdmin === true));
      if (host) {
        const u = safeImg(t.data.poster_url);
        cards += `<div class="card pos-card"><b>Tournament poster</b><p class="muted sm">Upload a picture players see on the tournament page and list.</p>
          ${u ? `<img class="pos-prev" src="${esc(u)}" alt="Current poster">` : ""}
          <div class="pos-act"><label class="btn sm${u ? " alt" : ""}">${u ? "Change poster" : "Upload poster"}<input id="pos-in" type="file" accept="image/jpeg,image/png,image/webp" data-tid="${esc(id)}" hidden></label>${u ? `<button type="button" class="btn sm alt" data-pos-del="${esc(id)}">Remove</button>` : ""}</div></div>`;
      }
      const all = (ms.data || []).filter(m => m.p1 && m.p2);
      if (all.length) {
        let mine = {}, crowd = {}, off = false;
        if (user) { const p = await sb.rpc("my_predictions", { p_t: id }); if (p.error) off = needSql(p.error); else (p.data || []).forEach(x => { mine[x.match_id] = x; }); }
        const c = await sb.rpc("match_crowd", { p_t: id }); if (c.error) off = off || needSql(c.error); else (c.data || []).forEach(x => { crowd[x.match_id] = x; });
        if (!off) {
          const open = all.filter(m => m.status === "scheduled" && m.score1 === null && !(user && (m.p1 === user.id || m.p2 === user.id)));
          const done = all.filter(m => mine[m.id] && mine[m.id].points !== null);
          const nm = (m, k) => esc(((k === "p1" ? m.a : m.b) || {}).username || "Player");
          const row = m => {
            const my = mine[m.id], cr = crowd[m.id] || { p1: 0, draw: 0, p2: 0 }, tot = Number(cr.p1) + Number(cr.draw) + Number(cr.p2);
            const pct = k => tot ? Math.round(Number(cr[k]) * 100 / tot) + "%" : "";
            const btn = (k, label) => `<button type="button" class="pr-b${my && my.pick === k ? " on" : ""}" data-pr="${k}" data-m="${esc(m.id)}">${label}${my && tot ? `<small>${pct(k)}</small>` : ""}</button>`;
            return `<div class="pr-row"><div class="pr-vs"><b>${nm(m, "p1")}</b> <span>vs</span> <b>${nm(m, "p2")}</b></div><div class="pr-opts">${btn("p1", nm(m, "p1"))}${t.data.format === "league" ? btn("draw", "Draw") : ""}${btn("p2", nm(m, "p2"))}</div></div>`;
          };
          const res = m => { const my = mine[m.id]; return `<div class="pr-done"><span>${nm(m, "p1")} ${esc(m.score1)}–${esc(m.score2)} ${nm(m, "p2")}</span><b class="${my.points ? "ok" : "no"}">${my.points ? "+3 correct" : "0 wrong"}</b></div>`; };
          cards += `<div class="card pr-card" id="pr-card"><div class="pr-h"><b>Predict the winners</b><a href="#/predictions">Leaderboard &rarr;</a></div>
            <p class="muted sm">Pick the winner before the match is played. 3 points for every correct pick.</p>
            ${user ? "" : `<p><a class="btn sm" href="#/login">Log in to predict</a></p>`}
            ${open.length ? (user ? open.map(row).join("") : "") : `<p class="muted sm">No matches open for predictions right now.</p>`}
            ${done.length ? `<h4>Your results</h4>${done.map(res).join("")}` : ""}</div>`;
        }
      }
      if (cards) { const i = h.search(/<div class="match"|<h3/); h = i >= 0 ? h.slice(0, i) + cards + h.slice(i) : h + cards; }
    } catch (e) { /* never break the page */ }
    return h;
  };
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-pr]"); if (!b) return;
    if (!user) { location.hash = "#/login"; return; }
    b.disabled = true;
    const r = await sb.rpc("predict", { p_match: b.dataset.m, p_pick: b.dataset.pr });
    if (r.error) { b.disabled = false; return toast(needSql(r.error) ? "Predictions are not set up yet (run the v18 SQL)." : r.error.message); }
    toast("Prediction saved"); route();
  });

  /* ---------- leaderboard page #/predictions ---------- */
  views["/predictions"] = async () => {
    const r = await sb.rpc("prediction_board", { p_t: null });
    if (r.error) return msg(needSql(r.error) ? "Predictions are not set up yet." : r.error.message);
    const rows = r.data || [];
    return `<h1>Prediction leaderboard</h1><p class="muted">Pick match winners on any tournament page. 3 points for a correct pick.</p>` +
      (rows.length ? `<div class="pr-board">${rows.map((x, i) => `<div class="pr-lr${user && x.user_id === user.id ? " me" : ""}"><span class="pr-rk">${i + 1}</span><b>${esc(x.username)}</b><span class="muted sm">${esc(x.correct)}/${esc(x.total)} correct</span><span class="pr-pts">${esc(x.points)}<small> pts</small></span></div>`).join("")}</div>` : `<div class="empty">No scored predictions yet. Make a pick, then check back after the match.</div>`);
  };
})();
