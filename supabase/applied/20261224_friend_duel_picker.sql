-- Read-only eligible-friend picker, exact same mutual follow/block/ban rule as invite.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create or replace function public.student_duel_friends_beta_v1(p_limit integer default 50)
returns jsonb language sql stable security definer set search_path=pg_catalog as $duel_friends$
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'username',p.username,'full_name',coalesce(p.full_name,p.username,'')) order by lower(p.username),p.id),'[]'::jsonb)
 from (
  select q.id,q.username,q.full_name
  from public.follows f join public.profiles q on q.id=f.following_id
  where auth.uid() is not null and f.follower_id=auth.uid()
    and student_duel_private.feature_enabled()
    and lower(q.username) ~ '^[a-z0-9_]{3,30}$'
    and (select count(*) from public.profiles x where lower(x.username)=lower(q.username))=1
    and student_duel_private.pair_allowed(auth.uid(),q.id)
  order by lower(q.username),q.id limit greatest(1,least(coalesce(p_limit,50),50))
 ) p
$duel_friends$;
revoke all on function public.student_duel_friends_beta_v1(integer) from public,anon;
grant execute on function public.student_duel_friends_beta_v1(integer) to authenticated;
commit;
