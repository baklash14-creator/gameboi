# GAME BOI — PLAY. COMPETE. WIN.
Multi-game tournament + eFootball account marketplace. Static front end + Supabase (Auth, Postgres, RLS).

## Setup
1. Create a project at supabase.com.
2. SQL Editor: run `supabase_schema.sql`, then `supabase_schema_v2.sql`.
3. Settings > API: copy Project URL and **anon** key into `config.js` (never the service-role key).
4. Auth > URL Configuration: set Site URL to your deployed URL. Enable email confirmation.
5. Storage: create a bucket `listing-images` (images only, size-limited) for screenshots.
6. Make yourself admin (SQL editor only): `insert into user_roles values('<your-user-uuid>','admin');`

## Deploy
Push to GitHub, import the repo in Vercel (or Netlify / GitHub Pages). No build step.

## Auth setup
Supabase > Auth > Providers > Email: enable email + confirm email. For one-time codes, edit the **Magic Link** email template to include `{{ .Token }}`. Add your site URL under Auth > URL Configuration (also add it to Redirect URLs so password reset links work).

## Files
index.html, styles.css, auth.css, design*.css, anim*.css, admin.css, app.js, plus.js, features.js, league.js, v7.js, v8.js, admin.js, fx*.js, backend.js, config.js, manifest.json, sw.js, icons/, supabase_schema*.sql (run v1 to v7, then v9, in order), supabase/functions

## Status
Working: auth, tournaments, safe registration, fixtures (knockout with byes, league), score report/confirm/dispute, standings, leaderboard, marketplace (list/create/save/report), admin panel (reports, disputes, suspensions, audit log), legal pages (template text, get legal review).
Built since: photo upload, edit/pause/mark-sold listings, tournament edit, search and filters, match chat, payouts tracking, ratings. Not built: email notifications and background push. Payments use Monime (see below); no escrow or buyer protection is claimed.

## Payments (Monime, optional)
Run `supabase_schema_v3_payments.sql`. Deploy the three functions in `supabase/functions` (Supabase CLI: `supabase functions deploy create-checkout payment-verify` and `supabase functions deploy payment-webhook --no-verify-jwt`). Set secrets: `supabase secrets set MONIME_SPACE_ID=... MONIME_ACCESS_TOKEN=... SITE_URL=https://your-site WEBHOOK_SECRET=<long random>`. In Monime create a webhook pointing to the payment-webhook function URL with custom header `x-webhook-secret: <same secret>`. Test with a very small amount first. Until the secrets are set, paid tournaments show "Payments are not available".

**USSD popup (Orange Money / Afrimoney):** also deploy `create-ussd` (`supabase functions deploy create-ussd`). The player picks a service, we create a one-time Monime payment code and show its USSD dial string; the page then checks `payment-verify` every few seconds. In Monime, add the event `payment_code.processed` to the webhook (next to `checkout_session.completed`) so payments confirm even if the player closes the page. Provider IDs are `m17` (Orange Money) and `m18` (Afrimoney): confirm both in your Monime dashboard.


## Pay entry fees with SL Pay
1. In SL Pay, with the account that should receive the fees: confirm the email, then **Settings, School payments**, register as `GAME BOI` and create a **live** API key.
2. In Supabase (Gameboi project), Edge Functions, Secrets: add `SLPAY_API_KEY` with that key. Never put it in the website.
3. Deploy: `supabase functions deploy create-slpay payment-verify`, and `supabase functions deploy payment-webhook --no-verify-jwt` if you use the Monime webhook.
4. Test with a small fee, paying from a **different** SL Pay account (you cannot pay yourself).

## Upgrade pack (v15)
- **Listing photos**: up to 3 photos per listing (gallery on the listing page, thumbnail on cards). Run `supabase_schema_v5_images.sql` once in Supabase.
- **Edit listing** (`#/edit/<id>`) and **edit tournament** (`#/edit-t/<id>`, text fields only; dates, fee and player limit stay locked).
- **Smart Register button**: shows "You're registered", "Registration closed" or "Tournament full".
- **Fixes**: `extra.css` did not exist, which stopped the offline cache (service worker) from installing; the contact email must be a real address; a prize pool of 0 now shows "None" instead of "Free"; route errors are logged to the browser console.
- New files: `plus.js`, `plus.css`, `supabase_schema_v5_images.sql`.

## Switching on Monime payments (checklist)
1. In Monime, get your **Space ID** and an **access token**.
2. Run `supabase_schema_v3_payments.sql` and `supabase_schema_v4_payments_view.sql` in Supabase.
3. Deploy the functions: `create-checkout`, `payment-verify`, `payment-webhook` (Supabase CLI: `supabase functions deploy <name>`).
4. Set the secrets (Supabase, Edge Functions, Secrets): Monime access token, Monime Space ID and `SITE_URL` (your site address, no trailing slash). See `supabase/functions/_shared/payments.ts` for the exact names.
5. In Monime, add the webhook URL for `payment-webhook`.
6. **Test with a very small paid tournament first.** Check the amount shown on the Monime page. The code sends the fee multiplied by 100 (minor units); if Monime shows 100 times too much or too little, tell me and it is a one-line fix.

## Features pack (v6)
Run `supabase_schema_v6_features.sql` once in Supabase > SQL Editor. It adds: match chat + dispute reasons, prize payout tracking, seller ratings, player stats, stream links and automatic alerts (new match, status changes, chat).
- Fixtures: Host > Fixtures page > Generate fixtures / Next round. Players get a notification when their match is ready.
- Match chat: `Match chat` button on each fixture (players, host and admins only).
- Player profiles: tap a name on the Leaderboard, or Dashboard > My public profile.
- Prize payouts: host records places 1-3 and marks them paid (tracking only, no money moves).
- Invite friends: Invite page and tournament button create a share card image.
- Phone alerts: browser notifications while the app is open or installed. True background push needs a push server (VAPID keys) and email alerts need an email provider; neither is included.
- Seller ratings: on each listing; 3+ ratings averaging 4 stars shows "Trusted seller".
- Stream link: host adds a https link on the Fixtures page; players see "Watch live".


## Upgrade v7: fixes, public pages, ratings, clans, badges
Run `supabase_schema_v7_elo_clans_badges.sql` once in Supabase > SQL Editor (safe to re-run). Tested on a local Postgres with 30 checks.
- **Public browsing**: visitors can see the home page, games, tournaments, leaderboard, marketplace, brackets, clans and player profiles without logging in. Registering, selling, hosting and the dashboard still need an account.
- **Bracket page** (`#/bracket/<tournament id>`): visual knockout bracket, updates every 15 seconds, champion banner, share link. Button on every tournament page.
- **Rating (ELO)**: every player starts at 1000; each verified match changes it (K=32; a win over a higher-rated player gains more). Shown on the Leaderboard page, profiles and clans. Players cannot edit their own rating.
- **Clans**: create, join (max 30), leave, owner can remove members. Ranked by average rating. One clan per player.
- **Daily check-in and badges**: streaks on the dashboard; badges for first win, 10 matches, tournament champion, 3/7/30-day streaks, clan founder and member.
- **Fixes**: a league can now be finished (the host button was missing and the database refused); a knockout dispute can no longer be resolved as a draw; the Monime payment functions now call Monime's REST API directly instead of an unofficial npm package (response shape and status words checked against docs.monime.io). The amount is still sent in minor units (fee x 100); check with a very small paid test before going live.

## Upgrade v9: admin dashboard and refunds
Run `supabase_schema_v9_admin.sql` once in Supabase > SQL Editor (safe to re-run). Until you do, the new admin tabs show a setup note and everything else works as before. Log in as an admin and open **Admin**.
- **Overview**: paid entry fees (all time and 30 days), refunded total, players, open tournaments, a 14-day chart, and a "needs your attention" list.
- **Payments**: every payment with search, filters (paid, pending, failed, refunded, needs refund), a Refund button, and Download CSV.
- **Refunds**: players ask for a refund on **My payments**. Admin approves or declines (with a note the player sees), sends the money back, then records the transaction reference with **Mark as refunded**. The payment then shows as refunded and the player's tournament place is cancelled (only while the tournament is not live).
- **Tournaments**: **Cancel & refund** tells every player and starts a refund for everyone who paid. Payments flagged "Tournament full: refund needed" show on the Payments tab with a Refund button.
- **Users**: search, suspend or restore, and send one player a message. **Messages**: one notice to all players. **Reports**: listing reports and disputed matches. **Activity**: log of admin actions.
- **No money moves automatically.** Refunds are sent by you from the Monime dashboard (find the payment by its order number) or by mobile money, then recorded here. Admin rights are still given only in the SQL editor.
- New files: `admin.js`, `admin.css`, `supabase_schema_v9_admin.sql`. The offline cache version in `sw.js` is now v22.

## Upgrade v10: refund number
Run `supabase_schema_v10_refund_phone.sql` once in Supabase (after v9, safe to re-run). Players now enter the mobile money number when they ask for a refund (or add it on **My payments** when you cancel a tournament). The Refunds tab shows **Send the money to <number>** with a Copy number button. Refund and admin actions now use a proper form instead of pop-up boxes.


## Upgrade v11: wallet, prizes, cash-outs, staff, sales (and optional automatic payouts)
Run `supabase_schema_v11_wallet_payouts.sql` once in Supabase (after v9 and v10).

- **Player wallet** (`#/wallet`, button on My account): add money with Orange Money or Afrimoney, pay entry fees in one tap, take money out to a mobile money number. The balance is the sum of an append-only ledger; it can never go negative and nothing can be credited twice. Top-ups need the `create-topup` function: `supabase functions deploy create-topup` (same secrets as `create-ussd`).
- **Refunds**: admins can now refund straight to the player's wallet (instant), and wallet-paid entries always refund to the wallet. Top-ups are not refundable; players cash them out instead.
- **Prizes tab**: add a prize for a tournament player, then pay it to their wallet, send it by Monime, or record that you paid it.
- **Cash-outs tab**: wallet withdrawals wait here. Pay the player, record the reference. Declining returns the money to the wallet.
- **Sales tab**: any date range (7/30/90 days, this month), per day, per tournament, top players, CSV. Wallet top-ups are shown separately and are not counted as income.
- **Staff role**: in Admin > Users press "Make staff". Staff can review payments, decide refunds and message players. They cannot move money, see sales, or change wallets. Admin rights are still given only in the SQL editor.

### Automatic payouts through Monime (OFF by default)
`supabase functions deploy send-payout`, then set the secret `MONIME_PAYOUTS=on`. Optional secrets: `MONIME_MOMO_TYPE` (default `momo`) and `MONIME_PHONE_FORMAT` (`intl` = 23276123456, default, or `local` = 076123456).
The Monime mobile-money destination format could not be confirmed from their public docs, so **test with the smallest amount first** and adjust those two secrets if Monime refuses. Money is only marked as sent when Monime reports the payout completed, and a retry reuses the same idempotency key so nothing is paid twice. With the switch off, the "Send via Monime" button just says so; send by hand and use "Mark as refunded / paid".

## Upgrade v12: bans and appeals, reminders, tournament extras, earnings, theme and Krio
Run `supabase_schema_v12_bans_reminders.sql` once in Supabase (after v11).

- **Suspensions**: Admin > Users > Suspend asks for a reason (the player sees it) and a length (1, 7, 30 days or until restored). Ended bans lift themselves. Only admins suspend or restore.
- **Appeals**: a suspended player sees a notice with the reason and one appeal box. Admins answer in Admin > Appeals (restore, or keep with a reason).
- **Reminders**: registered players are notified 1 day and 1 hour before a tournament starts. The app triggers this when people open it. For exact timing also schedule it in Supabase: `select cron.schedule('gb-housekeeping','*/10 * * * *','select run_housekeeping()');`
- **Tournament pages**: live countdown, Share, and Add to calendar (.ics with a 1 hour alarm).
- **My earnings** (`#/earnings`, private): prizes won and received, entries, refunds, cash-outs, wallet, win history.
- **Settings on My account**: Dark/Light (a simple colour inversion, so a few screens may look imperfect) and English/Krio for the main buttons and menus. The Krio words are a short list in `v12.js`; please have a native speaker check them.

## Upgrade v13: teams (name + logo), working tabs, league table
Run `supabase_schema_v13_teams_table.sql` once in Supabase (after v12). It also creates the public `team-logos` storage bucket.

- **Registering** (free, paid by mobile money, or from the wallet) first asks for a **team name** and a **team logo**. Each player has one team per tournament. Names are unique in a tournament (capitals and extra spaces are ignored) and one logo picture can only be used by one player. The logo is cropped square and shrunk on the phone before upload. A logo is fingerprinted in the browser to catch the same picture used twice, so a very determined person could still get around that check; the name rule is enforced fully by the database.
- A player who pays by mobile money without a team (for example an older page) is never lost: they get a plain team named after their username and can change it with **Edit team** on the Teams tab (while registration is open).
- **Tournament page tabs**: Overview, Teams, Table, Fixtures. They work with touch, mouse and the arrow keys, and remember the last tab.
- **League table**: rank (gold, silver, bronze), logo and team name, P W D L, goals for and against, goal difference, points and recent form. Everyone registered is listed from the start. Only confirmed results count; ties are split by goal difference, then goals scored. The same table replaces the old standings on the Fixtures page.

## v18: tournament poster upload + match predictions
Run `supabase_schema_v18_predictions_poster.sql`.
- Hosts upload a poster on the tournament's fixtures page (`#/m/<id>`); it shows on the tournament page and the tournament cards. Stored in the `listing-images` bucket, saved through `set_tournament_poster` (host or admin only).
- Predictions: on the same page, logged-in players (not in that match) pick the winner before the match is played (draw only in leagues). 3 points when the match is verified. Leaderboard at `#/predictions`.

## v19: group stage + live draw
Run `supabase_schema_v19_group_stage.sql` (needs v13, v14, v17).
- Host (knockout tournaments, before fixtures exist, 4+ teams): on `#/m/<id>` pick **teams per group** and **teams going through**, optionally keep the strongest teams apart (pots by rating), then **Start live draw**.
- The draw is made on the server (`draw_groups`, random, redraw allowed until the first score). `#/draw/<id>` reveals it team by team; anyone who opens that page follows it live (Realtime broadcast).
- Each group plays a single round robin (3/1/0, goal difference). Group tables on the fixtures page.
- When all group matches are verified the host taps **Start knockout**: group winners/runners-up are seeded, same-group teams are kept apart in round 1, then the normal automatic rounds continue.
