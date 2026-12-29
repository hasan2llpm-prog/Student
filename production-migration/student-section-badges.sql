begin;
insert into public.student_preview_flags_v1(feature_key,name,state,description,message)
values ('section_new_badges','عداد الجديد على الأقسام','active','عدادات حقيقية للمحتوى الجديد والرسائل غير المقروءة على أيقونات التطبيق','')
on conflict(feature_key) do nothing;

create schema if not exists student_section_badge_private;
revoke all on schema student_section_badge_private from public,anon,authenticated;
grant usage on schema student_section_badge_private to authenticated;
create table if not exists student_section_badge_private.visits(
 user_id uuid not null references public.profiles(id) on delete cascade,
 section text not null check(section in ('reels','community','rooms','game_hub','vocabulary','store','support','profile','admin')),
 seen_at timestamptz not null,
 primary key(user_id,section)
);
alter table student_section_badge_private.visits enable row level security;
revoke all on student_section_badge_private.visits from public,anon,authenticated;
-- Only this caller-scoped helper touches private watermark and reel tables.
-- No caller-supplied identity, timestamps, or underlying media/profile details.
create or replace function student_section_badge_private.active_flag(p_key text)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.student_preview_flags_v1
 where feature_key=p_key and (state='active' or (state='scheduled' and launch_at<=now())))
$$;
create or replace function student_section_badge_private.content_state(p_open text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); baseline timestamptz; cut timestamptz:=statement_timestamp(); cursors jsonb:='{}'::jsonb; n int:=0;
begin
 if u is null or not student_reels_v2_private.eligible(u) or not student_section_badge_private.active_flag('section_new_badges') then return null;end if;
 select greatest(coalesce(created_at,cut),cut-interval '7 days') into baseline from auth.users where id=u;
 if baseline is null then return null;end if;
 if p_open=any(array['reels','community','rooms','game_hub','vocabulary','store','support','profile','admin'])
 and (p_open<>'admin' or (public.student_preview_admin_access_v1()->>'role') is not null)
 and (case p_open when 'reels' then student_reels_v2_private.enabled()
 else not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key=p_open and f.state<>'active' and not(f.state='scheduled' and f.launch_at<=now())) end) then
 insert into student_section_badge_private.visits(user_id,section,seen_at) values(u,p_open,cut)
 on conflict(user_id,section) do update set seen_at=greatest(student_section_badge_private.visits.seen_at,excluded.seen_at);
 end if;
 select coalesce(jsonb_object_agg(section,seen_at),'{}'::jsonb) into cursors from student_section_badge_private.visits where user_id=u;
 if student_reels_v2_private.enabled() then
 select count(*)::int into n from (
 select 1 from student_reels_v2_private.reels r
 where r.state='ready' and not r.review_pending and r.user_id<>u
 and coalesce(r.published_at,r.created_at)>coalesce((cursors->>'reels')::timestamptz,baseline)
 and student_reels_v2_private.visible(u,r.user_id)
 and not exists(select 1 from student_reels_v2_private.views v where v.user_id=u and v.reel_id=r.id)
 limit 100) q;
 end if;
 return jsonb_build_object('baseline',baseline,'cursors',cursors,'new_reels',n);
end $$;
revoke all on function student_section_badge_private.active_flag(text),student_section_badge_private.content_state(text) from public,anon,authenticated;
grant execute on function student_section_badge_private.active_flag(text),student_section_badge_private.content_state(text) to authenticated;

create or replace function public.student_section_badges_v1(p_open text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare state jsonb; baseline timestamptz; cursors jsonb; result jsonb:='{}'::jsonb; n int;
begin
 if auth.uid() is null or not student_section_badge_private.active_flag('section_new_badges') then return result;end if;
 state:=student_section_badge_private.content_state(p_open);
 if state is null then return result;end if;
 baseline:=(state->>'baseline')::timestamptz;cursors:=state->'cursors';
 result:=jsonb_build_object('reels',coalesce((state->>'new_reels')::int,0));
 -- Use the existing authorized chat-list unread counts, not notification counts.
 if student_section_badge_private.active_flag('messages') then
 select least(100,coalesce(sum(unread_count),0))::int into n from public.student_preview_chat_threads();
 result:=result||jsonb_build_object('messages',n);
 end if;
 -- Community keeps its existing RLS and the exact feed's visibility predicate.
 if public.student_preview_community_available_v1() then
 select count(*)::int into n from (
 select 1 from public.posts p where p.deleted_at is null and p.moderation_status='approved'
 and p.user_id<>auth.uid() and p.created_at>coalesce((cursors->>'community')::timestamptz,baseline)
 and public.student_preview_community_visible_v1(p.user_id) limit 100) q;
 result:=result||jsonb_build_object('community',n);
 end if;
 -- Count existing, recipient-scoped unread events (never emit notifications).
 -- Opening a section records only its badge watermark, not notification read state.
 with categorized as (
 select e.event_id,e.created_at,
 case when e.kind='room_invite' then 'rooms'
 when e.kind='game_invite' then 'game_hub'
 when (e.kind='request_review_needed' or (e.kind like 'admin_%' and e.kind<>'admin_broadcast')) and (public.student_preview_admin_access_v1()->>'role') is not null then 'admin'
 when e.kind='request_review_result' then case e.link when 'profile' then 'profile' when 'store' then 'store' when 'suggestions' then 'support' end
 when e.kind in ('daily_vocab','daily_vocabulary','vocabulary_daily','daily_review') then 'vocabulary'
 when e.target_type='profile' or e.kind in ('follow','follow_request','friend_request') then 'profile'
 when e.target_type in ('wallet','store') then 'store'
 else null end as section
 from public.student_smart_notification_events_beta() e where not e.is_read
 ), counts as (
 select section,least(100,count(*))::int as amount from categorized
 where section is not null and created_at>coalesce((cursors->>section)::timestamptz,'epoch')
 and not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key=section and f.state<>'active' and not(f.state='scheduled' and f.launch_at<=now()))
 group by section
 )
 select result||coalesce(jsonb_object_agg(section,amount),'{}'::jsonb) into result from counts;
 return result;
end $$;
revoke all on function public.student_section_badges_v1(text) from public,anon,authenticated;
grant execute on function public.student_section_badges_v1(text) to authenticated;
commit;
