/* grow.js: missions + levels, form and head-to-head on profiles, rematch challenge. Rewards are XP, never money. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  var E = function (s) { return esc(s); };
  var toast = function (m) { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  var TXT = {
    daily_checkin: ["Check in today", "Open My account and tap Check in."],
    daily_play: ["Play a match today", "Finish one confirmed match."],
    daily_win: ["Win a match today", "Win one confirmed match."],
    weekly_play: ["Play 3 matches this week", "Any confirmed matches."],
    weekly_win: ["Win 2 matches this week", "Wins in confirmed matches."],
    weekly_join: ["Join a tournament this week", "Register for any tournament."]
  };
  var level = function (xp) { return { lv: Math.floor(xp / 100) + 1, into: xp % 100 }; };

  views["/missions"] = async function () {
    if (!user) return '<div class="empty">Please <a href="#/login">log in</a> to see your missions.</div>';
    var r = await Promise.all([sb.rpc("my_missions"), sb.from("mission_claims").select("points").eq("user_id", user.id)]);
    if (r[0].error) return '<h1>Missions</h1><div class="empty">Missions are not switched on yet.</div>';
    var xp = (r[1].data || []).reduce(function (s, x) { return s + x.points; }, 0), L = level(xp), rows = r[0].data || [];
    var card = function (m) {
      var t = TXT[m.code] || [m.code, ""], done = m.progress >= m.target, pct = Math.round(m.progress / m.target * 100);
      return '<div class="ms-m' + (m.claimed ? " got" : "") + '"><div class="ms-mt"><b>' + E(t[0]) + '</b><small>' + E(t[1]) + '</small>' +
        '<div class="ms-bar"><i style="width:' + pct + '%"></i></div><small>' + m.progress + ' / ' + m.target + '</small></div>' +
        (m.claimed ? '<span class="ms-claimed">✓ Done</span>' : '<button class="btn sm' + (done ? "" : " alt") + '" data-claim="' + E(m.code) + '"' + (done ? "" : " disabled") + '>+' + m.points + ' XP</button>') + '</div>';
    };
    var sec = function (k, title) { return '<h3>' + title + '</h3>' + rows.filter(function (m) { return m.kind === k; }).map(card).join(""); };
    return '<h1>Missions</h1><p class="help">Finish goals to earn XP and level up. Daily goals reset every day, weekly goals every Monday.</p>' +
      '<div class="lv-card"><div class="lv-n">LV<b>' + L.lv + '</b></div><div class="lv-i"><b>' + xp + ' XP</b><div class="ms-bar"><i style="width:' + L.into + '%"></i></div><small>' + (100 - L.into) + ' XP to level ' + (L.lv + 1) + '</small></div></div>' +
      sec("daily", "Today") + sec("weekly", "This week");
  };
  document.addEventListener("click", async function (e) {
    var b = e.target.closest("[data-claim]");
    if (b) {
      b.disabled = true;
      var r = await sb.rpc("claim_mission", { p_code: b.dataset.claim });
      if (r.error) { b.disabled = false; return toast(r.error.message); }
      toast("+" + r.data + " XP!"); route(); return;
    }
    var c = e.target.closest("[data-challenge]");
    if (c) {
      c.disabled = true;
      var x = await sb.rpc("challenge_player", { p_user: c.dataset.challenge });
      if (x.error) { c.disabled = false; return toast(x.error.message); }
      c.textContent = "Challenge sent ✓"; toast("Challenge sent");
    }
  });

  /* Profile: recent form, head to head, rematch */
  var oP = views["/p"];
  if (oP) views["/p"] = async function (id) {
    var out = await Promise.all([oP.apply(this, arguments), sb.rpc("player_form", { p: id }),
      user && user.id !== id ? sb.rpc("h2h", { p_other: id }) : null]);
    var h = out[0], f = out[1] && out[1].data, hh = out[2] && out[2].data && out[2].data[0], mine = user && user.id === id;
    if (!f) return h;
    var chips = (f[0] ? f[0].form : (f.form || [])) || [];
    var streak = f[0] ? f[0].win_streak : f.win_streak;
    var html = '<div class="fm-card"><b>Recent form</b><div class="fm-chips">' +
      (chips.length ? chips.map(function (x) { return '<span class="fm-' + x + '">' + x + '</span>'; }).join("") : '<small class="muted">No confirmed matches yet</small>') + '</div>' +
      (streak >= 2 ? '<small>🔥 ' + streak + ' wins in a row</small>' : "") +
      (hh && (hh.wins + hh.losses + hh.draws) > 0 ? '<div class="fm-h2h"><b>You vs them</b><span>' + hh.wins + ' won · ' + hh.draws + ' drawn · ' + hh.losses + ' lost</span></div>' : "") +
      (user && !mine ? '<button class="btn sm alt" data-challenge="' + E(id) + '">⚔️ Challenge to a rematch</button>' : "") +
      (mine ? '<a class="btn sm alt" href="#/missions">🎯 My missions</a>' : "") + '</div>';
    var box = document.createElement("div"); box.innerHTML = h;
    var pc = box.querySelector(".pcard");
    if (pc) { pc.insertAdjacentHTML("afterend", html); return box.innerHTML; }
    return h + html;
  };
  if (typeof route === "function") route();
})();
