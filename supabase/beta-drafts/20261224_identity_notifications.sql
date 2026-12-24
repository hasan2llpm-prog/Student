-- Draft for isolated Beta. Review and apply only after approval.
begin;
create or replace function public.student_complete_profile_beta(
 p_name text,p_username text,p_governorate text,p_requested_role text,p_avatar_url text
) returns void language plpgsql security definer set search_path=public as $$
declare uid uuid:=auth.uid(); existing_role text; existing_username text;
begin
 if uid is null then raise exception 'unauthorized' using errcode='42501'; end if;
 select role,username into existing_role,existing_username from public.profiles where id=uid for update;
 if not found then raise exception 'profile_not_found'; end if;
 if length(trim(coalesce(p_name,''))) not between 2 and 100 or lower(trim(p_name)) in ('student','مستخدم','طالب') then raise exception 'real_name_required'; end if;
 if p_username is null or p_username !~ '^[a-z0-9_]{3,30}$' or p_username='student' then raise exception 'username_required'; end if;
 if length(trim(coalesce(p_governorate,''))) not between 2 and 80 then raise exception 'governorate_required'; end if;
 if coalesce(p_requested_role,'') not in ('student','teacher') then raise exception 'role_required'; end if;
 if coalesce(p_avatar_url,'') !~ '^https://[^/]+/.+' then raise exception 'avatar_required'; end if;
 -- Require an existing avatar or an upload belonging to this account.
 if not exists(select 1 from public.profiles where id=uid and avatar_url=p_avatar_url)
   and not exists(select 1 from storage.objects where bucket_id='avatars' and name like uid::text||'/%'
      and p_avatar_url like '%/avatars/'||name) then
   raise exception 'avatar_not_owned' using errcode='42501';
 end if;
 update public.profiles set full_name=trim(p_name),username=p_username,governorate=trim(p_governorate),
    requested_role=case when existing_role='teacher' then 'teacher' else p_requested_role end,avatar_url=p_avatar_url
 where id=uid;
 -- actual role, verification, balances, and administration permissions are untouched.
end $$;
revoke all on function public.student_complete_profile_beta(text,text,text,text,text) from public,anon;
grant execute on function public.student_complete_profile_beta(text,text,text,text,text) to authenticated;

-- Canonical actor name and destinations added before the existing guard and push hooks.
create or replace function public.student_beta_named_notification()
returns trigger language plpgsql security definer set search_path=public as $$
declare k text:=lower(coalesce(new.kind,'')); actor text; item_type text;
  pid text; cid text; rid text; sid text; conversation text;
begin
 if new.actor_id is null or coalesce(new.is_broadcast,false) or k like 'admin_%' then return new; end if;
 select coalesce(nullif(trim(full_name),''),nullif(trim(username),'')) into actor from public.profiles where id=new.actor_id;
 if actor is null then return new; end if;
 new.metadata:=coalesce(new.metadata,'{}'::jsonb)||jsonb_build_object('actor_name',actor);
 pid:=coalesce(new.metadata->>'post_id',case when new.metadata->>'target_type'='post' then new.metadata->>'target_id' end);
 cid:=new.metadata->>'comment_id';
 rid:=coalesce(new.metadata->>'reel_id',case when new.metadata->>'target_type'='reel' then new.metadata->>'target_id' end);
 sid:=coalesce(new.metadata->>'story_id',case when new.metadata->>'target_type'='story' then new.metadata->>'target_id' end);
 conversation:=coalesce(new.metadata->>'conversation_id',case when new.metadata->>'target_type'='message' then new.metadata->>'target_id' end);
 case k
 when 'post_like' then
   if pid ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then select post_type into item_type from public.posts where id=pid::uuid; end if;
   new.title:='أعجب '||actor||case item_type when 'image' then ' بصورتك' when 'video' then ' بفيديوك' else ' بمنشورك' end;
 when 'reel_like' then new.title:='أعجب '||actor||' بفيديوك';
 when 'comment' then new.title:='علّق '||actor||' على منشورك';
 when 'comment_reply' then new.title:='رد '||actor||' على تعليقك';
 when 'story_like' then new.title:='أعجب '||actor||' بقصتك';
 when 'story_reaction' then new.title:='تفاعل '||actor||' مع قصتك';
 when 'story_reply' then new.title:='رد '||actor||' على قصتك';
 when 'follow_request' then new.title:='أرسل إليك '||actor||' طلب متابعة';
 when 'friend_request' then new.title:='أرسل إليك '||actor||' طلب صداقة';
 when 'follow' then new.title:='بدأ '||actor||' بمتابعتك';
 when 'message' then new.title:='أرسل إليك '||actor||' رسالة';
 else return new;
 end case;
 if k not in ('message') then new.body:=new.title; end if;
 if pid is not null then
   new.link:='post/'||pid||case when cid is not null then '/comment/'||cid else '' end;
   new.metadata:=new.metadata||jsonb_build_object('post_id',pid,'target_type','post','target_id',pid);
 elsif rid is not null then new.link:='reel/'||rid;new.metadata:=new.metadata||jsonb_build_object('target_type','reel','target_id',rid);
 elsif sid is not null then new.link:='story/'||sid;new.metadata:=new.metadata||jsonb_build_object('target_type','story','target_id',sid);
 elsif conversation is not null then new.link:='message/'||conversation;
 elsif k in ('follow','follow_request','friend_request') then
   new.link:='profile/'||new.actor_id;new.metadata:=new.metadata||jsonb_build_object('target_type','profile','target_id',new.actor_id);
 end if;
 return new;
end $$;
drop trigger if exists student_beta_named_notifications on public.notifications;
create trigger student_beta_named_notifications before insert on public.notifications for each row execute function public.student_beta_named_notification();
commit;
