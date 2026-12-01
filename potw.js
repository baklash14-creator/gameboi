/* potw.js: Player of the Week. Best results from verified matches in the last 7 days
   (3 points a win, 1 a draw, then goal difference). Needs the player_of_week() database function. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  var E = function (s) { return esc(s); };
  var cache = { t: 0, rows: null };
  async function load() {
    if (cache.rows && Date.now() - cache.t < 60000) return cache.rows;
    var r = await sb.rpc("player_of_week", { p_days: 7 });
    if (r.error) return null;
    cache = { t: Date.now(), rows: r.data || [] }; return cache.rows;
  }
  var gd = function (r) { var d = r.goals_for - r.goals_against; return (d > 0 ? "+" : "") + d; };
  function card(rows, compact) {
    if (rows === null) return "";
    if (!rows.length) return '<div class="pw-card empty-pw"><span class="pw-crown">👑</span><div><b>Player of the Week</b><p class="muted">No winner yet. Win a confirmed match this week to take the crown.</p></div></div>';
    var w = rows[0], others = rows.slice(1, 3);
    var txt = w.username + " is Player of the Week on GAME BOI with " + w.wins + " win" + (w.wins === 1 ? "" : "s") + "! Can you beat that? " + location.origin + location.pathname;
    return '<div class="pw-card' + (compact ? " compact" : "") + '"><span class="pw-crown" aria-hidden="true">👑</span><div class="pw-main">' +
      '<small>PLAYER OF THE WEEK</small><a class="pw-name" href="#/p/' + E(w.user_id) + '">' + E(w.username) + '</a>' +
      '<div class="pw-stats"><span><b>' + w.wins + '</b>Wins</span><span><b>' + w.draws + '</b>Draws</span><span><b>' + w.losses + '</b>Losses</span><span><b>' + gd(w) + '</b>Goal diff</span></div>' +
      (others.length ? '<p class="pw-next">Chasing: ' + others.map(function (o, i) { return '<a href="#/p/' + E(o.user_id) + '">' + (i + 2) + '. ' + E(o.username) + ' (' + o.points + ' pts)</a>'; }).join(" · ") + '</p>' : "") +
      '<button class="btn sm" data-potw-poster>🎨 Make poster</button> <a class="btn sm alt" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(txt) + '">💬 Share</a></div></div>';
  }
  document.addEventListener("click", function (e) {
    if (e.target.closest("[data-potw-poster]") && cache.rows && cache.rows[0] && window.GBpotwPoster) window.GBpotwPoster(cache.rows[0]);
  });
  var oH = views["/"];
  views["/"] = async function () {
    var out = await Promise.all([oH.apply(this, arguments), load()]), h = out[0], c = card(out[1], false);
    if (!c) return h;
    var mark = "<span>Listings</span></div></div>", i = h.indexOf(mark);
    return i < 0 ? c + h : h.slice(0, i + mark.length) + c + h.slice(i + mark.length);
  };
  var oL = views["/leaderboard"];
  if (oL) views["/leaderboard"] = async function () {
    var out = await Promise.all([oL.apply(this, arguments), load()]), h = out[0], c = card(out[1], true);
    return c ? h.replace("</h1>", "</h1>" + c) : h;
  };
  if (typeof route === "function") route();
})();
