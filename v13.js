/* GAME BOI v13: team name + logo when registering (one team and one logo per player), working tournament tabs
   (Overview, Teams, Table, Fixtures) and a proper league table with logos, goals and form.
   Loads after v12.js. Needs supabase_schema_v13_teams_table.sql. Without it the old pages keep working. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  const BUCKET = "team-logos";
  const toast = m => { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  const ok = u => typeof u === "string" && /^https:\/\//.test(u);
  const hue = s => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const SETUP = "Teams are not switched on yet. The site owner needs to run supabase_schema_v13_teams_table.sql once in Supabase.";
  const needsSetup = e => e && /relation|does not exist|schema cache|bucket|row-level|policy|function/i.test(e.message || "");

  /* ---------- Logo: crop to a square, shrink, and make a fingerprint so one picture cannot be used twice ---------- */
  function loadImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => { URL.revokeObjectURL(url); res(im); };
      im.onerror = () => { URL.revokeObjectURL(url); rej(new Error("That file is not a picture we can read.")); };
      im.src = url;
    });
  }
  const toHex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
  async function fingerprint(canvas) {
    const s = document.createElement("canvas"); s.width = s.height = 16;
    const x = s.getContext("2d"); x.drawImage(canvas, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data, g = [];
    let r = 0, gr = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { g.push(d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11); r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
    const mean = g.reduce((a, v) => a + v, 0) / g.length, n = g.length;
    const sig = g.map(v => v > mean ? "1" : "0").join("") + "|" + [r, gr, b].map(v => Math.round(v / n) >> 5).join(",");
    try { if (window.crypto && crypto.subtle) return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sig))); } catch (e) { }
    let hex = ""; for (let i = 0; i < sig.length && hex.length < 64; i++) hex += sig.charCodeAt(i).toString(16).slice(-1); return hex.padEnd(64, "0").slice(0, 64);
  }
  async function prepLogo(file) {
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) throw new Error("Choose a PNG, JPG or WebP picture.");
    if (file.size > 10 * 1024 * 1024) throw new Error("That picture is too big. Choose one under 10 MB.");
    const im = await loadImage(file), S = 256, c = document.createElement("canvas"); c.width = c.height = S;
    const m = Math.min(im.width, im.height), sx = (im.width - m) / 2, sy = (im.height - m) / 2;
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, S, S); x.drawImage(im, sx, sy, m, m, 0, 0, S, S);
    const blob = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("Could not prepare the picture.")), "image/jpeg", 0.86));
    return { blob, url: URL.createObjectURL(blob), hash: await fingerprint(c) };
  }

  /* ---------- Small pieces of markup ---------- */
  const logo = (row, size) => {
    const n = row.team_name || row.name || row.username || "?";
    return ok(row.team_logo || row.logo_url)
      ? `<img class="tb-logo" style="--s:${size || 36}px" src="${esc(row.team_logo || row.logo_url)}" alt="" loading="lazy" decoding="async">`
      : `<span class="tb-logo tb-fb" style="--s:${size || 36}px;--h:${hue(n)}" aria-hidden="true">${esc(String(n).trim().charAt(0).toUpperCase())}</span>`;
  };
  const top = (small, title) => `<div class="payhead"><div><small>${esc(small)}</small><h2>${esc(title)}</h2></div><button type="button" class="x" data-v13x aria-label="Close">&#10005;</button></div>`;

  /* ---------- Team form (name + logo) ---------- */
  async function teamModal(tid, done) {
    const [mine, last] = await Promise.all([
      sb.from("teams").select("name,logo_url,logo_hash").eq("tournament_id", tid).eq("user_id", user.id).maybeSingle(),
      sb.from("teams").select("name,logo_url,logo_hash").eq("user_id", user.id).not("logo_url", "is", null).order("updated_at", { ascending: false }).limit(1)]);
    if (mine.error && needsSetup(mine.error)) return alert(SETUP);
    const prev = (mine.data && mine.data.logo_url ? mine.data : (last.data && last.data[0])) || null;
    const st = { file: null, url: prev && prev.logo_url, hash: prev && prev.logo_hash, preview: prev && prev.logo_url };
    const o = document.createElement("div");
    o.className = "modal";
    o.innerHTML = `<div class="sheet pay" role="dialog" aria-modal="true" aria-label="Your team">${top("Step 1", "Your team")}
      <p class="muted sm">Every player has <b>one team</b> and <b>one logo</b> in a tournament. Team names and logos cannot be shared.</p>
      <form id="v13f" novalidate>
        <label>Team name<input name="name" maxlength="30" minlength="2" required autocomplete="off" placeholder="e.g. Freetown Lions" value="${esc((mine.data && mine.data.name) || (prev && prev.name) || "")}"></label>
        <div class="tb-pick"><span class="tb-prev" id="v13p">${st.preview ? `<img src="${esc(st.preview)}" alt="Your logo">` : `<i>Logo</i>`}</span>
          <span><button type="button" class="btn alt sm" id="v13c">${st.preview ? "Change logo" : "Choose logo"}</button><input type="file" id="v13i" accept="image/png,image/jpeg,image/webp" hidden>
          <small class="muted">A square picture works best. PNG, JPG or WebP.</small></span></div>
        <div id="v13o" aria-live="polite"></div>
        <button class="btn wide" id="v13s">Save team and continue</button><button type="button" class="btn alt wide" data-v13x>Cancel</button></form></div>`;
    document.body.appendChild(o);
    const q = s => o.querySelector(s), close = () => o.remove(), err = t => { q("#v13o").innerHTML = t ? `<div class="msg">${esc(t)}</div>` : ""; };
    o.addEventListener("click", e => { if (e.target === o || e.target.closest("[data-v13x]")) close(); });
    q("#v13c").onclick = () => q("#v13i").click();
    q("#v13i").onchange = async e => {
      const f = e.target.files[0]; if (!f) return; err("");
      try { const p = await prepLogo(f); st.file = p; st.hash = p.hash; st.url = null; q("#v13p").innerHTML = `<img src="${esc(p.url)}" alt="Your logo">`; q("#v13c").textContent = "Change logo"; }
      catch (x) { err(x.message || "Could not use that picture."); }
    };
    q("#v13f").onsubmit = async e => {
      e.preventDefault(); err("");
      const name = String(new FormData(e.target).get("name") || "").replace(/\s+/g, " ").trim();
      if (name.length < 2) return err("Team name must be at least 2 characters.");
      if (!st.file && !st.url) return err("Please add your team logo.");
      const btn = q("#v13s"); btn.disabled = true; btn.textContent = "Saving…";
      try {
        if (st.file) {
          const path = `${user.id}/${tid.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
          const up = await sb.storage.from(BUCKET).upload(path, st.file.blob, { contentType: "image/jpeg", cacheControl: "31536000" });
          if (up.error) throw up.error;
          st.url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
        }
        const { error } = await sb.rpc("save_team", { t: tid, p_name: name, p_logo: st.url, p_hash: st.hash });
        if (error) throw error;
        close(); toast("Team saved"); done && done();
      } catch (x) {
        btn.disabled = false; btn.textContent = "Save team and continue";
        err(needsSetup(x) && !/already|taken/i.test(x.message || "") ? SETUP : (x.message || "Could not save your team."));
      }
    };
    setTimeout(() => { const i = q("input[name=name]"); if (i) i.focus(); }, 50);
  }
  const tidNow = () => { const m = /#\/(?:t|m)\/([0-9a-f-]{36})/i.exec(location.hash); return m && m[1]; };

  // Registering (free, paid or wallet) always passes through the team form first
  app.addEventListener("click", e => {
    const b = e.target.closest("#reg");
    if (!b || !user) return;
    if (b.dataset.v13ok === "1") { delete b.dataset.v13ok; return; }
    const tid = tidNow(); if (!tid) return;
    e.stopImmediatePropagation(); e.preventDefault();
    teamModal(tid, () => { b.dataset.v13ok = "1"; b.click(); });
  }, true);

  /* ---------- League table ---------- */
  function tableHtml(rows, meId) {
    if (!rows.length) return `<div class="empty">No teams have joined yet.</div>`;
    const form = f => `<span class="tb-form" aria-label="Last results">${[...String(f || "")].reverse().map(c => `<i class="f${c}" title="${c === "W" ? "Win" : c === "D" ? "Draw" : "Loss"}">${c}</i>`).join("") || `<span class="muted">–</span>`}</span>`;
    const body = rows.map((r, i) => `<tr class="${r.user_id === meId ? "me " : ""}${i < 3 && r.played ? "top" + (i + 1) : ""}">
      <td class="tb-rk"><span class="tb-rn">${i + 1}</span></td>
      <td class="tb-tm"><div class="tb-tmc">${logo(r, 34)}<span class="tb-tn"><b>${esc(r.team_name)}</b><small>@${esc(r.username)}${r.user_id === meId ? " · you" : ""}</small></span></div></td>
      <td>${r.played}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td class="tb-hs">${r.gf}</td><td class="tb-hs">${r.ga}</td>
      <td class="tb-gd ${r.gd > 0 ? "pos" : r.gd < 0 ? "neg" : ""}">${r.gd > 0 ? "+" : ""}${r.gd}</td><td class="tb-pt"><b>${r.pts}</b></td><td class="tb-fm tb-hs">${form(r.form)}</td></tr>`).join("");
    return `<div class="tb-scroll"><table class="tb" aria-label="League table"><thead><tr><th class="tb-rk">#</th><th class="tb-tm">Team</th><th title="Played">P</th><th title="Won">W</th><th title="Drawn">D</th><th title="Lost">L</th><th class="tb-hs" title="Goals for">GF</th><th class="tb-hs" title="Goals against">GA</th><th title="Goal difference">GD</th><th class="tb-pt" title="Points">Pts</th><th class="tb-fm tb-hs">Form</th></tr></thead><tbody>${body}</tbody></table></div>
      <p class="muted sm tb-key">Win = 3 points, draw = 1, loss = 0. Ties are split by goal difference, then goals scored. Only confirmed results count.</p>`;
  }
  const rowsOf = async id => { const { data, error } = await sb.rpc("tournament_table", { p_t: id }); return error ? null : (data || []); };

  /* ---------- Tournament page with tabs ---------- */
  const oT = views["/t"], TABS = [["overview", "Overview"], ["teams", "Teams"], ["table", "Table"], ["fixtures", "Fixtures"]];
  const tabKey = id => "gb_tab_" + id;
  const getTab = id => { try { return sessionStorage.getItem(tabKey(id)) || "overview"; } catch (e) { return "overview"; } };
  const setTab = (id, t) => { try { sessionStorage.setItem(tabKey(id), t); } catch (e) { } };
  if (oT) views["/t"] = async (id, ...rest) => {
    const h = await oT(id, ...rest);
    if (!/class="banner"/.test(h)) return h;
    const [rows, tr, ms] = await Promise.all([rowsOf(id),
      sb.from("tournaments").select("status,format").eq("id", id).maybeSingle(),
      sb.from("matches").select("id,round,p1,p2,score1,score2,status").eq("tournament_id", id).order("round").order("seq")]);
    if (!rows) return h; // v13 not installed: keep the old page
    const meId = user && user.id, open = tr.data && tr.data.status === "open", by = Object.fromEntries(rows.map(r => [r.user_id, r]));
    const box = document.createElement("div"); box.innerHTML = h;
    const bn = box.querySelector(".banner"), head = bn ? bn.outerHTML : "";
    if (bn) bn.remove();
    [...box.querySelectorAll("h3")].filter(x => x.textContent.trim() === "Participants").forEach(x => { const n = x.nextElementSibling; if (n && n.classList.contains("chips")) n.remove(); x.remove(); });
    const rest2 = box.innerHTML;
    const cur = TABS.some(t => t[0] === getTab(id)) ? getTab(id) : "overview";
    const teamCard = r => `<div class="tb-team${r.user_id === meId ? " me" : ""}">${logo(r, 64)}<b>${esc(r.team_name)}</b><small>@${esc(r.username)}${r.user_id === meId ? " · you" : ""}</small>${r.user_id === meId && open ? `<button class="btn sm alt" data-v13="team" data-id="${esc(id)}">Edit team</button>` : ""}</div>`;
    const fx = () => { if (!(ms.data || []).length) return `<div class="empty">No fixtures yet. The host creates them when registration is done.</div>`;
      const g = {}; (ms.data || []).forEach(m => (g[m.round] = g[m.round] || []).push(m));
      const side = (u, r) => { const x = by[u]; return x ? `${r ? "" : logo(x, 26)}<b>${esc(x.team_name)}</b>${r ? logo(x, 26) : ""}` : `<span class="muted">${u ? "Player" : "BYE"}</span>`; };
      return Object.keys(g).map(k => `<h3>${(tr.data && tr.data.format) === "league" ? "Fixtures" : "Round " + esc(k)}</h3>` + g[k].map(m => `<div class="tb-fx"><span class="tb-l">${side(m.p1)}</span><span class="tb-sc">${m.score1 ?? "–"} : ${m.score2 ?? "–"}</span><span class="tb-r">${side(m.p2, true)}</span><span class="tag s-${esc(m.status)}">${esc(m.status)}</span></div>`).join("")).join("") + `<p><a class="btn alt" href="#/m/${esc(id)}">Open fixtures &amp; results</a></p>`; };
    const panels = { overview: rest2, teams: `<div class="tb-teams">${rows.map(teamCard).join("") || `<div class="empty">No teams yet. Be the first to register!</div>`}</div>`, table: tableHtml(rows, meId), fixtures: fx() };
    return head + `<div class="tb-tabs" role="tablist" aria-label="Tournament sections" data-tid="${esc(id)}">${TABS.map(([k, l]) => `<button type="button" role="tab" id="tab-${k}" aria-controls="pan-${k}" aria-selected="${k === cur}" tabindex="${k === cur ? 0 : -1}" data-v13tab="${k}">${l}${k === "teams" ? ` <b>${rows.length}</b>` : ""}</button>`).join("")}</div>` +
      TABS.map(([k]) => `<section role="tabpanel" id="pan-${k}" aria-labelledby="tab-${k}" class="tb-panel" ${k === cur ? "" : "hidden"}>${panels[k]}</section>`).join("");
  };
  function showTab(bar, k) {
    const id = bar.dataset.tid; setTab(id, k);
    bar.querySelectorAll("[data-v13tab]").forEach(b => { const on = b.dataset.v13tab === k; b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; });
    app.querySelectorAll(".tb-panel").forEach(p => { p.hidden = p.id !== "pan-" + k; });
  }
  app.addEventListener("click", e => {
    const b = e.target.closest("[data-v13tab]"); if (b) { showTab(b.closest(".tb-tabs"), b.dataset.v13tab); return; }
    const t = e.target.closest('[data-v13="team"]'); if (t) teamModal(t.dataset.id, () => route());
  });
  app.addEventListener("keydown", e => {
    const b = e.target.closest && e.target.closest("[data-v13tab]"); if (!b || !/^Arrow(Left|Right)$|^(Home|End)$/.test(e.key)) return;
    const all = [...b.closest(".tb-tabs").querySelectorAll("[data-v13tab]")]; let i = all.indexOf(b);
    i = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length;
    e.preventDefault(); all[i].focus(); showTab(b.closest(".tb-tabs"), all[i].dataset.v13tab);
  });

  /* ---------- Fixtures page: swap the old standings for the new table ---------- */
  const oM = views["/m"];
  if (oM) views["/m"] = async (id, ...rest) => {
    const h = await oM(id, ...rest);
    if (!/class="ltable"|<h3>Standings<\/h3>/.test(h)) return h;
    const rows = await rowsOf(id); if (!rows || !rows.length) return h;
    const box = document.createElement("div"); box.innerHTML = h;
    const old = box.querySelector(".ltable") || box.querySelector(".scroll");
    if (!old) return h;
    old.outerHTML = tableHtml(rows, user && user.id);
    return box.innerHTML;
  };
})();
