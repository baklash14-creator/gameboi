-- GAME BOI v19: group stage with a live draw, then a knockout.
-- Host flow: registrations close -> choose teams per group + how many go through -> Start live draw
--   -> every team plays the others in its group (3/1/0 points) -> when all group matches are verified, Start knockout.
-- Needs v13 (teams), v14 (bracket_order) and v17 (advance_round). Safe to re-run.

alter table tournaments add column if not exists group_phase text not null default 'none';
alter table tournaments drop constraint if exists tournaments_group_phase_check;
alter table tournaments add constraint tournaments_group_phase_check check(group_phase in('none','groups','knockout'));
alter table tournaments add column if not exists group_size int;
alter table tournaments add column if not exists group_qualify int;
alter table matches add column if not exists grp text;

create table if not exists tournament_groups(
  tournament_id uuid not null references tournaments on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  grp text not null,
  draw_no int not null,
  primary key(tournament_id,user_id),
  unique(tournament_id,draw_no));
alter table tournament_groups enable row level security;
drop policy if exists "groups read" on tournament_groups;
create policy "groups read" on tournament_groups for select using(true);
revoke insert,update,delete on tournament_groups from anon,authenticated;

-- The knockout rounds must wait until the host starts the knockout, so advance_round ignores the group phase.
create or replace function advance_round(p_t uuid) returns text language plpgsql security definer set search_path=public as $$
declare tr tournaments; r int; w uuid[]; n int; i int;
begin
 select * into tr from tournaments where id=p_t for update;
 if not found or tr.format='league' or tr.status<>'live' then return 'skip'; end if;
 if tr.group_phase='groups' then
  if not exists(select 1 from matches where tournament_id=p_t and status<>'verified') then
   insert into notifications(user_id,body) values(tr.host_id,'The group stage of '||tr.name||' is complete. Open the fixtures page and tap Start knockout.');
   return 'groups_done';
  end if;
  return 'skip';
 end if;
 select max(round) into r from matches where tournament_id=p_t;
 if r is null then return 'skip'; end if;
 if exists(select 1 from matches where tournament_id=p_t and round=r and status<>'verified') then return 'waiting'; end if;
 if exists(select 1 from matches where tournament_id=p_t and round=r and p2 is not null and score1=score2) then
  insert into notifications(user_id,body) values(tr.host_id,'A knockout match in '||tr.name||' ended in a draw. Enter a decisive score (for example after penalties) so the next round can start.');
  return 'draw';
 end if;
 select array_agg(case when p2 is null or score1>score2 then p1 else p2 end order by random()) into w from matches where tournament_id=p_t and round=r;
 n := array_length(w,1);
 if n=1 then
  update tournaments set status='finished' where id=p_t;
  perform award_badge(w[1],'champion');
  return 'finished';
 end if;
 for i in 1..n/2 loop insert into matches(tournament_id,round,p1,p2) values(p_t,r+1,w[2*i-1],w[2*i]); end loop;
 if n%2=1 then insert into matches(tournament_id,round,p1,p2,status) values(p_t,r+1,w[n],null,'verified'); end if;
 insert into notifications(user_id,body) values(tr.host_id,'Round '||(r+1)||' of '||tr.name||' was created automatically (players shuffled).');
 return 'next';
end $$;

-- Draws are allowed in leagues and in group matches
create or replace function predict(p_match uuid, p_pick text)
returns void language plpgsql security definer set search_path=public as $$
declare m matches; tr tournaments;
begin
  if auth.uid() is null then raise exception 'Log in first'; end if;
  if p_pick not in('p1','draw','p2') then raise exception 'Choose a winner'; end if;
  select * into m from matches where id=p_match; if not found then raise exception 'Match not found'; end if;
  if m.p1 is null or m.p2 is null then raise exception 'This match has no opponent yet'; end if;
  if auth.uid() in (m.p1,m.p2) then raise exception 'You cannot predict your own match'; end if;
  if m.status<>'scheduled' or m.score1 is not null then raise exception 'Predictions are closed for this match'; end if;
  select * into tr from tournaments where id=m.tournament_id;
  if p_pick='draw' and tr.format<>'league' and m.grp is null then raise exception 'Draws only count in leagues and group matches'; end if;
  insert into predictions(match_id,user_id,pick) values(p_match,auth.uid(),p_pick)
    on conflict(match_id,user_id) do update set pick=excluded.pick, created_at=now();
end $$;

-- The draw. The result is decided here on the server (random, cannot be changed from the browser);
-- the app then reveals it team by team. Redraw is allowed until a first score is entered.
create or replace function draw_groups(p_t uuid, p_size int, p_qualify int, p_pots boolean default true)
returns table(draw_no int, grp text, user_id uuid, username text, team_name text, team_logo text)
language plpgsql security definer set search_path=public as $$
#variable_conflict use_column
declare tr tournaments; n int; g int; minsz int;
begin
  select * into tr from tournaments where id=p_t for update;
  if not found or (tr.host_id<>auth.uid() and not is_admin()) then raise exception 'Not allowed'; end if;
  if tr.format='league' then raise exception 'A league already plays everyone. Use knockout for a group stage.'; end if;
  if tr.group_phase='groups' and tr.status='live'
     and not exists(select 1 from matches where tournament_id=p_t and (status<>'scheduled' or score1 is not null)) then
    delete from matches where tournament_id=p_t;
    delete from tournament_groups where tournament_id=p_t;
    update tournaments set status='open', group_phase='none' where id=p_t;
    tr.status:='open'; tr.group_phase:='none';
  end if;
  if tr.status not in('open','closed') or tr.group_phase<>'none' or exists(select 1 from matches where tournament_id=p_t) then
    raise exception 'Fixtures already generated'; end if;
  select count(*) into n from participants pa where pa.tournament_id=p_t and pa.status='registered';
  if n<4 then raise exception 'You need at least 4 teams for a group stage'; end if;
  if p_size is null or p_size<3 or p_size>16 or p_size>n then raise exception 'Teams per group must be between 3 and %', least(16,n); end if;
  g:=ceil(n::numeric/p_size)::int;
  if g>26 then raise exception 'Too many groups (maximum 26). Use a bigger group size.'; end if;
  minsz:=n/g;
  if p_qualify is null or p_qualify<1 or p_qualify>=minsz then raise exception 'Teams going through per group must be between 1 and %', minsz-1; end if;
  if g*p_qualify<2 then raise exception 'At least 2 teams must go through to the knockout'; end if;

  insert into tournament_groups(tournament_id,user_id,grp,draw_no)
  with ranked as (
    select pa.user_id,
           case when p_pots then (row_number() over (order by pr.elo desc nulls last, random())-1)/g else 0 end as pot
      from participants pa join profiles pr on pr.id=pa.user_id
     where pa.tournament_id=p_t and pa.status='registered'),
  placed as (
    select r.user_id, r.pot,
           (row_number() over (partition by r.pot order by random())-1)::int as k
      from ranked r)
  select p_t, p.user_id,
         chr(65 + case when p_pots then p.k else (row_number() over (order by random())-1)::int % g end),
         row_number() over (order by p.pot, random())::int
    from placed p;

  insert into matches(tournament_id,round,p1,p2,grp)
  select p_t,1,a.user_id,b.user_id,a.grp
    from tournament_groups a join tournament_groups b on b.tournament_id=a.tournament_id and b.grp=a.grp and a.user_id<b.user_id
   where a.tournament_id=p_t;
  update tournaments set status='live', group_phase='groups', group_size=p_size, group_qualify=p_qualify where id=p_t;

  return query
  select tg.draw_no, tg.grp, tg.user_id, pr.username, t.name, t.logo_url
    from tournament_groups tg join profiles pr on pr.id=tg.user_id
    left join teams t on t.tournament_id=tg.tournament_id and t.user_id=tg.user_id
   where tg.tournament_id=p_t order by tg.draw_no;
end $$;

-- Group tables (only verified matches count)
create or replace function group_table(p_t uuid)
returns table(grp text, user_id uuid, username text, team_name text, team_logo text,
  played int, w int, d int, l int, gf int, ga int, gd int, pts int, rk int, qualified boolean)
language sql security definer set search_path=public as $$
  with q as (select coalesce(group_qualify,1) q from tournaments where id=p_t),
  m as (select mm.grp, mm.p1, mm.p2, mm.score1, mm.score2 from matches mm
         where mm.tournament_id=p_t and mm.grp is not null and mm.status='verified' and mm.p2 is not null),
  side as (select m.grp, m.p1 u, m.score1 f, m.score2 a from m union all select m.grp, m.p2, m.score2, m.score1 from m),
  agg as (select s.grp, s.u, count(*)::int played, count(*) filter(where f>a)::int w, count(*) filter(where f=a)::int d,
                 count(*) filter(where f<a)::int l, sum(f)::int gf, sum(a)::int ga from side s group by s.grp, s.u),
  base as (
    select tg.grp, tg.user_id, pr.username, t.name team_name, t.logo_url team_logo,
           coalesce(a.played,0) played, coalesce(a.w,0) w, coalesce(a.d,0) d, coalesce(a.l,0) l,
           coalesce(a.gf,0) gf, coalesce(a.ga,0) ga, coalesce(a.gf,0)-coalesce(a.ga,0) gd, coalesce(a.w,0)*3+coalesce(a.d,0) pts
      from tournament_groups tg join profiles pr on pr.id=tg.user_id
      left join teams t on t.tournament_id=tg.tournament_id and t.user_id=tg.user_id
      left join agg a on a.grp=tg.grp and a.u=tg.user_id
     where tg.tournament_id=p_t),
  ranked as (select b.*, (rank() over (partition by b.grp order by b.pts desc, b.gd desc, b.gf desc, b.username))::int rk from base b)
  select r.grp, r.user_id, r.username, r.team_name, r.team_logo, r.played, r.w, r.d, r.l, r.gf, r.ga, r.gd, r.pts, r.rk, r.rk<=(select q from q)
    from ranked r order by r.grp, r.rk;
$$;

-- Knockout from the group winners/runners-up. Teams from the same group are kept apart in round 1 where possible.
create or replace function start_knockout(p_t uuid) returns void language plpgsql security definer set search_path=public as $$
declare tr tournaments; ids uuid[]; gs text[]; m int; sz int:=1; ord int[]; i int; j int; a int; b int; r0 int;
  pa int[]:='{}'; pb int[]:='{}'; np int;
begin
  select * into tr from tournaments where id=p_t for update;
  if not found or (tr.host_id<>auth.uid() and not is_admin()) then raise exception 'Not allowed'; end if;
  if tr.group_phase<>'groups' or tr.status<>'live' then raise exception 'The group stage is not running'; end if;
  if exists(select 1 from matches where tournament_id=p_t and status<>'verified') then raise exception 'Finish and confirm all group matches first'; end if;
  select array_agg(x.user_id order by x.rk, x.pts desc, x.gd desc, x.gf desc, x.username), array_agg(x.grp order by x.rk, x.pts desc, x.gd desc, x.gf desc, x.username)
    into ids, gs from group_table(p_t) x where x.qualified;
  m:=coalesce(array_length(ids,1),0);
  if m<2 then raise exception 'Not enough qualified teams'; end if;
  while sz<m loop sz:=sz*2; end loop;
  ord:=bracket_order(sz);
  for i in 1..sz/2 loop pa:=pa||ord[2*i-1]; pb:=pb||ord[2*i]; end loop;
  np:=sz/2;
  for i in 1..np loop
    if pb[i]<=m and gs[pa[i]]=gs[pb[i]] then
      for j in 1..np loop
        if j<>i and (pb[j]>m or gs[pa[i]]<>gs[pb[j]]) and gs[pa[j]]<>gs[pb[i]] then
          a:=pb[i]; pb[i]:=pb[j]; pb[j]:=a; exit;
        end if;
      end loop;
    end if;
  end loop;
  select coalesce(max(round),0)+1 into r0 from matches where tournament_id=p_t;
  for i in 1..np loop
    insert into matches(tournament_id,round,p1,p2,status)
    values(p_t,r0,ids[pa[i]],case when pb[i]<=m then ids[pb[i]] end,case when pb[i]<=m then 'scheduled' else 'verified' end);
  end loop;
  update tournaments set group_phase='knockout' where id=p_t;
end $$;

grant execute on function draw_groups(uuid,int,int,boolean), start_knockout(uuid), predict(uuid,text) to authenticated;
grant execute on function group_table(uuid) to anon, authenticated;
