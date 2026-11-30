-- GAME BOI v12: suspension reasons + time-limited bans + appeals, and tournament reminders.
-- Run once in Supabase > SQL Editor, after v11. Safe to re-run.
-- Bans keep their details in user_bans (players cannot edit it). Only admins suspend or restore.

create table if not exists user_bans(
  user_id uuid primary key references profiles on delete cascade,
  reason text not null, until timestamptz, by uuid, created_at timestamptz not null default now());
alter table user_bans enable row level security;
drop policy if exists "bans own or admin" on user_bans;
create policy "bans own or admin" on user_bans for select using(user_id=auth.uid() or is_admin());

create table if not exists appeals(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles on delete cascade,
  message text not null check(char_length(message) between 5 and 500),
  status text not null default 'open' check(status in('open','restored','kept')),
  note text, decided_by uuid, decided_at timestamptz, created_at timestamptz not null default now());
create unique index if not exists appeals_one_open on appeals(user_id) where status='open';
alter table appeals enable row level security;
drop policy if exists "appeals own or admin" on appeals;
create policy "appeals own or admin" on appeals for select using(user_id=auth.uid() or is_admin());

create table if not exists reminder_log(
  tournament_id uuid not null references tournaments on delete cascade,
  kind text not null check(kind in('day','hour')), sent_at timestamptz not null default now(),
  primary key(tournament_id,kind));
alter table reminder_log enable row level security; -- no policies: only the functions below touch it

-- Suspend (with a reason and an optional length in days) or restore. Admins only, never on another admin.
create or replace function admin_set_suspension(p_user uuid,p_on boolean,p_reason text default null,p_days int default null) returns void
language plpgsql security definer set search_path=public as $$
declare why text:=left(btrim(coalesce(p_reason,'')),200); u timestamptz;
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 if p_user=auth.uid() then raise exception 'You cannot change your own account'; end if;
 if not exists(select 1 from profiles where id=p_user) then raise exception 'User not found'; end if;
 if exists(select 1 from user_roles where user_id=p_user and role='admin') then raise exception 'Admins cannot be suspended'; end if;
 if p_on then
  if char_length(why)<3 then raise exception 'Write the reason. The player will see it.'; end if;
  if p_days is not null and (p_days<1 or p_days>365) then raise exception 'Choose 1 to 365 days, or leave it permanent'; end if;
  u:=case when p_days is null then null else now()+make_interval(days=>p_days) end;
  update profiles set suspended=true where id=p_user;
  insert into user_bans(user_id,reason,until,by) values(p_user,why,u,auth.uid())
   on conflict(user_id) do update set reason=excluded.reason,until=excluded.until,by=excluded.by,created_at=now();
  insert into notifications(user_id,body) values(p_user,'Your account was suspended. Reason: '||why||case when u is null then '' else '. It ends on '||to_char(u,'DD Mon YYYY HH24:MI')||' UTC' end||'. Open My account to appeal.');
 else
  update profiles set suspended=false where id=p_user;
  delete from user_bans where user_id=p_user;
  update appeals set status='restored',decided_by=auth.uid(),decided_at=now() where user_id=p_user and status='open';
  insert into notifications(user_id,body) values(p_user,'Your account was restored. Welcome back.');
 end if;
 insert into audit_logs(actor,action,detail) values(auth.uid(),'suspend',jsonb_build_object('user',p_user,'suspended',p_on,'reason',why,'days',p_days));
end $$;
revoke all on function admin_set_suspension(uuid,boolean,text,int) from public,anon; grant execute on function admin_set_suspension(uuid,boolean,text,int) to authenticated;

-- A suspended player sends one appeal at a time
create or replace function submit_appeal(p_message text) returns void
language plpgsql security definer set search_path=public as $$
declare m text:=left(btrim(coalesce(p_message,'')),500); uname text;
begin
 if auth.uid() is null then raise exception 'Login required'; end if;
 if not exists(select 1 from profiles where id=auth.uid() and suspended) then raise exception 'Your account is not suspended'; end if;
 if char_length(m)<5 then raise exception 'Please explain in a few words'; end if;
 if exists(select 1 from appeals where user_id=auth.uid() and status='open') then raise exception 'You already sent an appeal. Please wait for an answer.'; end if;
 insert into appeals(user_id,message) values(auth.uid(),m);
 select username into uname from profiles where id=auth.uid();
 insert into notifications(user_id,body) select user_id,'New appeal from '||coalesce(uname,'a player')||'.' from user_roles where role='admin';
end $$;
revoke all on function submit_appeal(text) from public,anon; grant execute on function submit_appeal(text) to authenticated;

create or replace function admin_decide_appeal(p_id uuid,p_restore boolean,p_note text default null) returns void
language plpgsql security definer set search_path=public as $$
declare a appeals; n text:=nullif(left(btrim(coalesce(p_note,'')),300),'');
begin
 if not is_admin() then raise exception 'Admins only'; end if;
 select * into a from appeals where id=p_id for update;
 if not found or a.status<>'open' then raise exception 'This appeal was already handled'; end if;
 if p_restore then
  update profiles set suspended=false where id=a.user_id;
  delete from user_bans where user_id=a.user_id;
  update appeals set status='restored',note=n,decided_by=auth.uid(),decided_at=now() where id=p_id;
  insert into notifications(user_id,body) values(a.user_id,'Your appeal was accepted and your account is restored.'||coalesce(' Note: '||n,''));
 else
  if n is null or char_length(n)<3 then raise exception 'Tell the player why the suspension stays'; end if;
  update appeals set status='kept',note=n,decided_by=auth.uid(),decided_at=now() where id=p_id;
  insert into notifications(user_id,body) values(a.user_id,'Your appeal was reviewed and the suspension stays. Reason: '||n);
 end if;
 insert into audit_logs(actor,action,detail) values(auth.uid(),'decide_appeal',jsonb_build_object('appeal',p_id,'user',a.user_id,'restore',p_restore));
end $$;
revoke all on function admin_decide_appeal(uuid,boolean,text) from public,anon; grant execute on function admin_decide_appeal(uuid,boolean,text) to authenticated;

-- Ends finished bans and sends tournament reminders (1 day and 1 hour before the start). Safe to run as often as you like:
-- every reminder is logged once per tournament. The app calls it when people open it; you can also run it on a schedule:
--   select cron.schedule('gb-housekeeping','*/10 * * * *','select run_housekeeping()');   (Supabase pg_cron)
create or replace function run_housekeeping() returns jsonb
language plpgsql security definer set search_path=public as $$
declare b record; t record; ended int:=0; day_n int:=0; hour_n int:=0; got int;
begin
 for b in select user_id from user_bans where until is not null and until<=now() for update skip locked loop
  update profiles set suspended=false where id=b.user_id;
  delete from user_bans where user_id=b.user_id;
  update appeals set status='restored',decided_at=now(),note='Suspension ended' where user_id=b.user_id and status='open';
  insert into notifications(user_id,body) values(b.user_id,'Your suspension has ended. Welcome back.');
  ended:=ended+1;
 end loop;
 for t in select id,name,start_at from tournaments where status in('open','closed') and start_at>now() and start_at<=now()+interval '24 hours' loop
  if t.start_at<=now()+interval '1 hour' then
   insert into reminder_log(tournament_id,kind) values(t.id,'hour') on conflict do nothing;
   get diagnostics got=row_count;
   if got=1 then
    insert into notifications(user_id,body) select user_id,t.name||' starts in less than an hour. Get ready!' from participants where tournament_id=t.id and status='registered';
    hour_n:=hour_n+1;
   end if;
   insert into reminder_log(tournament_id,kind) values(t.id,'day') on conflict do nothing; -- no day reminder after the hour one
  else
   insert into reminder_log(tournament_id,kind) values(t.id,'day') on conflict do nothing;
   get diagnostics got=row_count;
   if got=1 then
    insert into notifications(user_id,body) select user_id,t.name||' starts tomorrow at '||to_char(t.start_at,'HH24:MI')||' UTC.' from participants where tournament_id=t.id and status='registered';
    day_n:=day_n+1;
   end if;
  end if;
 end loop;
 return jsonb_build_object('bans_ended',ended,'day_reminders',day_n,'hour_reminders',hour_n);
end $$;
revoke all on function run_housekeeping() from public,anon; grant execute on function run_housekeeping() to authenticated;
