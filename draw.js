/* GAME BOI v19: group stage + live draw.
   Fixtures page (#/m/<id>): the host picks teams per group and how many go through, then taps "Start live draw".
   The draw is decided on the server (draw_groups), then #/draw/<id> reveals it team by team with an animation.
   Other people who open #/draw/<id> follow the same reveal live (Supabase Realtime broadcast).
   After the group matches are all verified the host taps "Start knockout". Needs supabase_schema_v19_group_stage.sql. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  const toast = m => { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  const needSql = e => /group_phase|draw_groups|group_table|tournament_groups|start_knockout|schema cache|does not exist/i.test((e && e.message) || "");
  const hue = s => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const wrap = h => { const b = document.createElement("div"); b.innerHTML = h; return b; };
  const reduce = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  const safeUrl = u => /^https:\/\//i.test(u || "") ? u : "";
  const av = (url, name) => safeUrl(url) ? `<img class="gd-av" src="${esc(safeUrl(url))}" alt="" loading="lazy">` : `<span class="gd-av gd-fb" style="--h:${hue(name)}">${esc(String(name || "?").trim().charAt(0).toUpperCase())}</span>`;
  const pending = {};          // tournament id -> true when the host has just drawn (autoplay)
  const gname = k => /^[A-Z]$/.test(String(k)) ? String(k.charCodeAt(0) - 64) : String(k);
  const ord = n => { const v = n % 100; return n + (["th","st","nd","rd"][(v - 20) % 10] || ["th","st","nd","rd"][v] || "th"); };
  const pow2 = n => { let s = 1; while (s < n) s *= 2; return s; };

  /* ---------- the numbers shown before drawing (same maths as the server) ---------- */
  function plan(n, size, q, x) {
    x = x || 0;
    const g = Math.ceil(n / size), base = Math.floor(n / g), extra = n % g, sizes = [];
    for (let i = 0; i < g; i++) sizes.push(base + (i < extra ? 1 : 0));
    const matches = sizes.reduce((a, s) => a + s * (s - 1) / 2, 0), minsz = Math.min(...sizes);
    const qual = sizes.reduce((a, s) => a + Math.min(q, s), 0) + x, sz = pow2(Math.max(qual, 2));
    let err = "";
    if (g > 26) err = "Too many groups (maximum 26). Use a bigger group size.";
    else if (q >= minsz) err = "Teams going through must be fewer than the smallest group (" + minsz + ").";
    else if (x > g) err = "At most " + g + " best runners-up can go through (one per group).";
    else if (g * q + x < 2) err = "At least 2 teams must go through.";
    return { g, sizes, matches, qual, sz, byes: sz - qual, err };
  }
  const sizeText = sizes => { const c = {}; sizes.forEach(s => { c[s] = (c[s] || 0) + 1; }); return Object.keys(c).sort((a, b) => b - a).map(k => c[k] + " × " + k).join(" + "); };
  const roundName = n => n === 2 ? "Final" : n === 4 ? "Semi-finals" : n === 8 ? "Quarter-finals" : "Round of " + n;

  /* ---------- group tables ---------- */
  function tablesHtml(rows) {
    const by = {}; (rows || []).forEach(r => (by[r.grp] = by[r.grp] || []).push(r));
    const keys = Object.keys(by).sort();
    if (!keys.length) return "";
    return `<div class="gd-tables">${keys.map(k => `<div class="gd-tbl"><h3>Group ${esc(gname(k))}</h3><table><thead><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>Pts</th></tr></thead><tbody>${by[k].map(r =>
      `<tr class="${r.qualified ? "q" : ""}"><td>${esc(r.rk)}</td><td><span class="gd-tm">${av(r.team_logo, r.team_name || r.username)}<b>${esc(r.team_name || r.username)}</b></span></td><td>${esc(r.played)}</td><td>${esc(r.w)}</td><td>${esc(r.d)}</td><td>${esc(r.l)}</td><td>${r.gd > 0 ? "+" : ""}${esc(r.gd)}</td><td><b>${esc(r.pts)}</b></td></tr>`).join("")}</tbody></table></div>`).join("")}</div><p class="muted sm"><span class="gd-key"></span> Green rows go through to the knockout.</p>`;
  }

  /* ---------- data ---------- */
  async function loadDraw(tid) {
    const [t, g] = await Promise.all([
      sb.from("tournaments").select("id,name,host_id,group_phase,group_size,group_qualify,status").eq("id", tid).maybeSingle(),
      sb.from("tournament_groups").select("grp,draw_no,user_id").eq("tournament_id", tid).order("draw_no")]);
    const rows = g.data || [], ids = rows.map(r => r.user_id);
    let pr = [], tm = [];
    if (ids.length) {
      const [p, m] = await Promise.all([sb.from("profiles").select("id,username").in("id", ids), sb.from("teams").select("user_id,name,logo_url").eq("tournament_id", tid)]);
      pr = p.data || []; tm = m.data || [];
    }
    const un = {}, tn = {}; pr.forEach(x => { un[x.id] = x.username; }); tm.forEach(x => { tn[x.user_id] = x; });
    return { t: t.data, err: t.error || g.error, rows: rows.map(r => ({ grp: r.grp, draw_no: r.draw_no, user_id: r.user_id, username: un[r.user_id] || "Player", team: (tn[r.user_id] && tn[r.user_id].name) || un[r.user_id] || "Player", logo: tn[r.user_id] && tn[r.user_id].logo_url })) };
  }

  /* ---------- page #/draw/<id> ---------- */
  let live = null;     // running draw state (so it can be stopped)
  function stopLive() { if (!live) return; clearTimeout(live.timer); try { live.ch && sb.removeChannel(live.ch); } catch (e) { } live = null; }
  window.addEventListener("hashchange", () => { if (!/^#\/draw\//.test(location.hash)) stopLive(); });
  views["/draw"] = async id => {
    stopLive();
    if (!id) return `<div class="empty">No tournament selected.</div>`;
    const d = await loadDraw(id);
    if (d.err) return msg(needSql(d.err) ? "Group stage is not set up yet (run the v19 SQL)." : d.err.message);
    if (!d.t) return `<div class="empty">Tournament not found.</div>`;
    const host = !!user && (user.id === d.t.host_id || (typeof isAdmin !== "undefined" && isAdmin === true));
    const head = `<a class="back" href="#/m/${esc(id)}">&larr; Fixtures</a><h1>Group draw</h1><p class="muted">${esc(d.t.name)}</p>`;
    if (!d.rows.length) return `<section class="gd">${head}<div class="empty">The groups have not been drawn yet.${host ? ` <a class="btn sm" href="#/m/${esc(id)}">Set up the draw</a>` : ""}</div></section>`;
    const auto = !!pending[id]; delete pending[id];
    const groups = {}; d.rows.forEach(r => (groups[r.grp] = groups[r.grp] || []).push(r));
    const keys = Object.keys(groups).sort();
    setTimeout(() => mount(id, d, keys, host, auto), 50);
    return `<section class="gd">${head}
      <div class="gd-stage" id="gd-stage" aria-live="polite"><div class="gd-lbl" id="gd-lbl">Ready</div><div class="gd-cur" id="gd-cur"></div><div class="gd-to" id="gd-to"></div></div>
      <div class="gd-ctl" id="gd-ctl">${host
        ? `<button type="button" class="btn" data-gd="play">&#9654; Play the draw</button><button type="button" class="btn alt" data-gd="skip">Skip to the end</button><label class="gd-sp">Speed <select id="gd-speed"><option value="slow">Slow</option><option value="normal" selected>Normal</option><option value="fast">Fast</option></select></label>`
        : `<span class="muted sm" id="gd-watch">If the host is running the draw, you will see it live here.</span>`}</div>
      <div class="gd-groups" id="gd-groups">${keys.map(k => `<div class="gd-g" data-g="${esc(k)}"><h3>Group ${esc(gname(k))}</h3><ul>${groups[k].map(() => `<li class="e"><span class="gd-slot">&mdash;</span></li>`).join("")}</ul></div>`).join("")}</div>
      <div id="gd-tables"></div></section>`;
  };

  async function mount(id, d, keys, host, auto) {
    if (!document.getElementById("gd-stage")) return;
    const rows = d.rows, N = rows.length;
    const st = live = { id, i: N, timer: null, ch: null, playing: false, subscribed: false, following: false };
    const $ = s => document.getElementById(s);
    const lists = {}; keys.forEach(k => { lists[k] = document.querySelector(`.gd-g[data-g="${k}"] ul`); });
    const tablesBox = $("gd-tables");
    async function showTables() {
      const r = await sb.rpc("group_table", { p_t: id });
      if (live === st && tablesBox) tablesBox.innerHTML = r.error ? "" : `<h2 class="gd-h2">Group tables</h2>` + tablesHtml(r.data);
    }
    function paint(k) {            // show the first k teams in their groups
      keys.forEach(g => {
        const mine = rows.filter(r => r.grp === g), ul = lists[g]; if (!ul) return;
        let n = 0; const sofar = rows.slice(0, k);
        ul.innerHTML = mine.map(r => {
          const shown = sofar.includes(r); if (shown) n++;
          const fresh = shown && rows.indexOf(r) === k - 1;
          return shown ? `<li class="${fresh ? "new" : ""}">${av(r.logo, r.team)}<b>${esc(r.team)}</b><small>${esc(r.username)}</small></li>` : `<li class="e"><span class="gd-slot">&mdash;</span></li>`;
        }).join("");
      });
      st.i = k;
    }
    const lbl = t => { const e = $("gd-lbl"); if (e) e.textContent = t; };
    function showCur(r) { const c = $("gd-cur"), t = $("gd-to"); if (!c) return; c.innerHTML = r ? `${av(r.logo, r.team)}<b>${esc(r.team)}</b>` : ""; c.classList.remove("pop"); void c.offsetWidth; if (r) c.classList.add("pop"); if (t) t.textContent = r ? ord(rows.indexOf(r) + 1) + " team → Group " + gname(r.grp) : ""; }
    const send = (event, payload) => { if (st.ch && st.subscribed) { try { st.ch.send({ type: "broadcast", event, payload: payload || {} }); } catch (e) { } } };
    const finish = () => { st.playing = false; lbl("Draw complete"); showCur(null); const t = $("gd-to"); if (t) t.textContent = ""; paint(N); send("end"); showTables(); setBtn(); };
    const spd = () => { const v = ($("gd-speed") || {}).value || "normal"; const r = reduce(); return { shuffle: r ? 0 : { slow: 1400, normal: 900, fast: 250 }[v], hold: r ? 500 : { slow: 1500, normal: 900, fast: 350 }[v] }; };
    function setBtn() { const b = document.querySelector('[data-gd="play"]'); if (b) b.innerHTML = st.playing ? "&#10074;&#10074; Pause" : (st.i > 0 && st.i < N ? "&#9654; Continue" : "&#9654; Play the draw"); }
    function step() {
      if (live !== st || !st.playing) return;
      if (st.i >= N) return finish();
      const next = rows[st.i], s = spd(), pool = rows.slice(st.i);
      lbl("Drawing team " + (st.i + 1) + " of " + N + "…");
      const t0 = Date.now(), spin = () => {
        if (live !== st || !st.playing) return;
        if (Date.now() - t0 < s.shuffle) { showCur(pool[Math.floor(Math.random() * pool.length)]); const t = $("gd-to"); if (t) t.textContent = "…"; st.timer = setTimeout(spin, 70); return; }
        showCur(next); paint(st.i + 1); send("step", { i: st.i });
        st.timer = setTimeout(step, s.hold);
      };
      spin();
    }
    function play(fromStart) {
      clearTimeout(st.timer);
      if (fromStart || st.i >= N) { st.i = 0; paint(0); if (tablesBox) tablesBox.innerHTML = ""; send("start"); }
      st.playing = true; setBtn(); step();
    }
    // realtime: the host broadcasts, everybody else follows
    st.ch = sb.channel("draw:" + id, { config: { broadcast: { self: false } } });
    if (!host) {
      st.ch.on("broadcast", { event: "start" }, () => { st.following = true; paint(0); lbl("The draw is starting…"); showCur(null); const w = $("gd-watch"); if (w) w.textContent = "Watching the draw live"; if (tablesBox) tablesBox.innerHTML = ""; });
      st.ch.on("broadcast", { event: "step" }, p => { const i = Number(p && p.payload && p.payload.i); if (isNaN(i) || i < 0 || i >= N) return; st.following = true; paint(i + 1); showCur(rows[i]); lbl("Drawing team " + (i + 1) + " of " + N + "…"); const w = $("gd-watch"); if (w) w.textContent = "Watching the draw live"; });
      st.ch.on("broadcast", { event: "end" }, () => { lbl("Draw complete"); showCur(null); paint(N); showTables(); });
    }
    st.ch.subscribe(s => { if (s === "SUBSCRIBED") st.subscribed = true; });
    if (host) {
      const bPlay = document.querySelector('[data-gd="play"]'), bSkip = document.querySelector('[data-gd="skip"]');
      if (bPlay) bPlay.addEventListener("click", () => { if (st.playing) { st.playing = false; clearTimeout(st.timer); setBtn(); } else play(st.i >= N); });
      if (bSkip) bSkip.addEventListener("click", () => { clearTimeout(st.timer); finish(); });
      if (auto) { paint(0); lbl("Ready"); setTimeout(() => { if (live === st) play(true); }, 1400); }
      else { paint(N); lbl("The draw is done. Tap play to show it again."); showTables(); setBtn(); }
    } else { paint(N); lbl("The draw"); showTables(); }
  }

  /* ---------- group card on the fixtures page ---------- */
  const oM = views["/m"];
  views["/m"] = async (id, ...r) => {
    let h = await oM(id, ...r);
    if (typeof h !== "string") return h;
    try {
      const t = await sb.from("tournaments").select("id,name,host_id,format,status,group_phase,group_size,group_qualify,group_extra").eq("id", id).maybeSingle();
      if (!t.data || t.error) return h;
      const T = t.data, host = !!user && (T.host_id === user.id || (typeof isAdmin !== "undefined" && isAdmin === true));
      let card = "";
      if (T.group_phase === "none") {
        if (!host || T.format === "league" || !["open", "closed"].includes(T.status)) return h;
        const [pc, mc] = await Promise.all([
          sb.from("participants").select("user_id", { count: "exact", head: true }).eq("tournament_id", id).eq("status", "registered"),
          sb.from("matches").select("id").eq("tournament_id", id).limit(1)]);
        const n = pc.count || 0; if ((mc.data || []).length || n < 4) return h;
        const maxSz = Math.min(16, n), def = n >= 8 ? 4 : 3;
        card = `<div class="card gd-card" id="gd-setup" data-tid="${esc(id)}" data-n="${n}" data-q="${T.group_qualify || ""}" data-x="${T.group_extra || 0}"><b>Group stage + knockout</b>
          <p class="muted sm">Draw the ${n} registered teams into groups. Everyone plays the others in their group, then the best teams go through to the knockout. The draw is shown live.</p>
          <label>Teams per group <select id="gd-size">${Array.from({ length: maxSz - 2 }, (_, i) => i + 3).map(s => `<option${s === (T.group_size && T.group_size <= maxSz ? T.group_size : def) ? " selected" : ""}>${s}</option>`).join("")}</select></label>
          <label>Teams going through from each group <select id="gd-q"></select></label>
          <label>Best runners-up that also go through (best losers) <select id="gd-x"><option>0</option></select></label>
          <label class="gd-ck"><input type="checkbox" id="gd-pots" checked> Keep the strongest teams in different groups (pots by rating)</label>
          <div class="gd-sum" id="gd-sum"></div><button type="button" class="btn" data-gd="draw" id="gd-go">Start live draw</button></div>`;
        setTimeout(sumUpdate, 30);
      } else {
        const [tb, ms] = await Promise.all([sb.rpc("group_table", { p_t: id }), sb.from("matches").select("status,score1").eq("tournament_id", id).not("grp", "is", null)]);
        const gm = ms.data || [], left = gm.filter(m => m.status !== "verified").length, scored = gm.some(m => m.status !== "scheduled" || m.score1 !== null);
        const acts = [`<a class="btn sm alt" href="#/draw/${esc(id)}">Watch the draw</a>`];
        if (host && T.group_phase === "groups") {
          if (!left && gm.length) acts.push(`<button type="button" class="btn sm" data-gd="ko" data-tid="${esc(id)}">Start knockout</button>`);
          if (!scored) acts.push(`<button type="button" class="btn sm alt" data-gd="redraw" data-tid="${esc(id)}">Redraw</button>`);
        }
        card = `<div class="card gd-card"><div class="gd-hd"><b>Group stage</b><span class="pill">${T.group_phase === "groups" ? left + " match" + (left === 1 ? "" : "es") + " left" : "Knockout started"}</span></div>
          <div class="gd-acts">${acts.join("")}</div>${tb.error ? "" : tablesHtml(tb.data)}</div>`;
      }
      const b = wrap(h), i = h.search(/<div class="match"|<h3/);
      h = i >= 0 ? h.slice(0, i) + card + h.slice(i) : h + card;
    } catch (e) { /* never break the page */ }
    return h;
  };
  function sumUpdate() {
    const c = document.getElementById("gd-setup"); if (!c) return;
    const n = +c.dataset.n, size = +document.getElementById("gd-size").value, qs = document.getElementById("gd-q");
    const g = Math.ceil(n / size), minsz = Math.floor(n / g), want = +qs.value || +c.dataset.q || 2;
    const opts = []; for (let q = 1; q < minsz; q++) opts.push(q);
    if (qs.dataset.size !== String(size)) { qs.innerHTML = opts.map(q => `<option${q === Math.min(want, opts[opts.length - 1] || 1) || (q === 2 && want > opts.length) ? " selected" : ""}>${q}</option>`).join(""); qs.dataset.size = String(size); }
    const xs = document.getElementById("gd-x"), q = +qs.value || 1;
    if (xs.dataset.k !== size + ":" + q) { const wantX = xs.dataset.k ? +xs.value : +c.dataset.x || 0; xs.innerHTML = Array.from({ length: g + 1 }, (_, i) => `<option${i === Math.min(wantX, g) ? " selected" : ""}>${i}</option>`).join(""); xs.dataset.k = size + ":" + q; }
    const p = plan(n, size, q, +xs.value || 0), go = document.getElementById("gd-go"), box = document.getElementById("gd-sum");
    if (p.err) { box.innerHTML = `<span class="gd-bad">${esc(p.err)}</span>`; go.disabled = true; return; }
    go.disabled = false;
    box.innerHTML = `<div><b>${p.g}</b> groups (${esc(sizeText(p.sizes))} teams)</div><div><b>${p.matches}</b> group matches</div><div><b>${p.qual}</b> teams go through${+xs.value ? " (incl. " + (+xs.value) + " best runner" + (+xs.value > 1 ? "s" : "") + "-up)" : ""}, then a knockout (${esc(roundName(p.sz))}${p.byes ? ", " + p.byes + " free pass" + (p.byes > 1 ? "es" : "") : ""})</div>`;
  }
  document.addEventListener("change", e => { if (e.target.id === "gd-size" || e.target.id === "gd-q" || e.target.id === "gd-x") sumUpdate(); });
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-gd]"); if (!b) return;
    const a = b.dataset.gd;
    if (a === "draw" || a === "redraw") {
      let tid, size, q, pots = true, extra = null;
      if (a === "draw") { const c = document.getElementById("gd-setup"); if (!c) return; tid = c.dataset.tid; size = +document.getElementById("gd-size").value; q = +document.getElementById("gd-q").value; pots = document.getElementById("gd-pots").checked; extra = +(document.getElementById("gd-x") || {}).value || 0; }
      else { tid = b.dataset.tid; if (!confirm("Redraw the groups? The current groups and their fixtures will be replaced. This is only possible before any score is entered.")) return; const t = await sb.from("tournaments").select("group_size,group_qualify").eq("id", tid).maybeSingle(); size = t.data && t.data.group_size; q = t.data && t.data.group_qualify; }
      b.disabled = true;
      if (extra !== null) await sb.from("tournaments").update({ group_extra: extra }).eq("id", tid);
      const r = await sb.rpc("draw_groups", { p_t: tid, p_size: size, p_qualify: q, p_pots: pots });
      if (r.error) { b.disabled = false; return toast(needSql(r.error) ? "Group stage is not set up yet (run the v19 SQL)." : r.error.message); }
      pending[tid] = true; location.hash = "#/draw/" + tid;
    }
    if (a === "ko") {
      b.disabled = true;
      const r = await sb.rpc("start_knockout", { p_t: b.dataset.tid });
      if (r.error) { b.disabled = false; return toast(r.error.message); }
      toast("Knockout started. Fixtures are ready."); route();
    }
  });

  /* ---------- link on the tournament page ---------- */
  const oT = views["/t"];
  if (oT) views["/t"] = async (id, ...r) => {
    const h = await oT(id, ...r);
    try {
      const t = await sb.from("tournaments").select("group_phase").eq("id", id).maybeSingle();
      if (!t.data || t.data.group_phase === "none" || typeof h !== "string") return h;
      const b = wrap(h), bn = b.querySelector(".banner"), link = `<p class="gd-link"><a class="btn sm alt" href="#/draw/${esc(id)}">Groups &amp; live draw</a> <a class="btn sm alt" href="#/m/${esc(id)}">Group tables &amp; fixtures</a></p>`;
      if (bn) bn.insertAdjacentHTML("afterend", link); else b.insertAdjacentHTML("afterbegin", link);
      return b.innerHTML;
    } catch (e) { return h; }
  };
  window.GBdraw = { plan, tablesHtml };
})();
