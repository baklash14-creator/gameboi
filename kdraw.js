/* GAME BOI: live draw for knockout tournaments (#/kdraw/<id>).
   Reveals the round-1 pairings match by match with an animation; everyone who opens the page follows live
   (Supabase Realtime broadcast). After the host taps "Generate fixtures" on a knockout, this page opens by itself. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  const hue = s => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const safeUrl = u => /^https:\/\//i.test(u || "") ? u : "";
  const av = (url, name) => safeUrl(url) ? `<img class="gd-av" src="${esc(safeUrl(url))}" alt="" loading="lazy">` : `<span class="gd-av gd-fb" style="--h:${hue(name)}">${esc(String(name || "?").trim().charAt(0).toUpperCase())}</span>`;
  const reduce = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  const auto = {};
  let live = null;
  const stop = () => { if (!live) return; clearTimeout(live.timer); try { live.ch && sb.removeChannel(live.ch); } catch (e) { } live = null; };
  addEventListener("hashchange", () => { if (!/^#\/kdraw\//.test(location.hash)) stop(); });

  async function load(id) {
    const [t, m] = await Promise.all([
      sb.from("tournaments").select("id,name,host_id,format,status").eq("id", id).maybeSingle(),
      sb.from("matches").select("id,p1,p2,seq").eq("tournament_id", id).eq("round", 1).order("seq")]);
    const ms = m.data || [], ids = [...new Set(ms.flatMap(x => [x.p1, x.p2]).filter(Boolean))];
    let pr = [], tm = [];
    if (ids.length) {
      const [p, q] = await Promise.all([sb.from("profiles").select("id,username").in("id", ids), sb.from("teams").select("user_id,name,logo_url").eq("tournament_id", id)]);
      pr = p.data || []; tm = q.data || [];
    }
    const un = {}, tn = {}; pr.forEach(x => { un[x.id] = x.username; }); tm.forEach(x => { tn[x.user_id] = x; });
    const who = u => u ? { name: (tn[u] && tn[u].name) || un[u] || "Player", user: un[u] || "Player", logo: tn[u] && tn[u].logo_url } : null;
    return { t: t.data, err: t.error || m.error, pairs: ms.map(x => ({ a: who(x.p1), b: who(x.p2) })) };
  }
  const cell = p => p ? `${av(p.logo, p.name)}<b>${esc(p.name)}</b><small>${esc(p.user)}</small>` : `<b class="muted">BYE</b>`;

  views["/kdraw"] = async id => {
    stop();
    if (!id) return `<div class="empty">No tournament selected.</div>`;
    const d = await load(id);
    if (d.err || !d.t) return `<div class="empty">Tournament not found.</div>`;
    const host = !!user && (user.id === d.t.host_id || (typeof isAdmin !== "undefined" && isAdmin === true));
    const head = `<a class="back" href="#/m/${esc(id)}">&larr; Fixtures</a><h1>Knockout draw</h1><p class="muted">${esc(d.t.name)}</p>`;
    if (!d.pairs.length) return `<section class="gd">${head}<div class="empty">The fixtures have not been made yet.${host ? ` <a class="btn sm" href="#/m/${esc(id)}">Go to fixtures</a>` : ""}</div></section>`;
    const go = !!auto[id]; delete auto[id];
    setTimeout(() => mount(id, d.pairs, host, go), 50);
    return `<section class="gd">${head}
      <div class="gd-stage" id="kd-stage" aria-live="polite"><div class="gd-lbl" id="kd-lbl">Ready</div><div class="gd-cur" id="kd-cur"></div></div>
      <div class="gd-ctl">${host
        ? `<button type="button" class="btn" id="kd-play">&#9654; Play the draw</button><button type="button" class="btn alt" id="kd-skip">Skip to the end</button><label class="gd-sp">Speed <select id="kd-speed"><option value="slow">Slow</option><option value="normal" selected>Normal</option><option value="fast">Fast</option></select></label>`
        : `<span class="muted sm" id="kd-watch">If the host is running the draw, you will see it live here.</span>`}</div>
      <div class="gd-groups" id="kd-list"></div></section>`;
  };

  function mount(id, pairs, host, autoPlay) {
    if (!document.getElementById("kd-stage")) return;
    const N = pairs.length, st = live = { i: N, timer: null, ch: null, playing: false, sub: false };
    const $ = s => document.getElementById(s);
    const lbl = t => { const e = $("kd-lbl"); if (e) e.textContent = t; };
    const paint = k => {
      const l = $("kd-list"); if (!l) return;
      l.innerHTML = pairs.map((p, i) => i < k
        ? `<div class="gd-g"><h3>Match ${i + 1}</h3><ul><li class="${i === k - 1 ? "new" : ""}">${cell(p.a)}</li><li class="${i === k - 1 ? "new" : ""}">${cell(p.b)}</li></ul></div>`
        : `<div class="gd-g"><h3>Match ${i + 1}</h3><ul><li class="e"><span class="gd-slot">&mdash;</span></li><li class="e"><span class="gd-slot">&mdash;</span></li></ul></div>`).join("");
      st.i = k;
    };
    const cur = (i, spin) => { const c = $("kd-cur"); if (!c) return; if (i == null) { c.innerHTML = ""; return; } const p = pairs[i];
      c.innerHTML = spin ? `<b>…</b>` : `<span class="gd-pair">${cell(p.a)}</span> <b>VS</b> <span class="gd-pair">${cell(p.b)}</span>`; c.classList.remove("pop"); void c.offsetWidth; if (!spin) c.classList.add("pop"); };
    const send = (event, payload) => { if (st.ch && st.sub) { try { st.ch.send({ type: "broadcast", event, payload: payload || {} }); } catch (e) { } } };
    const spd = () => { const v = ($("kd-speed") || {}).value || "normal"; const r = reduce(); return { shuffle: r ? 0 : { slow: 1400, normal: 900, fast: 250 }[v], hold: r ? 500 : { slow: 1800, normal: 1200, fast: 450 }[v] }; };
    const btn = () => { const b = $("kd-play"); if (b) b.innerHTML = st.playing ? "&#10074;&#10074; Pause" : (st.i > 0 && st.i < N ? "&#9654; Continue" : "&#9654; Play the draw"); };
    const finish = () => { st.playing = false; lbl("Draw complete – good luck!"); cur(null); paint(N); send("end"); btn(); };
    function step() {
      if (live !== st || !st.playing) return;
      if (st.i >= N) return finish();
      const s = spd(), i = st.i; lbl("Drawing match " + (i + 1) + " of " + N + "…"); cur(i, true);
      st.timer = setTimeout(() => { if (live !== st || !st.playing) return; cur(i); paint(i + 1); send("step", { i }); st.timer = setTimeout(step, s.hold); }, s.shuffle);
    }
    function play(fromStart) { clearTimeout(st.timer); if (fromStart || st.i >= N) { st.i = 0; paint(0); send("start"); } st.playing = true; btn(); step(); }
    st.ch = sb.channel("kdraw:" + id, { config: { broadcast: { self: false } } });
    if (!host) {
      st.ch.on("broadcast", { event: "start" }, () => { paint(0); lbl("The draw is starting…"); cur(null); const w = $("kd-watch"); if (w) w.textContent = "Watching the draw live"; });
      st.ch.on("broadcast", { event: "step" }, p => { const i = Number(p && p.payload && p.payload.i); if (isNaN(i) || i < 0 || i >= N) return; paint(i + 1); cur(i); lbl("Drawing match " + (i + 1) + " of " + N + "…"); });
      st.ch.on("broadcast", { event: "end" }, () => { lbl("Draw complete – good luck!"); cur(null); paint(N); });
    }
    st.ch.subscribe(s => { if (s === "SUBSCRIBED") st.sub = true; });
    if (host) {
      const bp = $("kd-play"), bs = $("kd-skip");
      if (bp) bp.addEventListener("click", () => { if (st.playing) { st.playing = false; clearTimeout(st.timer); btn(); } else play(st.i >= N); });
      if (bs) bs.addEventListener("click", () => { clearTimeout(st.timer); finish(); });
      if (autoPlay) { paint(0); setTimeout(() => { if (live === st) play(true); }, 1400); } else { paint(N); lbl("The draw is done. Tap play to show it again."); btn(); }
    } else { paint(N); lbl("The draw"); }
  }

  /* ---------- fixtures page: "Live draw" button, and open the draw right after Generate fixtures ---------- */
  document.addEventListener("click", e => { const b = e.target.closest('[data-act="gen"]'); if (b) { try { sessionStorage.setItem("kd_gen", b.dataset.id); } catch (x) { } } }, true);
  const oM = views["/m"];
  views["/m"] = async (id, ...r) => {
    let h = await oM(id, ...r);
    if (typeof h !== "string") return h;
    try {
      const t = await sb.from("tournaments").select("format,group_phase").eq("id", id).maybeSingle();
      if (!t.data || t.data.format === "league" || t.data.group_phase !== "none") return h;
      const m = await sb.from("matches").select("id").eq("tournament_id", id).eq("round", 1).limit(1);
      if (!(m.data || []).length) return h;
      let flag = null; try { flag = sessionStorage.getItem("kd_gen"); sessionStorage.removeItem("kd_gen"); } catch (x) { }
      if (flag === id && user) { auto[id] = true; setTimeout(() => { location.hash = "#/kdraw/" + id; }, 60); }
      const btn = `<p><a class="btn sm" href="#/kdraw/${esc(id)}">🎲 Live draw</a></p>`;
      const i = h.search(/<div class="bracket"/);
      h = i >= 0 ? h.slice(0, i) + btn + h.slice(i) : h + btn;
    } catch (e) { }
    return h;
  };
  route();
})();
