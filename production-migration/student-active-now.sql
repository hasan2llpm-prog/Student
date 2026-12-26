insert into public.student_preview_flags_v1(feature_key,name,description,state) values
 ('active_now_messages','نشط الآن في الرسائل','عرض الحسابات المتصلة فعلياً بالتطبيق لبدء محادثة.','active'),
 ('active_now_games','نشط الآن في الألعاب','عرض الحسابات المتصلة فعلياً لاختيار تحدٍّ مباشر.','active')
on conflict(feature_key) do nothing;

-- Read the protected app-wide leases, never a public profile timestamp.
-- The returned projection contains only public profile labels and a true
-- online status, not timestamps, sessions, or private account details.
create index if not exists student_preview_presence_live_idx
 on student_preview_games_private.presence(expires_at,user_id);
create or replace function public.student_preview_active_users_v1(p_section text,p_limit integer default 16)
returns table(id uuid,username text,full_name text,avatar_url text,is_verified boolean,verification_color text,role text,online boolean)
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid:=auth.uid(); flag_key text; priority boolean;
begin
 if viewer is null or not coalesce(public.student_beta_chat_account_allowed(),false) or not student_preview_chat_private.active(viewer) then
  raise exception 'active_users_auth_required' using errcode='42501';
 end if;
 flag_key:=case p_section when 'messages' then 'active_now_messages' when 'games' then 'active_now_games' end;
 if flag_key is null then raise exception 'active_users_invalid_section';end if;
 if not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key=flag_key
       and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp()))) then return;end if;
 if p_section='games' and not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='game_friend_invites'
       and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp()))) then return;end if;
 priority:=exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='verified_priority'
       and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp())));
 return query
 with live as (
  select distinct s.user_id from student_preview_games_private.presence s
  where s.expires_at>statement_timestamp() and s.user_id<>viewer
 )
 select p.id,p.username,p.full_name,p.avatar_url,coalesce(p.is_verified,false),p.verification_color,p.role,true
 from live l
 join public.profiles p on p.id=l.user_id
 join auth.users u on u.id=l.user_id
 where nullif(btrim(p.username),'') is not null and (u.banned_until is null or u.banned_until<=statement_timestamp())
 and not coalesce(public.student_is_blocked_with(p.id),true)
 -- A private account's presence is visible only to accepted followers.
 and (p.account_status='public' or (p.account_status='private' and exists(
       select 1 from public.follows f where f.follower_id=viewer and f.following_id=p.id)))
 order by (priority and coalesce(p.is_verified,false)) desc,lower(p.username),p.id
 limit greatest(1,least(coalesce(p_limit,16),24));
end $$;
revoke all on function public.student_preview_active_users_v1(text,integer) from public,anon,authenticated;
grant execute on function public.student_preview_active_users_v1(text,integer) to authenticated;
