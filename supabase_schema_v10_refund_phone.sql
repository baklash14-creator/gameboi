-- GAME BOI v10: refunds now carry the mobile money number to send the money to.
-- Run once in Supabase > SQL Editor, after v9 (safe to re-run).
-- Why: the app never stored the payer's phone number, so admins had nothing to send the refund to.
-- Players give the number when they ask for a refund. For refunds started by an admin (cancelled or
-- full tournament) the player is asked to add it on My payments.

alter table refund_requests add column if not exists payout_phone text;
alter table refund_requests drop constraint if exists refund_phone_format;
alter table refund_requests add constraint refund_phone_format check(payout_phone is null or payout_phone ~ '^\+?[0-9]{8,15}$');

-- keeps digits (and a leading +), rejects anything that is not a plausible phone number
create or replace function clean_phone(p text) returns text language plpgsql immutable as $$
declare s text:=regexp_replace(coalesce(p,''),'[^0-9+]','','g');
begin
 if s='' then return null; end if;
 if s !~ '^\+?[0-9]{8,15}$' then raise exception 'Enter a valid mobile money number (digits only), for example 076123456'; end if;
 return s;
end $$;

drop function if exists request_refund(uuid,text);
drop function if exists admin_open_refund(uuid,text);

create or replace function request_refund(p_payment uuid, p_reason text, p_phone text) returns void
language plpgsql security definer set search_path=public as $$
declare p payments; uname text; why text:=left(btrim(coalesce(p_reason,'')),300); ph text;
begin
 if auth.uid() is null then raise exception 'Login required'; end if;
 if char_length(why)<3 then raise exception 'Please give a short reason'; end if;
 ph:=clean_phone(p_phone);
 if ph is null then raise exception 'Enter the mobile money number to send the refund to'; end if;
 select * into p from payments where id=p_payment for update;
 if not found or p.user_id<>auth.uid() then raise exception 'Payment not found'; end if;
 if p.status<>'successful' then raise exception 'Only paid payments can be refunded'; end if;
 if exists(select 1 from refund_requests where payment_id=p.id and status in('requested','approved')) then
  raise exception 'A refund is already in progress for this payment'; end if;
 insert into refund_requests(payment_id,user_id,amount,currency,reason,payout_phone) values(p.id,p.user_id,p.amount,p.currency,why,ph);
 select username into uname from profiles where id=auth.uid();
 insert into notifications(user_id,body) select user_id,'New refund request from '||coalesce(uname,'a player')||'.' from user_roles where role='admin';
 insert into notifications(user_id,body) values(auth.uid(),'Your refund request was sent. We will review it soon.');
end $$;

create or replace function admin_open_refund(p_payment uuid, p_reason text, p_phone text default null) returns void
language plpgsql security definer set search_path=public as $$
declare p payments; why text:=left(btrim(coalesce(p_reason,'')),300); ph text;
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if char_length(why)<3 then raise exception 'Please give a short reason'; end if;
 ph:=clean_phone(p_phone);
 select * into p from payments where id=p_payment for update;
 if not found then raise exception 'Payment not found'; end if;
 if p.status<>'successful' then raise exception 'Only paid payments can be refunded'; end if;
 if exists(select 1 from refund_requests where payment_id=p.id and status in('requested','approved')) then
  raise exception 'A refund is already in progress for this payment'; end if;
 insert into refund_requests(payment_id,user_id,amount,currency,reason,source,status,decided_by,decided_at,payout_phone)
  values(p.id,p.user_id,p.amount,p.currency,why,'admin','approved',auth.uid(),now(),ph);
 insert into notifications(user_id,body) values(p.user_id,
  'A refund of '||p.amount||' '||p.currency||' was approved.'||
  case when ph is null then ' Open My payments and add the mobile money number we should send it to.'
       else ' We will send the money back and tell you when it is done.' end);
 insert into audit_logs(actor,action,detail) values(auth.uid(),'open_refund',jsonb_build_object('payment',p.id,'amount',p.amount,'reason',why));
end $$;

-- same as v9, but players are now asked for their number
create or replace function admin_cancel_tournament(p_t uuid, p_reason text) returns int
language plpgsql security definer set search_path=public as $$
declare tr tournaments; p payments; n int:=0; why text:=left(btrim(coalesce(p_reason,'')),250);
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if char_length(why)<3 then raise exception 'Please give a short reason'; end if;
 select * into tr from tournaments where id=p_t for update;
 if not found then raise exception 'Tournament not found'; end if;
 if tr.status in('finished','cancelled') then raise exception 'This tournament is already %', tr.status; end if;
 update tournaments set status='cancelled' where id=p_t;
 for p in select * from payments where tournament_id=p_t and purpose='tournament_entry' and status='successful' for update loop
  if not exists(select 1 from refund_requests where payment_id=p.id and status in('requested','approved')) then
   insert into refund_requests(payment_id,user_id,amount,currency,reason,source,status,decided_by,decided_at)
    values(p.id,p.user_id,p.amount,p.currency,'Tournament cancelled: '||why,'admin','approved',auth.uid(),now());
   insert into notifications(user_id,body) values(p.user_id,'Your entry fee for '||tr.name||' will be refunded. Open My payments and add the mobile money number we should send it to.');
   n:=n+1;
  end if;
 end loop;
 insert into audit_logs(actor,action,detail) values(auth.uid(),'cancel_tournament',jsonb_build_object('tournament',p_t,'reason',why,'refunds_queued',n));
 return n;
end $$;

-- the player (or an admin fixing a typo) adds or changes the number on an unfinished refund
create or replace function set_refund_phone(p_id uuid, p_phone text) returns void
language plpgsql security definer set search_path=public as $$
declare r refund_requests; ph text;
begin
 if auth.uid() is null then raise exception 'Login required'; end if;
 ph:=clean_phone(p_phone);
 if ph is null then raise exception 'Enter the mobile money number to send the refund to'; end if;
 select * into r from refund_requests where id=p_id for update;
 if not found or (r.user_id<>auth.uid() and not is_admin()) then raise exception 'Refund not found'; end if;
 if r.status not in('requested','approved') then raise exception 'This refund is already finished'; end if;
 update refund_requests set payout_phone=ph where id=p_id;
 if r.user_id=auth.uid() and r.status='approved' then
  insert into notifications(user_id,body) select user_id,'A player added the number for an approved refund.' from user_roles where role='admin';
 end if;
 if r.user_id<>auth.uid() then
  insert into audit_logs(actor,action,detail) values(auth.uid(),'set_refund_phone',jsonb_build_object('refund',p_id));
 end if;
end $$;

revoke all on function clean_phone(text) from public,anon,authenticated;
revoke all on function request_refund(uuid,text,text) from public,anon;
revoke all on function admin_open_refund(uuid,text,text) from public,anon;
revoke all on function set_refund_phone(uuid,text) from public,anon;
revoke all on function admin_cancel_tournament(uuid,text) from public,anon;
grant execute on function request_refund(uuid,text,text) to authenticated;
grant execute on function admin_open_refund(uuid,text,text) to authenticated;
grant execute on function set_refund_phone(uuid,text) to authenticated;
grant execute on function admin_cancel_tournament(uuid,text) to authenticated;
