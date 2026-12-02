-- GAME BOI v18: match predictions + hosts can upload a tournament poster.

/* ---------- tournament poster ---------- */
alter table tournaments add column if not exists poster_url text;

-- Only the host (or an admin) can set it, and only to a picture in our own image bucket.
create or replace function set_tournament_poster(p_t uuid, p_url text)
returns void language plpgsql security definer set search_path=public as $$
declare tr tournaments; u text:=nullif(btrim(coalesce(p_url,'')),'');
begin
  if auth.uid() is null then raise exception 'Log in first'; end if;
  select * into tr from tournaments where id=p_t; if not found then raise exception 'Tournament not found'; end if;
  if tr.host_id<>auth.uid() and not is_admin() then raise exception 'Only the host can change the poster'; end if;
  if u is not null and u !~ '^https://[^/]+/storage/v1/object/public/listing-images/[0-9a-f-]{36}/[^/]+$' then
    raise exception 'Please upload the poster picture again'; end if;
  update tournaments set poster_url=u where id=p_t;
end $$;

/* ---------- predictions ---------- */
create table if not exists predictions(
  match_id uuid not null references matches on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  pick text not null check(pick in('p1','draw','p2')),
  points int,                              -- null until the match is verified
  created_at timestamptz not null default now(),
  primary key(match_id,user_id));
create index if not exists predictions_user on predictions(user_id);
alter table predictions enable row level security;
drop policy if exists "predictions own read" on predictions;
create policy "predictions own read" on predictions for select using(user_id=auth.uid());
revoke insert,update,delete on predictions from anon,authenticated;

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
  if p_pick='draw' and tr.format<>'league' then raise exception 'Draws only count in leagues'; end if;
  insert into predictions(match_id,user_id,pick) values(p_match,auth.uid(),p_pick)
    on conflict(match_id,user_id) do update set pick=excluded.pick, created_at=now();
end $$;

-- 3 points for a correct pick, 0 for a wrong one, given when the match is verified
create or replace function _score_predictions() returns trigger language plpgsql security definer set search_path=public as $$
declare res text;
begin
  if new.status='verified' and old.status is distinct from 'verified' and new.score1 is not null and new.score2 is not null then
    res:=case when new.score1>new.score2 then 'p1' when new.score1<new.score2 then 'p2' else 'draw' end;
    update predictions set points=case when pick=res then 3 else 0 end where match_id=new.id and points is null;
  end if;
  return new;
end $$;
drop trigger if exists trg_score_predictions on matches;
create trigger trg_score_predictions after update of status on matches for each row execute function _score_predictions();

-- my picks and the crowd for the matches of one tournament
create or replace function my_predictions(p_t uuid)
returns table(match_id uuid, pick text, points int) language sql security definer set search_path=public as $$
  select p.match_id,p.pick,p.points from predictions p join matches m on m.id=p.match_id
   where m.tournament_id=p_t and p.user_id=auth.uid();
$$;
create or replace function match_crowd(p_t uuid)
returns table(match_id uuid, p1 bigint, draw bigint, p2 bigint) language sql security definer set search_path=public as $$
  select p.match_id,count(*) filter(where pick='p1'),count(*) filter(where pick='draw'),count(*) filter(where pick='p2')
    from predictions p join matches m on m.id=p.match_id where m.tournament_id=p_t group by p.match_id;
$$;

-- leaderboard: all-time, or for one tournament
create or replace function prediction_board(p_t uuid default null)
returns table(user_id uuid, username text, points bigint, correct bigint, total bigint)
language sql security definer set search_path=public as $$
  select p.user_id, pr.username, coalesce(sum(p.points),0)::bigint, count(*) filter(where p.points=3), count(*) filter(where p.points is not null)
    from predictions p join profiles pr on pr.id=p.user_id join matches m on m.id=p.match_id
   where p.points is not null and (p_t is null or m.tournament_id=p_t)
   group by p.user_id, pr.username
   order by 3 desc, 4 desc, pr.username limit 50;
$$;

grant execute on function set_tournament_poster(uuid,text), predict(uuid,text), my_predictions(uuid) to authenticated;
grant execute on function match_crowd(uuid), prediction_board(uuid) to anon, authenticated;
