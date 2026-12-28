-- List visibility is independent for followers and following. Privacy must also
-- cover legacy clients reading public.follows directly, not only the new UI.
create schema if not exists student_follow_privacy_private;
revoke all on schema student_follow_privacy_private from public,anon;
grant usage on schema student_follow_privacy_private to authenticated;
create table if not exists student_follow_privacy_private.preferences(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 hide_followers boolean not null default false,
 hide_following boolean not null default false,
 updated_at timestamptz not null default now()
);
alter table student_follow_privacy_private.preferences enable row level security;
revoke all on student_follow_privacy_private.preferences from public,anon,authenticated;

-- Security-definer helpers are in a non-exposed schema. All calls validate
-- auth.uid(); no caller may substitute an arbitrary viewer ID.
create or replace function student_follow_privacy_private.edge_visible(p_follower uuid,p_following uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v uuid:=auth.uid();
begin
 if v is null then return false; end if;
 -- A person must be able to manage their own follow relationships.
 if v=p_follower or v=p_following then return true; end if;
 if coalesce(public.student_is_blocked_with(p_follower),true)
 or coalesce(public.student_is_blocked_with(p_following),true)
 or not coalesce(public.student_can_view_owner_content_v27(p_follower),false)
 or not coalesce(public.student_can_view_owner_content_v27(p_following),false)
 or student_education_bots_private.retired(p_follower)
 or student_education_bots_private.retired(p_following) then return false; end if;
 -- An edge is evidence of both lists: do not reveal it via the opposite
 -- endpoint's list if either endpoint hides the corresponding direction.
 return not exists(select 1 from student_follow_privacy_private.preferences p
 where (p.user_id=p_follower and p.hide_following)
 or (p.user_id=p_following and p.hide_followers));
end $$;

-- Restrictive policies are ANDed with every existing permissive SELECT policy.
drop policy if exists student_follow_list_privacy_guard on public.follows;
create policy student_follow_list_privacy_guard on public.follows
as restrictive for select to authenticated
using (student_follow_privacy_private.edge_visible(follower_id,following_id));
-- Guest access should never yield edges even if a future permissive rule exists.
drop policy if exists student_follow_list_guest_guard on public.follows;
create policy student_follow_list_guest_guard on public.follows
as restrictive for select to anon using (false);

create or replace function student_follow_privacy_private.stats(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v uuid:=auth.uid(); own boolean; h1 boolean; h2 boolean;
begin
 if v is null then raise exception 'unauthorized' using errcode='42501'; end if;
 own:=v=p_user;
 if p_user is null or not exists(select 1 from public.profiles p where p.id=p_user)
 or (not own and (student_education_bots_private.retired(p_user) or not public.student_preview_community_visible_v1(p_user))) then
 return jsonb_build_object('visible',false);
 end if;
 select p.hide_followers,p.hide_following into h1,h2 from student_follow_privacy_private.preferences p where p.user_id=p_user;
 return jsonb_build_object('visible',true,'followers',(select count(*) from public.follows f where f.following_id=p_user),
 'following',(select count(*) from public.follows f where f.follower_id=p_user),
 'hide_followers',coalesce(h1,false),'hide_following',coalesce(h2,false));
end $$;

create or replace function student_follow_privacy_private.list_page(p_user uuid,p_kind text,p_offset integer default 0,p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v uuid:=auth.uid(); s jsonb; hidden boolean; page jsonb; page_size integer:=least(50,greatest(1,coalesce(p_limit,30))); start_at integer:=greatest(0,coalesce(p_offset,0)); total integer;
begin
 if v is null then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_kind is null or p_kind not in ('followers','following') then raise exception 'invalid list kind' using errcode='22023'; end if;
 s:=student_follow_privacy_private.stats(p_user);
 if not coalesce((s->>'visible')::boolean,false) then return jsonb_build_object('visible',false,'hidden',false,'items','[]'::jsonb,'next_offset',null); end if;
 hidden:=coalesce((s->>('hide_'||p_kind))::boolean,false);
 if hidden and v<>p_user then return jsonb_build_object('visible',false,'hidden',true,'items','[]'::jsonb,'next_offset',null); end if;
 -- Owner can always read their list, and other viewers only see permitted edges.
 -- Fetch at most page_size+1, deterministic order, never private contact fields.
 with edges as (
 select f.follower_id other_id,f.created_at from public.follows f where p_kind='followers' and f.following_id=p_user
 union all
 select f.following_id other_id,f.created_at from public.follows f where p_kind='following' and f.follower_id=p_user
 ), rows as (
 select p.id,p.full_name,p.username,p.avatar_url,p.is_verified,p.verification_color,p.role,e.created_at
 from edges e join public.profiles p on p.id=e.other_id
 where not student_education_bots_private.retired(p.id)
 and (p.id=v or not coalesce(public.student_is_blocked_with(p.id),true))
 and (v=p_user or student_follow_privacy_private.edge_visible(
 case when p_kind='followers' then e.other_id else p_user end,
 case when p_kind='followers' then p_user else e.other_id end))
 order by e.created_at desc nulls last,p.id offset start_at limit page_size+1
 ), numbered as (
 select r.*,row_number() over(order by r.created_at desc nulls last,r.id) rn from rows r
 )
 select coalesce(jsonb_agg(to_jsonb(n)-'created_at'-'rn' order by n.rn) filter(where n.rn<=page_size),'[]'::jsonb),count(*) into page,total from numbered n;
 return jsonb_build_object('visible',true,'hidden',hidden,'items',page,'next_offset',case when total>page_size then start_at+page_size else null end);
end $$;

create or replace function student_follow_privacy_private.set_visibility(p_kind text,p_hidden boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v uuid:=auth.uid();
begin
 if v is null or not public.student_beta_chat_account_allowed() then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_kind is null or p_kind not in ('followers','following') or p_hidden is null then raise exception 'invalid privacy setting' using errcode='22023'; end if;
 insert into student_follow_privacy_private.preferences(user_id,hide_followers,hide_following)
 values(v,p_kind='followers' and p_hidden,p_kind='following' and p_hidden)
 on conflict(user_id) do update set hide_followers=case when p_kind='followers' then p_hidden else student_follow_privacy_private.preferences.hide_followers end,
 hide_following=case when p_kind='following' then p_hidden else student_follow_privacy_private.preferences.hide_following end,updated_at=now();
 return student_follow_privacy_private.stats(v);
end $$;

revoke all on all functions in schema student_follow_privacy_private from public,anon;
grant execute on function student_follow_privacy_private.edge_visible(uuid,uuid),student_follow_privacy_private.stats(uuid),
student_follow_privacy_private.list_page(uuid,text,integer,integer),student_follow_privacy_private.set_visibility(text,boolean) to authenticated;

-- PostgREST endpoints are invokers; authenticated access only.
create or replace function public.student_follow_list_stats_v1(p_user uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select student_follow_privacy_private.stats(p_user)
$$;
create or replace function public.student_follow_list_page_v1(p_user uuid,p_kind text,p_offset integer default 0,p_limit integer default 30)
returns jsonb language sql stable security invoker set search_path='' as $$
 select student_follow_privacy_private.list_page(p_user,p_kind,p_offset,p_limit)
$$;
create or replace function public.student_follow_list_privacy_v1(p_kind text,p_hidden boolean)
returns jsonb language sql security invoker set search_path='' as $$
 select student_follow_privacy_private.set_visibility(p_kind,p_hidden)
$$;
revoke all on function public.student_follow_list_stats_v1(uuid),public.student_follow_list_page_v1(uuid,text,integer,integer),public.student_follow_list_privacy_v1(text,boolean) from public,anon;
grant execute on function public.student_follow_list_stats_v1(uuid),public.student_follow_list_page_v1(uuid,text,integer,integer),public.student_follow_list_privacy_v1(text,boolean) to authenticated;
