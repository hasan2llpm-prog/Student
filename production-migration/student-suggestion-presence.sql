-- Run after student-verified-discovery and student-global-chat-last-seen.
-- Return only a current, privacy-authorized expiry lease. Never disclose the
-- actual app last-seen date, raw sessions, or offline activity in discovery.
create or replace function public.student_preview_follow_suggestions_v1(p_limit integer default 12)
returns jsonb language sql stable security definer set search_path='' as $$
 with settings as (
   select exists(select 1 from public.student_preview_flags_v1 where feature_key='verified_priority' and (state='active' or (state='scheduled' and launch_at<=now()))) priority,
     exists(select 1 from public.student_preview_flags_v1 where feature_key='suggestions_complete_profiles' and (state='active' or (state='scheduled' and launch_at<=now()))) complete_only,
     exists(select 1 from public.student_preview_flags_v1 where feature_key='chat_global_presence' and (state='active' or (state='scheduled' and launch_at<=statement_timestamp()))) presence_enabled
 ), me as (
   select * from public.profiles where id=auth.uid()
     and public.student_beta_chat_account_allowed()
 ), candidates as (
   select p.id,p.full_name,p.username,p.avatar_url,p.role,
     coalesce(p.is_verified,false) is_verified,p.verification_color,
     p.account_status='private' is_private,p.created_at,
     (settings.priority and coalesce(p.is_verified,false)) badge_priority,
     case when settings.presence_enabled and (p.account_status='public' or exists(
       select 1 from public.follows f where f.follower_id=auth.uid() and f.following_id=p.id))
     then (select max(s.expires_at) from student_preview_games_private.presence s
      where s.user_id=p.id and s.expires_at>statement_timestamp()) end online_until,
     case
       when exists (select 1 from public.follows f where f.follower_id=auth.uid() and f.following_id=p.id) then 'following'
       when exists (select 1 from public.follow_requests r where r.sender_id=auth.uid() and r.receiver_id=p.id and r.status='pending') then 'requested'
       else 'not_following'
     end follow_status,
     case when p.account_status='private' then 0 else
         (case when nullif(trim(p.governorate),'') is not null and lower(trim(p.governorate))=lower(trim(me.governorate)) then 4 else 0 end
       + case when nullif(trim(p.school_name),'') is not null and lower(trim(p.school_name))=lower(trim(me.school_name)) then 3 else 0 end
       + case when nullif(trim(p.university_name),'') is not null and lower(trim(p.university_name))=lower(trim(me.university_name)) then 3 else 0 end
       + case when nullif(trim(p.role),'') is not null and p.role=me.role then 1 else 0 end) end score,
     case when p.account_status='private' then '[]'::jsonb else
       to_jsonb(array_remove(array[
         case when nullif(trim(p.governorate),'') is not null and lower(trim(p.governorate))=lower(trim(me.governorate)) then 'نفس المحافظة' end,
         case when nullif(trim(p.school_name),'') is not null and lower(trim(p.school_name))=lower(trim(me.school_name)) then 'نفس المدرسة' end,
         case when nullif(trim(p.university_name),'') is not null and lower(trim(p.university_name))=lower(trim(me.university_name)) then 'نفس الجامعة' end,
         case when p.role=me.role then case when p.role='teacher' then 'مدرس' when p.role in ('student','user') then 'طالب' end end
       ]::text[],null)) end common_reasons
   from public.profiles p cross join me cross join settings
   where p.id<>auth.uid() and
     (nullif(trim(p.username),'') is not null or nullif(trim(p.full_name),'') is not null)
     and not coalesce(public.student_is_blocked_with(p.id),true)
     and (not settings.complete_only or (
       length(btrim(coalesce(p.full_name,'')))>=2
       and p.avatar_url like ('https://mlcbixsyizsuxxfjwrym.supabase.co/storage/v1/object/public/avatars/'||p.id::text||'/%')
       and exists (select 1 from storage.objects o
         where o.bucket_id='avatars'
           and o.name=substring(p.avatar_url from length('https://mlcbixsyizsuxxfjwrym.supabase.co/storage/v1/object/public/avatars/')+1)
           and coalesce(o.owner_id,o.owner::text)=p.id::text
           and nullif(o.version,'') is not null)
     ))
 ), ranked as (
   select * from candidates
   order by (follow_status='following'), badge_priority desc, score desc, created_at desc, id
   limit greatest(1,least(coalesce(p_limit,12),24))
 )
 select coalesce(jsonb_agg(to_jsonb(ranked)-'score'-'created_at'-'badge_priority'
     order by (follow_status='following'),badge_priority desc,score desc,created_at desc,id),'[]'::jsonb)
 from ranked;
$$;

revoke all on function public.student_preview_follow_suggestions_v1(integer) from public,anon,authenticated;
grant execute on function public.student_preview_follow_suggestions_v1(integer) to authenticated;

