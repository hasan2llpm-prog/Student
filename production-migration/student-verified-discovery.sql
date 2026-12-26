-- Discovery ranking only. Never change message or notification chronology.
insert into public.student_preview_flags_v1(feature_key,name,state,description)
values
 ('verified_priority','أولوية الحسابات الموثقة','active','تقديم الموثقين في اكتشاف الحسابات مع الحفاظ على دقة البحث وحالة الاتصال'),
 ('suggestions_complete_profiles','اكتمال الاسم والصورة في الاقتراحات','active','عرض الحسابات التي تحتوي على اسم وصورة شخصية حقيقية مرفوعة فقط')
on conflict(feature_key) do nothing;

-- Preview-only: reuse canonical follows and private follow request workflows.
-- The original suggestions RPC remains untouched.
create or replace function public.student_preview_follow_suggestions_v1(p_limit integer default 12)
returns jsonb language sql stable security definer set search_path='' as $$
 with settings as (
   select exists(select 1 from public.student_preview_flags_v1 where feature_key='verified_priority' and (state='active' or (state='scheduled' and launch_at<=now()))) priority,
     exists(select 1 from public.student_preview_flags_v1 where feature_key='suggestions_complete_profiles' and (state='active' or (state='scheduled' and launch_at<=now()))) complete_only
 ), me as (
   select * from public.profiles where id=auth.uid()
     and public.student_beta_chat_account_allowed()
 ), candidates as (
   select p.id,p.full_name,p.username,p.avatar_url,p.role,
     coalesce(p.is_verified,false) is_verified,p.verification_color,
     p.account_status='private' is_private,p.created_at,
     (settings.priority and coalesce(p.is_verified,false)) badge_priority,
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

create or replace function public.student_search_accounts_v1(p_term text)
returns table(id uuid,full_name text,username text,avatar_url text,governorate text,role text,is_verified boolean,verification_color text)
language sql stable security invoker set search_path='' as $$
 with q as (select lower(left(trim(leading '@' from btrim(coalesce(p_term,''))),120)) as term, exists(select 1 from public.student_preview_flags_v1 where feature_key='verified_priority' and (state='active' or (state='scheduled' and launch_at<=now()))) priority)
 select p.id,p.full_name,p.username,p.avatar_url,case when p.account_status='private' and p.id<>auth.uid() then null else p.governorate end,p.role,p.is_verified,p.verification_color
 from public.profiles p cross join q
 where auth.uid() is not null and public.student_beta_chat_account_allowed() and length(q.term)>0 and nullif(btrim(p.username),'') is not null
 and (p.id=auth.uid() or not coalesce(public.student_is_blocked_with(p.id),true))
 and (strpos(lower(coalesce(p.full_name,'')),q.term)>0 or strpos(lower(p.username),q.term)>0)
 order by case when lower(p.username)=q.term then 0 when strpos(lower(p.username),q.term)=1 then 1 when strpos(lower(coalesce(p.full_name,'')),q.term)=1 then 2 else 3 end,(q.priority and coalesce(p.is_verified,false)) desc,lower(p.username),p.id
 limit 30
$$;
revoke all on function public.student_search_accounts_v1(text) from public,anon;
grant execute on function public.student_search_accounts_v1(text) to authenticated;

create or replace function public.student_preview_game_search_v1(p_term text) returns table(
 id uuid,username text,full_name text,avatar_url text,online boolean
) language plpgsql stable security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); term text:=lower(left(trim(leading '@' from btrim(coalesce(p_term,''))),120));
 priority boolean:=exists(select 1 from public.student_preview_flags_v1 where feature_key='verified_priority' and (state='active' or (state='scheduled' and launch_at<=now())));
begin
 if term='' then return;end if;
 return query
 select p.id,p.username,p.full_name,p.avatar_url,student_preview_games_private.is_online(p.id)
 from public.profiles p join auth.users u on u.id=p.id
 where p.id<>m and nullif(btrim(p.username),'') is not null
 and (u.banned_until is null or u.banned_until<=statement_timestamp())
 and not coalesce(public.student_is_blocked_with(p.id),true)
 and (strpos(lower(p.username),term)>0 or strpos(lower(coalesce(p.full_name,'')),term)>0)
 order by case when lower(p.username)=term then 0 when strpos(lower(p.username),term)=1 then 1
 when strpos(lower(coalesce(p.full_name,'')),term)=1 then 2 else 3 end,student_preview_games_private.is_online(p.id) desc,(priority and coalesce(p.is_verified,false)) desc,lower(p.username),p.id
 limit 30;
end $$;
revoke all on function public.student_preview_game_search_v1(text) from public,anon,authenticated;
grant execute on function public.student_preview_game_search_v1(text) to authenticated;


-- Dedicated picker RPC; the profile cache used for existing conversations is unchanged.
create or replace function public.student_preview_chat_people_v1(p_term text default '',p_limit integer default 60)
returns table(id uuid,full_name text,username text,avatar_url text,role text,is_verified boolean,verification_color text,profile_completed_at timestamptz)
language sql stable security invoker set search_path='' as $$
 with q as (
   select lower(left(trim(leading '@' from btrim(coalesce(p_term,''))),120)) as term,
     exists(select 1 from public.student_preview_flags_v1 where feature_key='verified_priority' and (state='active' or (state='scheduled' and launch_at<=now()))) priority
 )
 select p.id,p.full_name,p.username,p.avatar_url,p.role,p.is_verified,p.verification_color,p.profile_completed_at
 from public.profiles p cross join q
 where auth.uid() is not null and public.student_beta_chat_account_allowed()
   and p.id<>auth.uid()
   and not coalesce(public.student_is_blocked_with(p.id),true)
   and (nullif(btrim(p.full_name),'') is not null or nullif(btrim(p.username),'') is not null)
   and (q.term='' or strpos(lower(coalesce(p.username,'')),q.term)>0 or strpos(lower(coalesce(p.full_name,'')),q.term)>0)
 order by case when q.term='' then 0 when lower(p.username)=q.term then 0 when strpos(lower(coalesce(p.username,'')),q.term)=1 then 1 when strpos(lower(coalesce(p.full_name,'')),q.term)=1 then 2 else 3 end,
  (q.priority and coalesce(p.is_verified,false)) desc,p.created_at desc,p.id
 limit least(greatest(coalesce(p_limit,60),1),500);
$$;
revoke all on function public.student_preview_chat_people_v1(text,integer) from public,anon,authenticated;
grant execute on function public.student_preview_chat_people_v1(text,integer) to authenticated;

-- Preserve the v1 contract for installed clients, add badge fields to newer clients.
create or replace function public.student_preview_game_search_v2(p_term text)
returns table(id uuid,username text,full_name text,avatar_url text,online boolean,is_verified boolean,verification_color text)
language sql stable security invoker set search_path='' as $$
 select s.id,s.username,s.full_name,s.avatar_url,s.online,p.is_verified,p.verification_color
 from public.student_preview_game_search_v1(p_term) with ordinality s(id,username,full_name,avatar_url,online,ordinal)
 join public.profiles p on p.id=s.id
 order by s.ordinal;
$$;
revoke all on function public.student_preview_game_search_v2(text) from public,anon,authenticated;
grant execute on function public.student_preview_game_search_v2(text) to authenticated;
