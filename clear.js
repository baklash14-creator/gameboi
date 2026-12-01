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
  new MutationObserver(tipNav).observe(document.body, { childList: true, subtree: true }); tipNav();
  if (typeof route === "function") route();
})();
