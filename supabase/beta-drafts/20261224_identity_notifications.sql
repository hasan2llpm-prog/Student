-- Draft for isolated Beta. The former 5-argument identity RPC is superseded by 20261224_profile_identity_lock_v2.sql and must not be installed.
-- Do not apply the naming trigger to shared production as part of legacy cleanup.
begin;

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
