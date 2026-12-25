-- Preview-only: reuse canonical follows and private follow request workflows.
-- The original suggestions RPC remains untouched.
create or replace function public.student_preview_follow_suggestions_v1(p_limit integer default 12)
returns jsonb language sql stable security definer set search_path='' as $$
 with me as (
   select * from public.profiles where id=auth.uid()
     and public.student_beta_chat_account_allowed()
 ), candidates as (
   select p.id,p.full_name,p.username,p.avatar_url,p.role,
     coalesce(p.is_verified,false) is_verified,p.verification_color,
     p.account_status='private' is_private,p.created_at,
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
   from public.profiles p cross join me
   where p.id<>auth.uid() and
     (nullif(trim(p.username),'') is not null or nullif(trim(p.full_name),'') is not null)
     and not public.student_is_blocked_with(p.id)
 ), ranked as (
   select * from candidates
   order by (follow_status='following'), score desc, created_at desc, id
   limit greatest(1,least(coalesce(p_limit,12),24))
 )
 select coalesce(jsonb_agg(to_jsonb(ranked)-'score'-'created_at'
     order by (follow_status='following'),score desc,created_at desc,id),'[]'::jsonb)
 from ranked;
$$;

create or replace function public.student_preview_follow_action_v1(p_user uuid,p_action text)
returns text language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); result text;
begin
 if uid is null or not public.student_beta_chat_account_allowed() then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_user is null or p_user=uid or public.student_is_blocked_with(p_user) then return 'blocked'; end if;
 case p_action
   when 'follow' then result:=public.follow_user(p_user);
   when 'unfollow' then result:=public.unfollow_user(p_user);
   when 'cancel_request' then
     delete from public.follow_requests where sender_id=uid and receiver_id=p_user and status='pending';
     if found then result:='request_cancelled'; else result:='request_not_pending'; end if;
   else raise exception 'invalid_action' using errcode='22023';
 end case;
 return result;
end;
$$;
revoke all on function public.student_preview_follow_suggestions_v1(integer),
  public.student_preview_follow_action_v1(uuid,text) from public,anon,authenticated;
grant execute on function public.student_preview_follow_suggestions_v1(integer),
  public.student_preview_follow_action_v1(uuid,text) to authenticated;

insert into public.student_preview_flags_v1(feature_key,name,state,description)
values ('follow_suggestions','اقتراحات المتابعة','coming_soon','اقتراح حسابات حقيقية من المجتمع الدراسي')
on conflict(feature_key) do nothing;
-- Used by follow notifications too; reveals only caller's relationship state.
create or replace function public.student_preview_follow_status_v1(p_user uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null or not public.student_beta_chat_account_allowed() then raise exception 'unauthorized' using errcode='42501'; end if;
 if p_user is null or p_user=uid or public.student_is_blocked_with(p_user) then return 'blocked'; end if;
 if exists(select 1 from public.follows where follower_id=uid and following_id=p_user) then return 'following'; end if;
 if exists(select 1 from public.follow_requests where sender_id=uid and receiver_id=p_user and status='pending') then return 'requested'; end if;
 return 'not_following';
end;
$$;
revoke all on function public.student_preview_follow_status_v1(uuid) from public,anon,authenticated;
grant execute on function public.student_preview_follow_status_v1(uuid) to authenticated;
