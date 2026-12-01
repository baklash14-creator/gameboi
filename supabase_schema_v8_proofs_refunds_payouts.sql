-- GAME BOI v8: result proof screenshots, refund records, Monime prize payouts.
-- Run once in Supabase -> SQL Editor (after v1 to v7). Safe to re-run.

-- ============ 1. RESULT PROOF SCREENSHOTS (private bucket) ============
create or replace function safe_uuid(t text) returns uuid language plpgsql immutable as $$
begin return t::uuid; exception when others then return null; end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('match-proofs', 'match-proofs', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 2097152, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists match_proofs(
 id uuid primary key default gen_random_uuid(),
 match_id uuid not null references matches on delete cascade,
 user_id uuid not null references profiles on delete cascade,
 path text not null unique check(char_length(path)<=200),
 note text check(char_length(note)<=200),
 created_at timestamptz not null default now());
create index if not exists match_proofs_m on match_proofs(match_id,created_at);
alter table match_proofs enable row level security;
drop policy if exists "proof read" on match_proofs;
create policy "proof read" on match_proofs for select using(can_see_match(match_id));
drop policy if exists "proof add" on match_proofs;
create policy "proof add" on match_proofs for insert with check(
 user_id=auth.uid() and can_see_match(match_id) and path like match_id::text||'/'||auth.uid()::text||'-%');
drop policy if exists "proof delete own" on match_proofs;
create policy "proof delete own" on match_proofs for delete using(
 user_id=auth.uid() and exists(select 1 from matches m where m.id=match_id and m.status<>'verified'));

create or replace function proof_guard() returns trigger language plpgsql security definer set search_path=public as $$
declare m matches; t tournaments;
begin
 select * into m from matches where id=new.match_id;
 if m.status='verified' and not is_admin() then raise exception 'This result is already verified'; end if;
 if (select count(*) from match_proofs where match_id=new.match_id and user_id=new.user_id)>=3 then
  raise exception 'You can add up to 3 screenshots per match'; end if;
 select * into t from tournaments where id=m.tournament_id;
 insert into notifications(user_id,body)
  select u,'A result screenshot was added to your '||t.name||' match' from unnest(array[m.p1,m.p2,t.host_id]) u
  where u is not null and u<>new.user_id;
 return new;
end $$;
drop trigger if exists trg_proof_guard on match_proofs;
create trigger trg_proof_guard before insert on match_proofs for each row execute function proof_guard();

-- Files: only people who can see the match may read or add; each person may add 3 files per match.
drop policy if exists "proof files read" on storage.objects;
create policy "proof files read" on storage.objects for select to authenticated
 using(bucket_id='match-proofs' and can_see_match(safe_uuid((storage.foldername(name))[1])));
drop policy if exists "proof files upload" on storage.objects;
create policy "proof files upload" on storage.objects for insert to authenticated
 with check(bucket_id='match-proofs'
  and can_see_match(safe_uuid((storage.foldername(name))[1]))
  and split_part(name,'/',2) like auth.uid()::text||'-%'
  and (select count(*) from storage.objects o where o.bucket_id='match-proofs'
        and o.name like (storage.foldername(storage.objects.name))[1]||'/'||auth.uid()::text||'-%')<3);
drop policy if exists "proof files delete own" on storage.objects;
create policy "proof files delete own" on storage.objects for delete to authenticated
 using(bucket_id='match-proofs' and split_part(name,'/',2) like auth.uid()::text||'-%');

-- ============ 2. REFUND RECORDS (admin only) ============
-- This only RECORDS a refund. Send the money back from Monime (or by hand) first.
create or replace function admin_refund_payment(p_id uuid, p_note text default null) returns void language plpgsql security definer set search_path=public as $$
declare p payments; t tournaments;
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 select * into p from payments where id=p_id for update;
 if not found then raise exception 'Payment not found'; end if;
 if p.status<>'successful' then raise exception 'Only successful payments can be marked refunded'; end if;
 update payments set status='refunded', note=left(coalesce(nullif(trim(p_note),''),'Refunded by admin'),200) where id=p_id;
 select * into t from tournaments where id=p.tournament_id;
 if found and t.status in('open','closed','cancelled') then
  update participants set status='cancelled' where tournament_id=p.tournament_id and user_id=p.user_id and status='registered';
 end if;
 insert into audit_logs(actor,action,detail) values(auth.uid(),'refund_payment',
  jsonb_build_object('payment',p_id,'amount',p.amount,'user',p.user_id,'tournament',p.tournament_id));
 insert into notifications(user_id,body) values(p.user_id,
  'Your entry fee of '||p.amount||' '||p.currency||coalesce(' for '||t.name,'')||' was refunded. It can take a little while to show in your mobile money account.');
end $$;

-- ============ 3. MONIME PRIZE PAYOUTS (called only by the send-payout function) ============
alter table payouts add column if not exists provider text;
alter table payouts add column if not exists phone_tail text;      -- last 3 digits only, never the full number
alter table payouts add column if not exists provider_ref text;    -- Monime payout id
alter table payouts add column if not exists attempts int not null default 0;
alter table payouts add column if not exists failure text;
alter table payouts add column if not exists sent_by uuid references profiles;
alter table payouts add column if not exists sent_at timestamptz;
alter table payouts drop constraint if exists payouts_status_check;
alter table payouts add constraint payouts_status_check check(status in('pending','sending','paid','failed'));

-- A host can no longer mark a prize "paid" while a Monime payout is in progress.
create or replace function mark_payout_paid(p_id uuid,p_note text default null) returns void language plpgsql security definer set search_path=public as $$
declare p payouts; t tournaments;
begin
 select * into p from payouts where id=p_id for update; select * into t from tournaments where id=p.tournament_id;
 if not found or (t.host_id<>auth.uid() and not is_admin()) then raise exception 'Only the host can do this'; end if;
 if p.status='sending' then raise exception 'A Monime payout is in progress for this prize'; end if;
 update payouts set status='paid',paid_at=now(),note=left(p_note,200) where id=p_id;
 insert into notifications(user_id,body) values(p.user_id,'Your prize for '||t.name||' was marked as paid. Tell the host if you did not receive it.');
end $$;

-- Locks the payout and decides if it may be sent. Returns what the function must do next.
create or replace function begin_payout(p_id uuid,p_admin uuid,p_provider text,p_tail text) returns jsonb language plpgsql security definer set search_path=public as $$
declare p payouts; t tournaments; total numeric;
begin
 if not exists(select 1 from user_roles where user_id=p_admin and role='admin') then raise exception 'Admins only'; end if;
 select * into p from payouts where id=p_id for update;
 if not found then raise exception 'Payout not found'; end if;
 if p.status='paid' then raise exception 'This prize is already paid'; end if;
 if p.status='sending' and p.provider_ref is not null then
  return jsonb_build_object('action','check','ref',p.provider_ref,'attempt',p.attempts);
 end if;
 select * into t from tournaments where id=p.tournament_id;
 if t.status<>'finished' then raise exception 'The tournament must be finished before paying prizes'; end if;
 if t.currency<>'SLE' then raise exception 'Only SLE prizes can be paid'; end if;
 if not (p.amount>0) then raise exception 'Prize amount must be above zero'; end if;
 if not exists(select 1 from participants where tournament_id=p.tournament_id and user_id=p.user_id and status='registered') then
  raise exception 'The winner is not a registered player'; end if;
 select coalesce(sum(amount),0) into total from payouts where tournament_id=p.tournament_id;
 if total>t.prize_pool then raise exception 'Prizes add up to more than the prize pool (%)',t.prize_pool; end if;
 if p.status='sending' then
  -- earlier attempt with an unknown outcome: retry with the SAME key so Monime cannot pay twice
  if p.provider is distinct from p_provider or p.phone_tail is distinct from p_tail then
   raise exception 'Use the same provider and number as the earlier attempt'; end if;
  return jsonb_build_object('action','send','attempt',p.attempts,'amount',p.amount,'tournament',p.tournament_id,'user',p.user_id);
 end if;
 update payouts set status='sending',attempts=attempts+1,provider=p_provider,phone_tail=p_tail,failure=null,sent_by=p_admin,sent_at=now()
  where id=p_id returning * into p;
 return jsonb_build_object('action','send','attempt',p.attempts,'amount',p.amount,'tournament',p.tournament_id,'user',p.user_id);
end $$;

-- Records the result Monime reported. p_state: 'paid' | 'failed' | 'sending'.
create or replace function finish_payout(p_id uuid,p_state text,p_ref text,p_failure text) returns void language plpgsql security definer set search_path=public as $$
declare p payouts; t tournaments;
begin
 select * into p from payouts where id=p_id for update;
 if not found or p.status='paid' then return; end if;
 select * into t from tournaments where id=p.tournament_id;
 if p_state='paid' then
  update payouts set status='paid',paid_at=now(),provider_ref=coalesce(p_ref,provider_ref),failure=null,note='Sent via Monime' where id=p_id;
  insert into notifications(user_id,body) values(p.user_id,'Your prize of '||p.amount||' '||t.currency||' for '||t.name||' was sent to your '||coalesce(case p.provider when 'm17' then 'Orange Money' when 'm18' then 'Afrimoney' end,'mobile money')||' number ending '||coalesce(p.phone_tail,'***')||'.');
  insert into audit_logs(actor,action,detail) values(p.sent_by,'payout_sent',jsonb_build_object('payout',p_id,'amount',p.amount,'user',p.user_id,'tournament',p.tournament_id,'ref',coalesce(p_ref,p.provider_ref)));
 elsif p_state='failed' then
  update payouts set status='failed',provider_ref=null,failure=left(coalesce(p_failure,'Monime could not send this payout'),200) where id=p_id;
  insert into audit_logs(actor,action,detail) values(p.sent_by,'payout_failed',jsonb_build_object('payout',p_id,'reason',left(p_failure,200)));
 else
  update payouts set provider_ref=coalesce(p_ref,provider_ref) where id=p_id;
 end if;
end $$;

revoke all on function begin_payout(uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function finish_payout(uuid,text,text,text) from public,anon,authenticated;
grant execute on function begin_payout(uuid,uuid,text,text) to service_role;
grant execute on function finish_payout(uuid,text,text,text) to service_role;
