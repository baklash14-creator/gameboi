-- GAME BOI v13: every player registers ONE team (name + logo) per tournament, and a proper league table.
-- Run once in Supabase > SQL Editor, after v12 (safe to re-run).
-- Rules: one team per player per tournament; team names are unique in a tournament (ignoring capitals and extra spaces);
-- a logo picture can only be used by one player in a tournament. Logos are uploaded to the public bucket "team-logos".

create table if not exists teams(
  tournament_id uuid not null references tournaments on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  name text not null check(char_length(name) between 2 and 30),
  logo_url text, logo_hash text check(logo_hash is null or logo_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key(tournament_id,user_id));
create unique index if not exists teams_name_once on teams(tournament_id,lower(btrim(name)));
create unique index if not exists teams_logo_once on teams(tournament_id,logo_hash) where logo_hash is not null;
alter table teams enable row level security;
drop policy if exists "teams are public" on teams;
create policy "teams are public" on teams for select using(true); -- all changes go through the functions below

-- the logo bucket (skipped when the storage schema does not exist, e.g. in a plain test database)
do $$ begin
 if to_regclass('storage.buckets') is not null then
  insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
   values('team-logos','team-logos',true,1048576,array['image/jpeg','image/png','image/webp'])
   on conflict(id) do update set public=true,file_size_limit=1048576,allowed_mime_types=excluded.allowed_mime_types;
  drop policy if exists "team logos read" on storage.objects;
  create policy "team logos read" on storage.objects for select using(bucket_id='team-logos');
  drop policy if exists "team logos upload own folder" on storage.objects;
  create policy "team logos upload own folder" on storage.objects for insert to authenticated
   with check(bucket_id='team-logos' and (storage.foldername(name))[1]=auth.uid()::text);
  drop policy if exists "team logos delete own" on storage.objects;
  create policy "team logos delete own" on storage.objects for delete to authenticated
   using(bucket_id='team-logos' and (storage.foldername(name))[1]=auth.uid()::text);
 end if;
end $$;

-- Save (or change) my team for a tournament. Needed before registering. Works while the tournament is open.
create or replace function save_team(t uuid,p_name text,p_logo text,p_hash text) returns void
language plpgsql security definer set search_path=public as $$
declare tr tournaments; susp boolean; cname text;
 nm text:=left(regexp_replace(btrim(coalesce(p_name,'')),'\s+',' ','g'),30);
begin
 if auth.uid() is null then raise exception 'Login required'; end if;
 select suspended into susp from profiles where id=auth.uid();
 if susp is null or susp then raise exception 'Your account cannot join tournaments right now.'; end if;
 select * into tr from tournaments where id=t;
 if not found or tr.status<>'open' then raise exception 'This tournament is not open for teams'; end if;
 if char_length(nm)<2 then raise exception 'Team name must be at least 2 characters'; end if;
 if nm ~ '[<>"`[:cntrl:]]' then raise exception 'Team name cannot use < > " or special control characters'; end if;
 if p_logo is null or p_logo !~ '^https://' or position('/team-logos/'||auth.uid()::text||'/' in p_logo)=0 then raise exception 'Please add your team logo'; end if;
 if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'Please add your team logo'; end if;
 -- names and logos held by people who never finished joining are released after 45 minutes
 delete from teams x where x.tournament_id=t and x.user_id<>auth.uid() and x.created_at<now()-interval '45 minutes'
  and not exists(select 1 from participants p where p.tournament_id=t and p.user_id=x.user_id and p.status='registered');
 begin
  insert into teams(tournament_id,user_id,name,logo_url,logo_hash) values(t,auth.uid(),nm,p_logo,p_hash)
   on conflict(tournament_id,user_id) do update set name=excluded.name,logo_url=excluded.logo_url,logo_hash=excluded.logo_hash,updated_at=now();
 exception when unique_violation then
  get stacked diagnostics cname=constraint_name;
  if cname='teams_logo_once' then raise exception 'Another team already uses this logo. Every player needs their own logo.'; end if;
  raise exception 'The team name "%" is already taken in this tournament. Choose another name.',nm;
 end;
end $$;
revoke all on function save_team(uuid,text,text,text) from public,anon; grant execute on function save_team(uuid,text,text,text) to authenticated;

-- Registering now needs a saved team
create or replace function register_for_tournament(t uuid, code text default null) returns text language plpgsql security definer set search_path=public as $$
declare tr tournaments; n int;
begin
 if auth.uid() is null then raise exception 'Login required'; end if;
 select * into tr from tournaments where id=t for update;
 if not found or tr.status<>'open' or now()>tr.register_by then raise exception 'Registration closed'; end if;
 if tr.entry_fee>0 then raise exception 'This tournament requires payment'; end if;
 if tr.is_private and coalesce(tr.invite_code,'')<>coalesce(code,'') then raise exception 'Invalid invite code'; end if;
 if not exists(select 1 from teams where tournament_id=t and user_id=auth.uid() and logo_url is not null) then raise exception 'Add your team name and logo first'; end if;
 select count(*) into n from participants where tournament_id=t and status='registered';
 if n>=tr.max_participants then raise exception 'Tournament is full'; end if;
 insert into participants(tournament_id,user_id) values(t,auth.uid())
  on conflict(tournament_id,user_id) do update set status='registered' where participants.status='cancelled';
 insert into notifications(user_id,body) values(auth.uid(),'Registered for '||tr.name);
 return 'ok';
end $$;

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
 if not exists(select 1 from teams where tournament_id=t and user_id=uid and logo_url is not null) then raise exception 'Add your team name and logo first'; end if;
 select count(*) into n from participants where tournament_id=t and status='registered';
 if n>=tr.max_participants then raise exception 'Tournament is full'; end if;
 insert into payments(user_id,tournament_id,purpose,amount,currency,provider,status,paid_at,note)
  values(uid,t,'tournament_entry',tr.entry_fee,'SLE','wallet','successful',now(),'Paid from wallet') returning id into pid;
 perform _wallet_add(uid,-tr.entry_fee,'entry_fee',pid,'Entry: '||tr.name);
 insert into participants(tournament_id,user_id) values(t,uid) on conflict(tournament_id,user_id) do update set status='registered';
 insert into notifications(user_id,body) values(uid,'Paid '||tr.entry_fee||' SLE from your wallet. You are registered for '||tr.name);
 return 'ok';
end $$;
revoke all on function register_for_tournament(uuid,text) from public,anon; grant execute on function register_for_tournament(uuid,text) to authenticated;
revoke all on function join_with_wallet(uuid,text) from public,anon; grant execute on function join_with_wallet(uuid,text) to authenticated;

-- Safety net: a payment that arrives through mobile money (confirmed by the payment webhook) must never lose a player's place.
-- If such a player has no team yet, they get a plain one named after their username (they can change it afterwards).
create or replace function _team_fallback() returns trigger language plpgsql security definer set search_path=public as $$
declare uname text; nm text;
begin
 if new.status='registered' and not exists(select 1 from teams where tournament_id=new.tournament_id and user_id=new.user_id) then
  select username into uname from profiles where id=new.user_id;
  nm:=left(coalesce(nullif(uname,''),'Team'),30);
  begin insert into teams(tournament_id,user_id,name) values(new.tournament_id,new.user_id,nm);
  exception when unique_violation then
   begin insert into teams(tournament_id,user_id,name) values(new.tournament_id,new.user_id,left(nm,25)||' '||substr(new.user_id::text,1,4));
   exception when unique_violation then null; end;
  end;
 end if;
 return new;
end $$;
drop trigger if exists participants_team on participants;
create trigger participants_team after insert or update of status on participants for each row execute function _team_fallback();

-- League table with team names, logos, goals and recent form. Everyone registered is listed, even before the first match.
create or replace function tournament_table(p_t uuid) returns table(
  user_id uuid, username text, team_name text, team_logo text,
  played int, w int, d int, l int, gf int, ga int, gd int, pts int, form text)
language sql stable security definer set search_path=public as $$
 with r as(
  select p1 u,score1 f,score2 a,seq from matches where tournament_id=p_t and status='verified' and p2 is not null
  union all
  select p2,score2,score1,seq from matches where tournament_id=p_t and status='verified' and p2 is not null),
 agg as(
  select u,count(*)::int pl,sum((f>a)::int)::int w,sum((f=a)::int)::int d,sum((f<a)::int)::int l,
   sum(f)::int gf,sum(a)::int ga,
   array_to_string((array_agg(case when f>a then 'W' when f=a then 'D' else 'L' end order by seq desc))[1:5],'') fm
  from r group by u)
 select pa.user_id,p.username,coalesce(t.name,p.username),t.logo_url,
  coalesce(a.pl,0),coalesce(a.w,0),coalesce(a.d,0),coalesce(a.l,0),coalesce(a.gf,0),coalesce(a.ga,0),
  coalesce(a.gf,0)-coalesce(a.ga,0),coalesce(a.w,0)*3+coalesce(a.d,0),coalesce(a.fm,'')
 from participants pa
 join profiles p on p.id=pa.user_id
 left join teams t on t.tournament_id=pa.tournament_id and t.user_id=pa.user_id
 left join agg a on a.u=pa.user_id
 where pa.tournament_id=p_t and pa.status='registered'
 order by 12 desc,11 desc,9 desc,3 asc $$;
grant execute on function tournament_table(uuid) to anon,authenticated;
