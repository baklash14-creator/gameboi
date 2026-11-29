-- GAME BOI v11: player wallet, prize payouts, withdrawals, automatic-payout bookkeeping, staff role, sales report.
-- Run once in Supabase > SQL Editor, after v9 and v10. Safe to re-run.
-- Money safety: the wallet balance is the SUM of an append-only ledger (wallet_ledger). Nothing edits or deletes
-- ledger rows, every row that belongs to a payment/refund/prize/withdrawal is unique (so nothing can be credited twice),
-- and a balance can never go below zero. Players cannot write to any table directly; they call the functions below.

-- 0. Roles: 'staff' can review payments and decide refunds. Money-out actions stay admin only. ---------------------------
do $$ declare c text; begin
 for c in select conname from pg_constraint where conrelid='user_roles'::regclass and contype='c' loop
  execute format('alter table user_roles drop constraint %I',c); end loop; end $$;
alter table user_roles add constraint user_roles_role_check check(role in('admin','staff'));

create or replace function is_staff() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from user_roles where user_id=auth.uid() and role in('admin','staff')) $$;
-- like is_admin(): callable by everyone (it only reports on the caller), so row-level-security checks never error for visitors
grant execute on function is_staff() to public;

drop policy if exists "own payments" on payments;
create policy "own payments" on payments for select using(user_id=auth.uid() or is_staff());
drop policy if exists "refund own or staff" on refund_requests;
create policy "refund own or staff" on refund_requests for select using(user_id=auth.uid() or is_staff());

-- 1. Payments can now be wallet top-ups ---------------------------------------------------------------------------------
do $$ declare c text; begin
 for c in select conname from pg_constraint where conrelid='payments'::regclass and contype='c' and pg_get_constraintdef(oid) like '%purpose%' loop
  execute format('alter table payments drop constraint %I',c); end loop; end $$;
alter table payments add constraint payments_purpose_check check(purpose in('tournament_entry','listing_fee','wallet_topup'));

-- 2. Ledger -----------------------------------------------------------------------------------------------------------------
create table if not exists wallet_ledger(
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles,
  amount numeric(12,2) not null check(amount<>0),
  kind text not null check(kind in('topup','entry_fee','refund','prize','withdrawal','withdrawal_reversal','adjustment')),
  ref_id uuid, note text, created_at timestamptz not null default now());
create unique index if not exists wallet_once on wallet_ledger(kind,ref_id) where ref_id is not null;
create index if not exists wallet_user on wallet_ledger(user_id,id desc);
alter table wallet_ledger enable row level security;
drop policy if exists "wallet own or admin" on wallet_ledger;
create policy "wallet own or admin" on wallet_ledger for select using(user_id=auth.uid() or is_admin());

create or replace function _wallet_add(p_user uuid,p_amount numeric,p_kind text,p_ref uuid,p_note text) returns void
language plpgsql security definer set search_path=public as $$
declare bal numeric;
begin
 perform 1 from profiles where id=p_user for update; -- one transaction per player at a time
 if not found then raise exception 'User not found'; end if;
 if p_amount<0 then
  select coalesce(sum(amount),0) into bal from wallet_ledger where user_id=p_user;
  if bal+p_amount<0 then raise exception 'Not enough money in the wallet'; end if;
 end if;
 insert into wallet_ledger(user_id,amount,kind,ref_id,note) values(p_user,p_amount,p_kind,p_ref,left(p_note,200));
end $$;
revoke all on function _wallet_add(uuid,numeric,text,uuid,text) from public,anon,authenticated;

create or replace function wallet_balance() returns numeric language plpgsql stable security definer set search_path=public as $$
begin
 if auth.uid() is null then raise exception 'Login required'; end if;
 return coalesce((select sum(amount) from wallet_ledger where user_id=auth.uid()),0);
end $$;
revoke all on function wallet_balance() from public,anon; grant execute on function wallet_balance() to authenticated;

-- 3. Saved cash-out number (optional, per player) -----------------------------------------------------------------------
create table if not exists payout_details(
  user_id uuid primary key references profiles on delete cascade,
  phone text not null check(phone ~ '^\+?[0-9]{8,15}$'),
  provider text not null check(provider in('m17','m18')),
  updated_at timestamptz not null default now());
alter table payout_details enable row level security;
drop policy if exists "payout details own or admin" on payout_details;
create policy "payout details own or admin" on payout_details for select using(user_id=auth.uid() or is_admin());
create or replace function save_payout_details(p_phone text,p_provider text) returns void language plpgsql security definer set search_path=public as $$
declare ph text:=clean_phone(p_phone);
begin
 if auth.uid() is null then raise exception 'Login required'; end if;
 if ph is null then raise exception 'Enter your mobile money number'; end if;
 if p_provider not in('m17','m18') then raise exception 'Choose Orange Money or Afrimoney'; end if;
 insert into payout_details(user_id,phone,provider) values(auth.uid(),ph,p_provider)
  on conflict(user_id) do update set phone=excluded.phone,provider=excluded.provider,updated_at=now();
end $$;
revoke all on function save_payout_details(text,text) from public,anon; grant execute on function save_payout_details(text,text) to authenticated;

-- 4. Automatic-payout bookkeeping on refunds, prizes and withdrawals -----------------------------------------------------
create table if not exists withdrawals(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles,
  amount numeric(12,2) not null check(amount>0),
  phone text not null check(phone ~ '^\+?[0-9]{8,15}$'),
  provider text not null check(provider in('m17','m18')),
  status text not null default 'requested' check(status in('requested','paid','rejected','cancelled')),
  note text, reference text, decided_by uuid references profiles, decided_at timestamptz, paid_at timestamptz,
  created_at timestamptz not null default now());
create index if not exists withdrawals_status on withdrawals(status,created_at desc);
create index if not exists withdrawals_user on withdrawals(user_id);
alter table withdrawals enable row level security;
drop policy if exists "withdrawals own or admin" on withdrawals;
create policy "withdrawals own or admin" on withdrawals for select using(user_id=auth.uid() or is_admin());

alter table refund_requests add column if not exists refunded_at timestamptz;
update refund_requests set refunded_at=decided_at where status='refunded' and refunded_at is null;
alter table payouts add column if not exists payout_phone text;

do $$ declare t text; begin
 foreach t in array array['refund_requests','payouts','withdrawals'] loop
  execute format('alter table %I add column if not exists payout_provider text check(payout_provider in(''m17'',''m18''))',t);
  execute format('alter table %I add column if not exists payout_state text check(payout_state in(''sending'',''processing'',''failed'',''completed''))',t);
  execute format('alter table %I add column if not exists monime_payout_id text',t);
  execute format('alter table %I add column if not exists payout_failure text',t);
  execute format('alter table %I add column if not exists payout_by uuid',t);
  execute format('alter table %I add column if not exists payout_attempts int not null default 0',t);
 end loop; end $$;
alter table payouts drop constraint if exists payouts_phone_format;
alter table payouts add constraint payouts_phone_format check(payout_phone is null or payout_phone ~ '^\+?[0-9]{8,15}$');

-- 5. Top-ups arrive through the existing payment flow ------------------------------------------------------------------
create or replace function finalize_payment(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare p payments; tr tournaments; n int;
begin
 select * into p from payments where id=p_id for update;
 if not found or p.status<>'pending' then return; end if;  -- idempotent
 update payments set status='successful',paid_at=now() where id=p_id;
 if p.purpose='wallet_topup' then
  perform _wallet_add(p.user_id,p.amount,'topup',p.id,'Top-up');
  insert into notifications(user_id,body) values(p.user_id,'Your wallet was topped up with '||p.amount||' '||p.currency||'.');
 elsif p.purpose='tournament_entry' then
  select * into tr from tournaments where id=p.tournament_id for update;
  select count(*) into n from participants where tournament_id=p.tournament_id and status='registered';
  if n>=tr.max_participants then
   update payments set note='Tournament full: refund needed' where id=p_id;
   insert into notifications(user_id,body) values(p.user_id,'Your payment was received but '||tr.name||' is full. A refund is needed; contact support.');
  else
   insert into participants(tournament_id,user_id) values(p.tournament_id,p.user_id)
    on conflict(tournament_id,user_id) do update set status='registered';
   insert into notifications(user_id,body) values(p.user_id,'Payment confirmed. You are registered for '||tr.name);
  end if;
 end if;
end $$;
revoke all on function finalize_payment(uuid) from public,anon,authenticated;
grant execute on function finalize_payment(uuid) to service_role;

-- 6. Pay an entry fee from the wallet --------------------------------------------------------------------------------------
create or replace function join_with_wallet(t uuid, code text default null) returns text language plpgsql security definer set search_path=public as $$
declare tr tournaments; n int; uid uuid:=auth.uid(); pid uuid; susp boolean;
begin
 if uid is null then raise exception 'Login required'; end if;
 select suspended into susp from profiles where id=uid;
 if susp is null or susp then raise exception 'Your account cannot join tournaments right now.'; end if;
 select * into tr from tournaments where id=t for update;
 if not found or tr.status<>'open' or now()>tr.register_by then raise exception 'Registration closed'; end if;
 if not(tr.entry_fee>0) then raise exception 'This tournament is free. Use Register instead.'; end if;
 if tr.currency<>'SLE' then raise exception 'The wallet pays in SLE only'; end if;
 if tr.is_private and coalesce(tr.invite_code,'')<>coalesce(code,'') then raise exception 'Invalid invite code'; end if;
 if exists(select 1 from participants where tournament_id=t and user_id=uid and status='registered') then raise exception 'You are already registered'; end if;
 select count(*) into n from participants where tournament_id=t and status='registered';
 if n>=tr.max_participants then raise exception 'Tournament is full'; end if;
 insert into payments(user_id,tournament_id,purpose,amount,currency,provider,status,paid_at,note)
  values(uid,t,'tournament_entry',tr.entry_fee,'SLE','wallet','successful',now(),'Paid from wallet') returning id into pid;
 perform _wallet_add(uid,-tr.entry_fee,'entry_fee',pid,'Entry: '||tr.name); -- fails (and undoes everything) if the balance is too low
 insert into participants(tournament_id,user_id) values(t,uid) on conflict(tournament_id,user_id) do update set status='registered';
 insert into notifications(user_id,body) values(uid,'Paid '||tr.entry_fee||' SLE from your wallet. You are registered for '||tr.name);
 return 'ok';
end $$;
revoke all on function join_with_wallet(uuid,text) from public,anon; grant execute on function join_with_wallet(uuid,text) to authenticated;

-- 7. Refunds: wallet-aware, staff may decide, one shared completion routine ----------------------------------------------
drop function if exists request_refund(uuid,text,text);
create or replace function request_refund(p_payment uuid, p_reason text, p_phone text default null) returns void
language plpgsql security definer set search_path=public as $$
declare p payments; uname text; why text:=left(btrim(coalesce(p_reason,'')),300); ph text;
begin
 if auth.uid() is null then raise exception 'Login required'; end if;
 if char_length(why)<3 then raise exception 'Please give a short reason'; end if;
 select * into p from payments where id=p_payment for update;
 if not found or p.user_id<>auth.uid() then raise exception 'Payment not found'; end if;
 if p.purpose='wallet_topup' then raise exception 'Top-ups cannot be refunded. Withdraw the money from your wallet instead.'; end if;
 if p.status<>'successful' then raise exception 'Only paid payments can be refunded'; end if;
 if p.provider<>'wallet' then
  ph:=clean_phone(p_phone);
  if ph is null then raise exception 'Enter the mobile money number to send the refund to'; end if;
 end if;
 if exists(select 1 from refund_requests where payment_id=p.id and status in('requested','approved')) then
  raise exception 'A refund is already in progress for this payment'; end if;
 insert into refund_requests(payment_id,user_id,amount,currency,reason,payout_phone) values(p.id,p.user_id,p.amount,p.currency,why,ph);
 select username into uname from profiles where id=auth.uid();
 insert into notifications(user_id,body) select user_id,'New refund request from '||coalesce(uname,'a player')||'.' from user_roles where role in('admin','staff');
 insert into notifications(user_id,body) values(auth.uid(),'Your refund request was sent. We will review it soon.');
end $$;
revoke all on function request_refund(uuid,text,text) from public,anon; grant execute on function request_refund(uuid,text,text) to authenticated;

create or replace function admin_open_refund(p_payment uuid, p_reason text, p_phone text default null) returns void
language plpgsql security definer set search_path=public as $$
declare p payments; why text:=left(btrim(coalesce(p_reason,'')),300); ph text;
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if char_length(why)<3 then raise exception 'Please give a short reason'; end if;
 ph:=clean_phone(p_phone);
 select * into p from payments where id=p_payment for update;
 if not found then raise exception 'Payment not found'; end if;
 if p.purpose='wallet_topup' then raise exception 'Top-ups cannot be refunded. The player can withdraw the money instead.'; end if;
 if p.status<>'successful' then raise exception 'Only paid payments can be refunded'; end if;
 if exists(select 1 from refund_requests where payment_id=p.id and status in('requested','approved')) then
  raise exception 'A refund is already in progress for this payment'; end if;
 if p.provider='wallet' then ph:=null; end if;
 insert into refund_requests(payment_id,user_id,amount,currency,reason,source,status,decided_by,decided_at,payout_phone)
  values(p.id,p.user_id,p.amount,p.currency,why,'admin','approved',auth.uid(),now(),ph);
 insert into notifications(user_id,body) values(p.user_id,
  'A refund of '||p.amount||' '||p.currency||' was approved.'||
  case when p.provider='wallet' then ' It will be added back to your wallet.'
       when ph is null then ' Open My payments and add the mobile money number we should send it to.'
       else ' We will send the money back and tell you when it is done.' end);
 insert into audit_logs(actor,action,detail) values(auth.uid(),'open_refund',jsonb_build_object('payment',p.id,'amount',p.amount,'reason',why));
end $$;

create or replace function admin_decide_refund(p_id uuid, p_approve boolean, p_note text default null) returns void
language plpgsql security definer set search_path=public as $$
declare r refund_requests; note text:=nullif(left(btrim(coalesce(p_note,'')),300),'');
begin
 if not is_staff() then raise exception 'Staff only'; end if;
 select * into r from refund_requests where id=p_id for update;
 if not found or r.status<>'requested' then raise exception 'This request was already handled'; end if;
 update refund_requests set status=case when p_approve then 'approved' else 'rejected' end,
  admin_note=note, decided_by=auth.uid(), decided_at=now() where id=p_id;
 insert into notifications(user_id,body) values(r.user_id,
  case when p_approve then 'Your refund of '||r.amount||' '||r.currency||' was approved. We will send the money back and tell you when it is done.'
       else 'Your refund request was declined.'||coalesce(' Reason: '||note,'') end);
 insert into audit_logs(actor,action,detail) values(auth.uid(),case when p_approve then 'approve_refund' else 'reject_refund' end,
  jsonb_build_object('refund',p_id,'payment',r.payment_id,'amount',r.amount,'note',note));
end $$;

create or replace function _complete_refund(p_id uuid, p_ref text, p_to_wallet boolean, p_actor uuid) returns void
language plpgsql security definer set search_path=public as $$
declare r refund_requests; p payments;
begin
 select * into r from refund_requests where id=p_id for update;
 if not found or r.status<>'approved' then raise exception 'Approve the request first'; end if;
 select * into p from payments where id=r.payment_id for update;
 if p.status<>'successful' then raise exception 'Payment is not in a refundable state'; end if;
 update refund_requests set status='refunded', refund_reference=left(p_ref,100), refunded_at=now(), decided_at=coalesce(decided_at,now()) where id=p_id;
 update payments set status='refunded', note=left(coalesce(note||' · ','')||case when p_to_wallet then 'Refunded to wallet' else 'Refunded: '||p_ref end,300) where id=p.id;
 if p.purpose='tournament_entry' and p.tournament_id is not null then
  update participants set status='cancelled'
   where tournament_id=p.tournament_id and user_id=p.user_id and status='registered'
     and exists(select 1 from tournaments t where t.id=p.tournament_id and t.status in('open','closed','cancelled'));
 end if;
 if p_to_wallet then perform _wallet_add(r.user_id,r.amount,'refund',r.id,'Refund'); end if;
 insert into notifications(user_id,body) values(r.user_id,
  case when p_to_wallet then 'Your refund of '||r.amount||' '||r.currency||' was added to your wallet.'
       else 'Your refund of '||r.amount||' '||r.currency||' was sent. Reference: '||p_ref end);
 insert into audit_logs(actor,action,detail) values(p_actor,'mark_refunded',jsonb_build_object('refund',p_id,'payment',p.id,'amount',r.amount,'reference',p_ref,'to_wallet',p_to_wallet));
end $$;
revoke all on function _complete_refund(uuid,text,boolean,uuid) from public,anon,authenticated;

create or replace function admin_mark_refunded(p_id uuid, p_reference text) returns void
language plpgsql security definer set search_path=public as $$
declare r refund_requests; p payments; ref text:=left(btrim(coalesce(p_reference,'')),100);
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if char_length(ref)<3 then raise exception 'Enter the transaction reference of the refund'; end if;
 select * into r from refund_requests where id=p_id for update;
 if not found or r.status<>'approved' then raise exception 'Approve the request first'; end if;
 if r.payout_state in('sending','processing') then raise exception 'An automatic payout is in progress. Check its status first.'; end if;
 select * into p from payments where id=r.payment_id;
 if p.provider='wallet' then raise exception 'This was paid from the wallet. Use "Refund to wallet".'; end if;
 perform _complete_refund(p_id,ref,false,auth.uid());
end $$;

create or replace function admin_refund_to_wallet(p_id uuid) returns void
language plpgsql security definer set search_path=public as $$
declare r refund_requests;
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 select * into r from refund_requests where id=p_id for update;
 if not found or r.status<>'approved' then raise exception 'Approve the request first'; end if;
 if r.payout_state in('sending','processing') then raise exception 'An automatic payout is in progress. Check its status first.'; end if;
 perform _complete_refund(p_id,'Wallet',true,auth.uid());
end $$;

-- 8. Prizes ------------------------------------------------------------------------------------------------------------------
create or replace function mark_payout_paid(p_id uuid,p_note text default null) returns void language plpgsql security definer set search_path=public as $$
declare p payouts; t tournaments;
begin
 select * into p from payouts where id=p_id for update; select * into t from tournaments where id=p.tournament_id;
 if not found or (t.host_id<>auth.uid() and not is_admin()) then raise exception 'Only the host can do this'; end if;
 if p.status<>'pending' then raise exception 'This prize is already paid'; end if;
 if p.payout_state in('sending','processing') then raise exception 'An automatic payout is in progress. Check its status first.'; end if;
 update payouts set status='paid',paid_at=now(),note=left(p_note,200) where id=p_id;
 insert into notifications(user_id,body) values(p.user_id,'Your prize for '||t.name||' was marked as paid. Tell the host if you did not receive it.');
end $$;

create or replace function admin_pay_prize_to_wallet(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare p payouts; t tournaments;
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 select * into p from payouts where id=p_id for update;
 if not found then raise exception 'Prize not found'; end if;
 if p.status<>'pending' then raise exception 'This prize is already paid'; end if;
 if p.payout_state in('sending','processing') then raise exception 'An automatic payout is in progress. Check its status first.'; end if;
 if p.amount<=0 then raise exception 'There is no amount to pay'; end if;
 select * into t from tournaments where id=p.tournament_id;
 perform _wallet_add(p.user_id,p.amount,'prize',p.id,'Prize: '||t.name);
 update payouts set status='paid',paid_at=now(),note=left(coalesce(note||' · ','')||'Paid to wallet',200) where id=p_id;
 insert into notifications(user_id,body) values(p.user_id,'Your prize of '||p.amount||' SLE for '||t.name||' was added to your wallet.');
 insert into audit_logs(actor,action,detail) values(auth.uid(),'prize_to_wallet',jsonb_build_object('prize',p_id,'user',p.user_id,'amount',p.amount));
end $$;

-- 9. Withdrawals -------------------------------------------------------------------------------------------------------------
create or replace function request_withdrawal(p_amount numeric,p_phone text,p_provider text) returns void language plpgsql security definer set search_path=public as $$
declare ph text:=clean_phone(p_phone); wid uuid; amt numeric(12,2):=round(coalesce(p_amount,0),2); uname text;
begin
 if auth.uid() is null then raise exception 'Login required'; end if;
 if ph is null then raise exception 'Enter the mobile money number to send the money to'; end if;
 if p_provider not in('m17','m18') then raise exception 'Choose Orange Money or Afrimoney'; end if;
 if amt<5 then raise exception 'The smallest withdrawal is 5 SLE'; end if;
 if (select count(*) from withdrawals where user_id=auth.uid() and status='requested')>=3 then raise exception 'You already have 3 withdrawals waiting'; end if;
 insert into withdrawals(user_id,amount,phone,provider) values(auth.uid(),amt,ph,p_provider) returning id into wid;
 perform _wallet_add(auth.uid(),-amt,'withdrawal',wid,'Withdrawal'); -- holds the money; fails if the balance is too low
 select username into uname from profiles where id=auth.uid();
 insert into notifications(user_id,body) select user_id,'New withdrawal request: '||amt||' SLE from '||coalesce(uname,'a player')||'.' from user_roles where role='admin';
 insert into notifications(user_id,body) values(auth.uid(),'Your withdrawal of '||amt||' SLE was requested. We will send it to '||ph||'.');
end $$;
revoke all on function request_withdrawal(numeric,text,text) from public,anon; grant execute on function request_withdrawal(numeric,text,text) to authenticated;

create or replace function _return_withdrawal(p_id uuid,p_new text,p_note text,p_actor uuid) returns void language plpgsql security definer set search_path=public as $$
declare w withdrawals;
begin
 select * into w from withdrawals where id=p_id for update;
 if not found or w.status<>'requested' then raise exception 'This withdrawal was already handled'; end if;
 if w.payout_state in('sending','processing') then raise exception 'An automatic payout is in progress. Check its status first.'; end if;
 update withdrawals set status=p_new,note=left(p_note,200),decided_by=p_actor,decided_at=now() where id=p_id;
 perform _wallet_add(w.user_id,w.amount,'withdrawal_reversal',w.id,'Withdrawal returned');
end $$;
revoke all on function _return_withdrawal(uuid,text,text,uuid) from public,anon,authenticated;

create or replace function cancel_withdrawal(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
begin
 if not exists(select 1 from withdrawals where id=p_id and user_id=auth.uid()) then raise exception 'Withdrawal not found'; end if;
 perform _return_withdrawal(p_id,'cancelled','Cancelled by the player',auth.uid());
end $$;
revoke all on function cancel_withdrawal(uuid) from public,anon; grant execute on function cancel_withdrawal(uuid) to authenticated;

create or replace function admin_reject_withdrawal(p_id uuid,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare w withdrawals; why text:=left(btrim(coalesce(p_note,'')),200);
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if char_length(why)<3 then raise exception 'Please give a short reason'; end if;
 perform _return_withdrawal(p_id,'rejected',why,auth.uid());
 select * into w from withdrawals where id=p_id;
 insert into notifications(user_id,body) values(w.user_id,'Your withdrawal of '||w.amount||' SLE was declined and the money is back in your wallet. Reason: '||why);
 insert into audit_logs(actor,action,detail) values(auth.uid(),'reject_withdrawal',jsonb_build_object('withdrawal',p_id,'amount',w.amount,'reason',why));
end $$;

create or replace function admin_mark_withdrawal_paid(p_id uuid,p_reference text) returns void language plpgsql security definer set search_path=public as $$
declare w withdrawals; ref text:=left(btrim(coalesce(p_reference,'')),100);
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if char_length(ref)<3 then raise exception 'Enter the transaction reference'; end if;
 select * into w from withdrawals where id=p_id for update;
 if not found or w.status<>'requested' then raise exception 'This withdrawal was already handled'; end if;
 if w.payout_state in('sending','processing') then raise exception 'An automatic payout is in progress. Check its status first.'; end if;
 update withdrawals set status='paid',paid_at=now(),reference=ref,decided_by=auth.uid(),decided_at=now() where id=p_id;
 insert into notifications(user_id,body) values(w.user_id,'Your withdrawal of '||w.amount||' SLE was sent to '||w.phone||'. Reference: '||ref);
 insert into audit_logs(actor,action,detail) values(auth.uid(),'withdrawal_paid',jsonb_build_object('withdrawal',p_id,'amount',w.amount,'reference',ref));
end $$;

-- 10. Used only by the send-payout edge function (service role). Nothing here moves money by itself. ------------------------
create or replace function payout_claim(p_kind text,p_id uuid,p_provider text,p_actor uuid,p_phone text default null) returns jsonb
language plpgsql security definer set search_path=public as $$
declare tbl text; r record; ph text:=clean_phone(p_phone); want text;
begin
 if p_provider not in('m17','m18') then raise exception 'Choose Orange Money or Afrimoney'; end if;
 if not exists(select 1 from user_roles where user_id=p_actor and role='admin') then raise exception 'Admins only'; end if;
 tbl:=case p_kind when 'refund' then 'refund_requests' when 'prize' then 'payouts' when 'withdrawal' then 'withdrawals' else null end;
 if tbl is null then raise exception 'Unknown payout type'; end if;
 want:=case p_kind when 'refund' then 'approved' when 'prize' then 'pending' else 'requested' end;
 execute format('select id,amount,status,payout_state,payout_attempts,%s as phone from %I where id=$1 for update',
  case when p_kind='withdrawal' then 'phone' else 'payout_phone' end, tbl) into r using p_id;
 if r.id is null then raise exception 'Not found'; end if;
 if r.status<>want then raise exception 'This is not waiting to be paid'; end if;
 if r.payout_state in('processing','completed') then raise exception 'A payout is already in progress or finished'; end if;
 if r.amount<=0 then raise exception 'There is nothing to pay'; end if;
 if p_kind<>'withdrawal' then ph:=coalesce(ph,r.phone); else ph:=r.phone; end if;
 if ph is null then raise exception 'No mobile money number yet. Enter one first.'; end if;
 if p_kind='withdrawal' then
  execute format('update %I set payout_state=''sending'',payout_provider=$2,payout_by=$3,payout_failure=null where id=$1',tbl) using p_id,p_provider,p_actor;
 else
  execute format('update %I set payout_state=''sending'',payout_provider=$2,payout_by=$3,payout_failure=null,payout_phone=$4 where id=$1',tbl) using p_id,p_provider,p_actor,ph;
 end if;
 return jsonb_build_object('amount',r.amount,'phone',ph,'attempt',r.payout_attempts);
end $$;

create or replace function payout_attach(p_kind text,p_id uuid,p_mid text) returns void language plpgsql security definer set search_path=public as $$
declare tbl text:=case p_kind when 'refund' then 'refund_requests' when 'prize' then 'payouts' when 'withdrawal' then 'withdrawals' else null end;
begin
 if tbl is null then raise exception 'Unknown payout type'; end if;
 execute format('update %I set payout_state=''processing'',monime_payout_id=$2 where id=$1 and payout_state in(''sending'',''processing'')',tbl) using p_id,p_mid;
end $$;

-- definite=true: the provider clearly refused, so a retry gets a fresh idempotency key. definite=false: we do not know what happened.
create or replace function payout_fail(p_kind text,p_id uuid,p_msg text,p_definite boolean) returns void language plpgsql security definer set search_path=public as $$
declare tbl text:=case p_kind when 'refund' then 'refund_requests' when 'prize' then 'payouts' when 'withdrawal' then 'withdrawals' else null end;
begin
 if tbl is null then raise exception 'Unknown payout type'; end if;
 if p_definite then
  execute format('update %I set payout_state=''failed'',payout_failure=left($2,200),payout_attempts=payout_attempts+1 where id=$1 and payout_state in(''sending'',''processing'')',tbl) using p_id,p_msg;
 else
  execute format('update %I set payout_failure=left($2,200) where id=$1 and payout_state=''sending''',tbl) using p_id,p_msg;
 end if;
end $$;

create or replace function payout_complete(p_kind text,p_id uuid,p_mid text) returns void language plpgsql security definer set search_path=public as $$
declare r refund_requests; pr payouts; w withdrawals; t tournaments;
begin
 if p_kind='refund' then
  select * into r from refund_requests where id=p_id for update;
  if not found then raise exception 'Not found'; end if;
  if r.status='refunded' then return; end if;
  update refund_requests set payout_state='completed',monime_payout_id=p_mid where id=p_id;
  perform _complete_refund(p_id,'Monime '||p_mid,false,r.payout_by);
 elsif p_kind='prize' then
  select * into pr from payouts where id=p_id for update;
  if not found then raise exception 'Not found'; end if;
  if pr.status='paid' then return; end if;
  select * into t from tournaments where id=pr.tournament_id;
  update payouts set status='paid',paid_at=now(),payout_state='completed',monime_payout_id=p_mid,note=left(coalesce(note||' · ','')||'Sent via Monime',200) where id=p_id;
  insert into notifications(user_id,body) values(pr.user_id,'Your prize of '||pr.amount||' SLE for '||t.name||' was sent to your mobile money.');
  insert into audit_logs(actor,action,detail) values(pr.payout_by,'prize_sent',jsonb_build_object('prize',p_id,'amount',pr.amount,'monime',p_mid));
 elsif p_kind='withdrawal' then
  select * into w from withdrawals where id=p_id for update;
  if not found then raise exception 'Not found'; end if;
  if w.status='paid' then return; end if;
  if w.status<>'requested' then raise exception 'This withdrawal was already handled'; end if;
  update withdrawals set status='paid',paid_at=now(),reference='Monime '||p_mid,payout_state='completed',monime_payout_id=p_mid,decided_by=w.payout_by,decided_at=now() where id=p_id;
  insert into notifications(user_id,body) values(w.user_id,'Your withdrawal of '||w.amount||' SLE was sent to '||w.phone||'.');
  insert into audit_logs(actor,action,detail) values(w.payout_by,'withdrawal_sent',jsonb_build_object('withdrawal',p_id,'amount',w.amount,'monime',p_mid));
 else raise exception 'Unknown payout type'; end if;
end $$;

revoke all on function payout_claim(text,uuid,text,uuid,text) from public,anon,authenticated;
revoke all on function payout_attach(text,uuid,text) from public,anon,authenticated;
revoke all on function payout_fail(text,uuid,text,boolean) from public,anon,authenticated;
revoke all on function payout_complete(text,uuid,text) from public,anon,authenticated;
grant execute on function payout_claim(text,uuid,text,uuid,text) to service_role;
grant execute on function payout_attach(text,uuid,text) to service_role;
grant execute on function payout_fail(text,uuid,text,boolean) to service_role;
grant execute on function payout_complete(text,uuid,text) to service_role;

-- Admin clears a stuck "sending" or "failed" mark after checking the Monime dashboard. Retrying later reuses the same
-- idempotency key, so Monime will not pay twice for the same item.
create or replace function admin_reset_payout(p_kind text,p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare tbl text:=case p_kind when 'refund' then 'refund_requests' when 'prize' then 'payouts' when 'withdrawal' then 'withdrawals' else null end;
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if tbl is null then raise exception 'Unknown payout type'; end if;
 execute format('update %I set payout_state=null,payout_failure=null where id=$1 and payout_state in(''sending'',''failed'')',tbl) using p_id;
 insert into audit_logs(actor,action,detail) values(auth.uid(),'reset_payout',jsonb_build_object('kind',p_kind,'id',p_id));
end $$;
revoke all on function admin_reset_payout(text,uuid) from public,anon; grant execute on function admin_reset_payout(text,uuid) to authenticated;

-- 11. Staff management and wallet corrections (admin only) -----------------------------------------------------------------
create or replace function admin_set_staff(p_user uuid,p_on boolean) returns void language plpgsql security definer set search_path=public as $$
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if not exists(select 1 from profiles where id=p_user) then raise exception 'User not found'; end if;
 if exists(select 1 from user_roles where user_id=p_user and role='admin') then raise exception 'This person is already an admin'; end if;
 if p_on then insert into user_roles(user_id,role) values(p_user,'staff') on conflict do nothing;
 else delete from user_roles where user_id=p_user and role='staff'; end if;
 insert into audit_logs(actor,action,detail) values(auth.uid(),case when p_on then 'add_staff' else 'remove_staff' end,jsonb_build_object('user',p_user));
end $$;
revoke all on function admin_set_staff(uuid,boolean) from public,anon; grant execute on function admin_set_staff(uuid,boolean) to authenticated;

create or replace function admin_list_staff() returns table(user_id uuid,username text) language plpgsql stable security definer set search_path=public as $$
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 return query select r.user_id,p.username from user_roles r join profiles p on p.id=r.user_id where r.role='staff' order by p.username;
end $$;
revoke all on function admin_list_staff() from public,anon; grant execute on function admin_list_staff() to authenticated;

create or replace function admin_wallet_of(p_user uuid) returns numeric language plpgsql stable security definer set search_path=public as $$
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 return coalesce((select sum(amount) from wallet_ledger where user_id=p_user),0);
end $$;
revoke all on function admin_wallet_of(uuid) from public,anon; grant execute on function admin_wallet_of(uuid) to authenticated;

create or replace function admin_wallet_adjust(p_user uuid,p_amount numeric,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare why text:=left(btrim(coalesce(p_note,'')),200); amt numeric(12,2):=round(coalesce(p_amount,0),2);
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if char_length(why)<3 then raise exception 'Write the reason for this correction'; end if;
 if amt=0 or abs(amt)>100000 then raise exception 'Enter an amount between 0.01 and 100000 (use a minus sign to take money out)'; end if;
 perform _wallet_add(p_user,amt,'adjustment',null,why);
 insert into notifications(user_id,body) values(p_user,'Your wallet was '||case when amt>0 then 'credited with ' else 'debited by ' end||abs(amt)||' SLE. Reason: '||why);
 insert into audit_logs(actor,action,detail) values(auth.uid(),'wallet_adjust',jsonb_build_object('user',p_user,'amount',amt,'reason',why));
end $$;
revoke all on function admin_wallet_adjust(uuid,numeric,text) from public,anon; grant execute on function admin_wallet_adjust(uuid,numeric,text) to authenticated;

-- 12. Dashboard numbers: top-ups are not income, wallet balances are money we owe players -------------------------------
create or replace function admin_dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path=public as $$
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 return jsonb_build_object(
  'users',(select count(*) from profiles),
  'users_7d',(select count(*) from profiles where created_at>now()-interval '7 days'),
  'suspended',(select count(*) from profiles where suspended),
  'tournaments_open',(select count(*) from tournaments where status in('open','closed')),
  'tournaments_live',(select count(*) from tournaments where status='live'),
  'listings_active',(select count(*) from listings where status='active'),
  'revenue_total',(select coalesce(sum(amount),0) from payments where status='successful' and currency='SLE' and purpose<>'wallet_topup'),
  'revenue_30d',(select coalesce(sum(amount),0) from payments where status='successful' and currency='SLE' and purpose<>'wallet_topup' and paid_at>now()-interval '30 days'),
  'refunded_total',(select coalesce(sum(amount),0) from payments where status='refunded' and currency='SLE' and purpose<>'wallet_topup'),
  'payments_pending',(select count(*) from payments where status='pending' and created_at>now()-interval '3 days'),
  'refunds_requested',(select count(*) from refund_requests where status='requested'),
  'refunds_approved',(select count(*) from refund_requests where status='approved'),
  'needs_refund',(select count(*) from payments p where p.status='successful' and p.note like 'Tournament full%'
     and not exists(select 1 from refund_requests r where r.payment_id=p.id)),
  'reports_open',(select count(*) from reports where status='open'),
  'disputes_open',(select count(*) from matches where status='disputed'),
  'wallets_total',(select coalesce(sum(amount),0) from wallet_ledger),
  'withdrawals_pending',(select count(*) from withdrawals where status='requested'),
  'prizes_pending',(select count(*) from payouts where status='pending' and amount>0));
end $$;

create or replace function admin_revenue_by_day(p_days int default 14) returns table(day date, total numeric, n int)
language plpgsql stable security definer set search_path=public as $$
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 p_days:=least(greatest(coalesce(p_days,14),1),90);
 return query
  select g::date, coalesce(sum(p.amount),0), count(p.id)::int
  from generate_series(current_date-(p_days-1),current_date,interval '1 day') g
  left join payments p on p.status='successful' and p.currency='SLE' and p.purpose<>'wallet_topup' and p.paid_at::date=g::date
  group by g order by g;
end $$;

-- 13. Sales report for any date range ---------------------------------------------------------------------------------------
create or replace function admin_sales_report(p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare d1 date:=coalesce(p_from,current_date-29); d2 date:=coalesce(p_to,current_date);
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if d2<d1 then raise exception 'The end date is before the start date'; end if;
 if d2-d1>366 then raise exception 'Choose a range of one year or less'; end if;
 return jsonb_build_object(
  'from',d1,'to',d2,
  'collected',(select coalesce(sum(amount),0) from payments where purpose<>'wallet_topup' and currency='SLE' and status in('successful','refunded') and paid_at::date between d1 and d2),
  'entries',(select count(*) from payments where purpose<>'wallet_topup' and status in('successful','refunded') and paid_at::date between d1 and d2),
  'via_wallet',(select coalesce(sum(amount),0) from payments where provider='wallet' and purpose<>'wallet_topup' and status in('successful','refunded') and paid_at::date between d1 and d2),
  'refunded',(select coalesce(sum(amount),0) from refund_requests where status='refunded' and currency='SLE' and refunded_at::date between d1 and d2),
  'refund_count',(select count(*) from refund_requests where status='refunded' and refunded_at::date between d1 and d2),
  'topups',(select coalesce(sum(amount),0) from payments where purpose='wallet_topup' and status='successful' and paid_at::date between d1 and d2),
  'prizes_paid',(select coalesce(sum(amount),0) from payouts where status='paid' and paid_at::date between d1 and d2),
  'withdrawals_paid',(select coalesce(sum(amount),0) from withdrawals where status='paid' and paid_at::date between d1 and d2),
  'by_day',(select coalesce(jsonb_agg(jsonb_build_object('day',g::date,'total',coalesce(s.total,0),'n',coalesce(s.n,0)) order by g),'[]'::jsonb)
     from generate_series(d1,d2,interval '1 day') g
     left join (select paid_at::date d,sum(amount) total,count(*) n from payments
       where purpose<>'wallet_topup' and currency='SLE' and status in('successful','refunded') and paid_at::date between d1 and d2 group by 1) s on s.d=g::date),
  'by_tournament',(select coalesce(jsonb_agg(jsonb_build_object('name',x.name,'entries',x.entries,'collected',x.collected,'refunded',x.refunded) order by x.collected desc),'[]'::jsonb)
     from (select tn.name,count(p.id) entries,sum(p.amount) collected,coalesce(sum(p.amount) filter(where p.status='refunded'),0) refunded
       from payments p join tournaments tn on tn.id=p.tournament_id
       where p.purpose='tournament_entry' and p.status in('successful','refunded') and p.paid_at::date between d1 and d2
       group by tn.id,tn.name order by 3 desc limit 15) x),
  'by_player',(select coalesce(jsonb_agg(jsonb_build_object('name',y.username,'entries',y.entries,'spent',y.spent) order by y.spent desc),'[]'::jsonb)
     from (select pr.username,count(p.id) entries,coalesce(sum(p.amount) filter(where p.status='successful'),0) spent
       from payments p join profiles pr on pr.id=p.user_id
       where p.purpose<>'wallet_topup' and p.status in('successful','refunded') and p.paid_at::date between d1 and d2
       group by pr.id,pr.username order by 3 desc limit 10) y));
end $$;
revoke all on function admin_sales_report(date,date) from public,anon; grant execute on function admin_sales_report(date,date) to authenticated;

-- 14. Staff may message players; everything else above stays admin only ------------------------------------------------------
create or replace function admin_notify_user(p_u uuid, p_body text) returns void
language plpgsql security definer set search_path=public as $$
declare b text:=left(btrim(coalesce(p_body,'')),300);
begin
 if not is_staff() then raise exception 'Staff only'; end if;
 if char_length(b)<3 then raise exception 'Write a short message first'; end if;
 if not exists(select 1 from profiles where id=p_u) then raise exception 'User not found'; end if;
 insert into notifications(user_id,body) values(p_u,b);
 insert into audit_logs(actor,action,detail) values(auth.uid(),'notify_user',jsonb_build_object('user',p_u,'message',b));
end $$;

-- 15. Who may call what ---------------------------------------------------------------------------------------------------------
revoke all on function admin_open_refund(uuid,text,text) from public,anon;
revoke all on function admin_decide_refund(uuid,boolean,text) from public,anon;
revoke all on function admin_mark_refunded(uuid,text) from public,anon;
revoke all on function admin_refund_to_wallet(uuid) from public,anon;
revoke all on function mark_payout_paid(uuid,text) from public,anon;
revoke all on function admin_pay_prize_to_wallet(uuid) from public,anon;
revoke all on function admin_reject_withdrawal(uuid,text) from public,anon;
revoke all on function admin_mark_withdrawal_paid(uuid,text) from public,anon;
revoke all on function admin_dashboard_stats() from public,anon;
revoke all on function admin_revenue_by_day(int) from public,anon;
revoke all on function admin_notify_user(uuid,text) from public,anon;
grant execute on function admin_open_refund(uuid,text,text) to authenticated;
grant execute on function admin_decide_refund(uuid,boolean,text) to authenticated;
grant execute on function admin_mark_refunded(uuid,text) to authenticated;
grant execute on function admin_refund_to_wallet(uuid) to authenticated;
grant execute on function mark_payout_paid(uuid,text) to authenticated;
grant execute on function admin_pay_prize_to_wallet(uuid) to authenticated;
grant execute on function admin_reject_withdrawal(uuid,text) to authenticated;
grant execute on function admin_mark_withdrawal_paid(uuid,text) to authenticated;
grant execute on function admin_dashboard_stats() to authenticated;
grant execute on function admin_revenue_by_day(int) to authenticated;
grant execute on function admin_notify_user(uuid,text) to authenticated;
