/* clear.js: plain-language guide so nobody mixes up Wallet, Payments, Earnings and Prizes.
   Loads last. Only changes wording and layout, never the data. */
(function () {
  "use strict";
  if (typeof views === "undefined") return;
  var E = function (s) { return esc(s); };
  var wrapView = function (path, fn) { var o = views[path]; if (o) views[path] = async function () { var h = await o.apply(this, arguments); try { return fn(h) || h; } catch (e) { return h; } }; };

  var GUIDE = [
    ["#/wallet", "💰", "My Wallet", "Money you keep inside Game Boi. Add money from Orange Money or Afrimoney, join tournaments in one tap, or cash out."],
    ["#/earnings", "🏆", "My Earnings", "Prizes you won, what you spent on entries, and what you cashed out."],
    ["#/missions", "🎯", "Missions", "Daily and weekly goals. Finish them to earn XP and level up."],
    ["#/payments", "🧾", "Payment History", "The entry fees you paid and whether each one went through. You can ask for a refund here."],
    ["#/notifications", "🔔", "Notifications", "Messages about your matches, payments and tournaments."],
    ["#/saved", "⭐", "Saved Accounts", "Marketplace accounts you saved to look at later."],
    ["#/players", "🔎", "Find Players", "Look up any player and see their rating and results."]
  ];

  /* My account: one clear menu instead of a pile of buttons */
  wrapView("/me", function (h) {
    var box = document.createElement("div"); box.innerHTML = h;
    box.querySelectorAll("p").forEach(function (p) {
      var kids = [].slice.call(p.children);
      if (kids.length && kids.every(function (k) { return k.matches("a.btn,button.btn"); }) && !p.querySelector("[data-act],form")) p.remove();
    });
    var cards = GUIDE.map(function (g) {
      return '<a class="cl-card" href="' + g[0] + '"><span class="cl-ico" aria-hidden="true">' + g[1] + '</span><b>' + g[2] + '</b><small>' + g[3] + '</small></a>';
    }).join("");
    if (typeof isAdmin !== "undefined" && isAdmin) cards += '<a class="cl-card" href="#/admin"><span class="cl-ico" aria-hidden="true">🛡️</span><b>Admin</b><small>Manage payments, refunds, disputes, players and tournaments.</small></a>';
    cards += '<a class="cl-card out" href="#/logout"><span class="cl-ico" aria-hidden="true">🚪</span><b>Log out</b><small>Sign out of this phone.</small></a>';
    var guide = '<h3>Where do you want to go?</h3><div class="cl-grid">' + cards + '</div>', bn = box.querySelector(".banner");
    if (bn) { bn.insertAdjacentHTML("afterend", guide); return box.innerHTML; }
    return guide + box.innerHTML;
  });

  /* Wallet: say what each button does */
  wrapView("/wallet", function (h) {
    if (h.indexOf('class="card wal-card"') < 0) return h;
    var tip = '<div class="cl-steps"><b>How your wallet works</b>' +
      '<span><i>1</i><u>Add money</u> puts money in from Orange Money or Afrimoney.</span>' +
      '<span><i>2</i><u>Join</u> any tournament with your balance in one tap.</span>' +
      '<span><i>3</i><u>Cash out</u> sends your balance (and prizes) back to your phone.</span></div>';
    return h.replace("</h1>", '</h1><p class="help">This is your Game Boi money. Your payment history is a separate page.</p>' + tip);
  });

  /* Payments page: clearer name */
  wrapView("/payments", function (h) {
    return h.replace(/<h1>(My payments|Payment)<\/h1>/, '<h1>Payment History</h1><p class="help">Entry fees you paid. For money you keep in the app, open <a href="#/wallet">My Wallet</a>.</p>');
  });
  wrapView("/earnings", function (h) {
    return h.replace(/<h1>My earnings<\/h1>/, '<h1>My Earnings</h1><p class="help">Prizes you won and money you spent or cashed out. Your balance is in <a href="#/wallet">My Wallet</a>.</p>');
  });

  /* Nav: say what Host does */
  var tips = { "#/host": "Create your own tournament", "#/market": "Buy or sell eFootball accounts", "#/leaderboard": "Top players by rating", "#/me": "Wallet, payments and your profile" };
  function tipNav() { document.querySelectorAll("#nav a, #bnav a").forEach(function (a) { var t = tips[a.getAttribute("href")]; if (t && !a.title) a.title = t; }); }
  function addInvite() {
    var n = document.getElementById("nav"); if (!n || typeof user === "undefined" || !user || n.querySelector('a[href="#/invite"]')) return;
    var how = n.querySelector('a[href="#/how"]'); if (!how) return;
    var a = document.createElement("a"); a.href = "#/invite"; a.innerHTML = (typeof tabIco === "function" ? tabIco("#/clans") : "") + "<span>Invite friends</span>"; n.insertBefore(a, how);
  }
  new MutationObserver(function () { tipNav(); addInvite(); }).observe(document.body, { childList: true, subtree: true }); tipNav(); addInvite();
  if (typeof route === "function") route();
})();

/* ---------- Bottom bar with a "More" menu so every page is one tap away ---------- */
(function () {
  "use strict";
  if (typeof bnav !== "function" || typeof TABI === "undefined") return;
  TABI["#/more"] = "M5 5h4v4H5zM15 5h4v4h-4zM5 15h4v4H5zM15 15h4v4h-4z";
  var MORE_KEYS = ["#/missions", "#/clans", "#/clan", "#/leaderboard", "#/players", "#/invite", "#/how", "#/wallet", "#/earnings", "#/info"];
  var GROUPS = [
    ["Compete", [["#/leaderboard", "📊", "Rankings", "Top players"], ["#/clans", "👥", "Clans", "Team up"], ["#/players", "🔎", "Find players", "Search anyone"], ["#/missions", "🎯", "Missions", "Earn XP & levels"], ["#/invite", "📣", "Invite friends", "Share Game Boi"]]],
    ["Money", [["#/wallet", "💰", "My Wallet", "Add or cash out"], ["#/earnings", "🏆", "My Earnings", "Prizes won"], ["#/payments", "🧾", "Payments", "Entry fees"]]],
    ["Help & account", [["#/how", "❓", "How it works", "Start here"], ["#/notifications", "🔔", "Alerts", "Your updates"], ["#/saved", "⭐", "Saved", "Accounts you liked"], ["#/me", "🙂", "My account", "Profile & menu"]]]
  ];
  window.bnav = function () {
    var e = document.getElementById("bnav"); if (!e) return;
    if (!user || recovering) { e.innerHTML = ""; return; }
    var r = curTab(), inMore = MORE_KEYS.indexOf(r) > -1;
    var T = [["#/", "Home"], ["#/tournaments", "Play"], ["#/host", "Host"], ["#/market", "Market"]];
    e.innerHTML = T.map(function (x) { return '<a href="' + x[0] + '" class="' + (r === x[0] ? "on" : "") + '"' + (r === x[0] ? ' aria-current="page"' : "") + '>' + tabIco(x[0]) + '<span>' + x[1] + '</span></a>'; }).join("") +
      '<button type="button" class="bn-more' + (inMore ? " on" : "") + '" data-more aria-haspopup="dialog">' + tabIco("#/more") + '<span>More</span></button>' +
      '<a href="#/me" class="' + (r === "#/me" ? "on" : "") + '"' + (r === "#/me" ? ' aria-current="page"' : "") + '>' + tabIco("#/me") + '<span>Me</span></a>';
  };
  function closeSheet() { var s = document.getElementById("moreSheet"); if (s) s.remove(); }
  function openSheet() {
    closeSheet();
    var groups = GROUPS.map(function (g) {
      return '<h4>' + g[0] + '</h4><div class="ms-grid">' + g[1].map(function (i) { return '<a href="' + i[0] + '"><span aria-hidden="true">' + i[1] + '</span><b>' + i[2] + '</b><small>' + i[3] + '</small></a>'; }).join("") + '</div>';
    }).join("");
    if (typeof isAdmin !== "undefined" && (isAdmin || (typeof isStaff !== "undefined" && isStaff)))
      groups += '<h4>Admin</h4><div class="ms-grid"><a href="#/admin"><span aria-hidden="true">🛡️</span><b>' + (isAdmin ? "Admin" : "Staff") + '</b><small>Manage the app</small></a></div>';
    var s = document.createElement("div"); s.id = "moreSheet"; s.className = "ms-ov";
    s.innerHTML = '<div class="ms-box" role="dialog" aria-label="More pages"><div class="ms-grab"></div><button class="ms-x" aria-label="Close">×</button><h3>Everything in Game Boi</h3>' + groups + '</div>';
    document.body.appendChild(s);
  }
  document.addEventListener("click", function (e) {
    if (e.target.closest("[data-more]")) { openSheet(); return; }
    var s = document.getElementById("moreSheet");
    if (s && (e.target === s || e.target.closest(".ms-x") || e.target.closest("#moreSheet a"))) closeSheet();
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });
  window.addEventListener("hashchange", closeSheet);
  bnav();
})();

/* ---------- Knockout plan shown to the host before fixtures are generated ---------- */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  var oM = views["/m"]; if (!oM) return;
  views["/m"] = async function (id) {
    var h = await oM.apply(this, arguments);
    if (h.indexOf('data-act="gen"') < 0) return h;
    try {
      var r = await Promise.all([
        sb.from("participants").select("*", { count: "exact", head: true }).eq("tournament_id", id).eq("status", "registered"),
        sb.from("tournaments").select("format").eq("id", id).maybeSingle()]);
      var n = r[0].count || 0, f = r[1].data && r[1].data.format;
      if (n < 2) return h.replace('<button class="btn" data-act="gen"', '<p class="cl-plan"><b>You need at least 2 players</b> before you can make fixtures. You have ' + n + '.</p><button class="btn" data-act="gen"');
      var txt;
      if (f === "league") txt = "<b>" + n + " players, league.</b> Everyone plays everyone once (" + (n * (n - 1) / 2) + " matches). The player with the most points wins.";
      else {
        var sz = 1, rounds = 0; while (sz < n) { sz *= 2; rounds++; }
        var byes = sz - n, play = n - sz / 2;
        txt = "<b>" + n + " players, knockout.</b> " + (byes === 0
          ? "A perfect bracket: everyone plays in round 1. " + rounds + " round" + (rounds === 1 ? "" : "s") + " in total."
          : "The bracket has " + sz + " places, so " + (play === 1 ? "1 match is" : play + " matches are") + " played in round 1 and the " + byes + " best-rated player" + (byes === 1 ? " gets a" : "s get a") + " free pass (BYE) straight to round 2. " + rounds + " rounds in total.") +
          (n > 2 ? " Players are placed by rating, so the strongest cannot meet until late." : "");
      }
      return h.replace('<button class="btn" data-act="gen"', '<p class="cl-plan">' + txt + '</p><button class="btn" data-act="gen"');
    } catch (e) { return h; }
  };
  if (typeof route === "function") route();
})();
