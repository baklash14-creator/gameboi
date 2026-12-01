-- GAME BOI v14: fair knockout brackets for any number of players (16, 17, 19, ...).
-- Players are seeded by rating (best = seed 1; equal ratings are shuffled). The bracket is padded to the next
-- power of two, and the BEST-seeded players get the free passes (byes). Top seeds can only meet late.
-- Run once in Supabase -> SQL Editor. Safe to re-run.
create or replace function bracket_order(sz int) returns int[] language plpgsql immutable as $$
declare o int[] := array[1]; sz2 int := 1; e int; nw int[];
begin
 while sz2 < sz loop
  nw := '{}';
  foreach e in array o loop nw := nw || e || (2*sz2 + 1 - e); end loop;
  o := nw; sz2 := sz2 * 2;
 end loop;
 return o;
end $$;

create or replace function generate_fixtures(p_t uuid) returns void language plpgsql security definer set search_path=public as $$
declare tr tournaments; ids uuid[]; n int; sz int:=1; i int; j int; ord int[]; a int; b int;
begin
 select * into tr from tournaments where id=p_t for update;
 if not found or tr.host_id<>auth.uid() then raise exception 'Not allowed'; end if;
 if tr.status not in('open','closed') or exists(select 1 from matches where tournament_id=p_t) then raise exception 'Fixtures already generated'; end if;
 select array_agg(x.user_id order by x.elo desc nulls last, random()) into ids
  from (select pa.user_id, pr.elo from participants pa join profiles pr on pr.id=pa.user_id
        where pa.tournament_id=p_t and pa.status='registered') x;
 n:=coalesce(array_length(ids,1),0);
 if n<2 then raise exception 'Need at least 2 players'; end if;
 if tr.format='league' then
  for i in 1..n loop for j in i+1..n loop insert into matches(tournament_id,round,p1,p2) values(p_t,1,ids[i],ids[j]); end loop; end loop;
 else
  while sz<n loop sz:=sz*2; end loop;
  ord := bracket_order(sz);
  for i in 1..sz/2 loop
   a := ord[2*i-1]; b := ord[2*i];
   insert into matches(tournament_id,round,p1,p2,status)
    values(p_t,1,ids[a],case when b<=n then ids[b] end,case when b<=n then 'scheduled' else 'verified' end);
  end loop;
 end if;
 update tournaments set status='live' where id=p_t;
end $$;
