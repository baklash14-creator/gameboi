/* GAME BOI: neon "Tournament Bracket" view for knockouts built from tied matches (group stage crossover, two-leg ties).
   Shows Quarter-finals -> Semi-finals -> Final with winners, aggregate scores and "Winner QF1" placeholders.
   Anything without tie info is shown by the original bracket view. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  const oB = views["/bracket"];
  const hue = s => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const rname = n => n === 1 ? "Final" : n === 2 ? "Semi-finals" : n === 4 ? "Quarter-finals" : n === 8 ? "Round of 16" : "Round of " + n * 2;
  const pre = n => n === 2 ? "SF" : n === 4 ? "QF" : n === 8 ? "R16" : "M";
  let timer = null;

  async function load(id) {
    const [t, m] = await Promise.all([
      sb.from("tournaments").select("id,name,status,games(name)").eq("id", id).maybeSingle(),
      sb.from("matches").select("id,round,tie,leg,p1,p2,score1,score2,status,seq,a:profiles!matches_p1_fkey(username),b:profiles!matches_p2_fkey(username)").eq("tournament_id", id).not("tie", "is", null).order("seq")]);
    return { t: t.data, ms: m.data || [] };
  }

  // one tie = one or two legs; returns { a, b, sa, sb, legs, done, winner }
  function tieInfo(legs) {
    const f = legs.find(x => x.leg === 1) || legs[0];
    const A = { id: f.p1, name: f.a && f.a.username }, B = { id: f.p2, name: f.b && f.b.username };
    let sa = 0, sbb = 0, played = 0;
    legs.forEach(x => { if (x.score1 == null || x.status === "scheduled") return; played++; if (x.p1 === A.id) { sa += x.score1; sbb += x.score2; } else { sa += x.score2; sbb += x.score1; } });
    const done = legs.every(x => x.status === "verified");
    const winner = !B.id ? "a" : done ? (sa > sbb ? "a" : sbb > sa ? "b" : null) : null;
    return { A, B, sa, sb: sbb, legs, played, done, winner };
  }

  function html(t, ms) {
    const head = `<p><a href="#/t/${esc(t.id)}">← Tournament page</a></p>`;
    const rounds = {};
    ms.forEach(m => { (rounds[m.round] = rounds[m.round] || {}); (rounds[m.round][m.tie] = rounds[m.round][m.tie] || []).push(m); });
    const rk = Object.keys(rounds).map(Number).sort((a, b) => a - b);
    const n0 = Object.keys(rounds[rk[0]]).length;
    // columns: n0, n0/2, ... 1 ties (existing rounds filled in, later ones are placeholders)
    const cols = []; for (let n = n0, i = 0; n >= 1; n = Math.floor(n / 2), i++) cols.push({ n, data: rounds[rk[i]] || null });
    const winnerTxt = {};          // "col:tie" -> name of the winner
    cols.forEach((c, ci) => { if (!c.data) return; Object.keys(c.data).forEach(k => { const ti = tieInfo(c.data[k]); const w = ti.winner === "a" ? ti.A.name : ti.winner === "b" ? ti.B.name : null; if (w) winnerTxt[ci + ":" + k] = w; }); });
    const final = cols[cols.length - 1].data, fi = final && final[1] ? tieInfo(final[1]) : null;
    const champ = t.status === "finished" && fi && fi.winner ? (fi.winner === "a" ? fi.A.name : fi.B.name) : null;
    const row = (name, score, cls, dot) => `<div class="tb2-r ${cls}"><i style="--h:${hue(name)}"></i><span>${esc(name || dot)}</span><b>${score}</b></div>`;
    const colHtml = cols.map((c, ci) => {
      const order = []; // display order puts the two feeders of the same next-round tie next to each other
      if (c.n === 1) order.push(1); else for (let k = 1; k <= c.n / 2; k++) order.push(k, k + c.n / 2);
      const body = order.map((k, idx) => {
        const cls = (ci < cols.length - 1 ? (idx % 2 === 0 ? "u" : "d") : "f");
        let box;
        if (c.data && c.data[k]) {
          const ti = tieInfo(c.data[k]), two = ti.legs.length > 1;
          const legs = two ? `<div class="tb2-legs">${ti.legs.slice().sort((x, y) => x.leg - y.leg).map(x => `<span>Leg ${x.leg}: ${x.score1 == null ? "–" : x.score1}–${x.score2 == null ? "–" : x.score2}</span>`).join("")}</div>` : "";
          box = `<div class="tb2-m"><div class="tb2-id">${pre(c.n)}${k}${two ? " · 2 legs" : ""}</div>${row(ti.A.name, ti.played ? ti.sa : "–", ti.winner === "a" ? "win" : ti.winner ? "lose" : "")}${row(ti.B.name || "BYE", ti.played ? ti.sb : "–", ti.winner === "b" ? "win" : ti.winner ? "lose" : "")}${legs}</div>`;
        } else {
          const prev = cols[ci - 1], half = prev ? prev.n / 2 : 0;
          const src = f => { const pk = f; const w = winnerTxt[(ci - 1) + ":" + pk]; return w || ("Winner " + pre(prev.n) + pk); };
          const a = prev ? src(k) : "TBD", b = prev ? src(k + half) : "TBD";
          box = `<div class="tb2-m wait"><div class="tb2-id">${c.n === 1 ? "FINAL" : pre(c.n) + k}</div>${row(a, "–", "")}${row(b, "–", "")}</div>`;
        }
        return `<div class="tb2-t ${cls}">${box}</div>`;
      }).join("");
      return `<div class="tb2-col"><h3>${rname(c.n)}</h3><div class="tb2-body">${body}</div></div>`;
    }).join("");
    return head + `<div class="tb2"><div class="tb2-head"><h1>TOURNAMENT <span>BRACKET</span></h1><small>${esc(t.name)} · KNOCKOUT STAGE · ${n0 * 2} TEAMS</small></div>
      ${champ ? `<div class="tb2-champ">🏆 CHAMPION <b>${esc(champ)}</b></div>` : ""}
      <div class="tb2-scroll"><div class="tb2-cols" style="--rows:${n0}">${colHtml}</div></div></div>
      <p><button class="btn alt" data-v7="copy-bracket">Copy link to share</button> <a class="btn alt" href="#/m/${esc(t.id)}">Fixtures</a></p>`;
  }

  views["/bracket"] = async (id, ...r) => {
    clearInterval(timer);
    let d; try { d = await load(id); } catch (e) { d = null; }
    if (!d || !d.t || !d.ms.length) return oB ? oB(id, ...r) : `<div class="empty">No bracket yet.</div>`;
    timer = setInterval(async () => {
      if (!document.querySelector(".tb2") || !location.hash.startsWith("#/bracket/")) { clearInterval(timer); return; }
      try { const x = await load(id); if (x.t && x.ms.length) app.innerHTML = html(x.t, x.ms); } catch (e) { }
    }, 15000);
    return html(d.t, d.ms);
  };
  route();
})();
