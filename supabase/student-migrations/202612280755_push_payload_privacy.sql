-- Draft: deliver one trusted, recipient-scoped push. Does not alter webhook triggers.
alter table public.student_notification_preferences
 add column if not exists private_message_previews boolean not null default true;

create schema if not exists student_push_private;
revoke all on schema student_push_private from public,anon,authenticated;
grant usage on schema student_push_private to service_role;

create or replace function student_push_private.safe_uuid(s text) returns uuid
language sql immutable set search_path='' as $$
 select case when s ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then s::uuid else null end
$$;

create or replace function student_push_private.clip(s text,n integer) returns text
language sql immutable set search_path='' as $$
 select left(trim(regexp_replace(regexp_replace(coalesce(s,''),'[[:cntrl:]]',' ','g'),'[[:space:]]+',' ','g')),n)
$$;

create or replace function student_push_private.resolve(p_notice uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 n public.notifications%rowtype;
 k text; nam text; ttl text; msg text; route text; me uuid; actor uuid;
 target uuid; mid uuid; conv uuid; room uuid; do_preview boolean:=true;
 m public.chat_messages%rowtype; c public.chat_conversations%rowtype;
 match public.student_preview_game_matches_v1%rowtype; r public.student_rooms_v3%rowtype;
 private_kind boolean; audience_name text; hide_actor boolean:=false; request_notice jsonb;
begin
 -- Do not accept a forged role from the request body or a caller-supplied recipient.
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'unauthorized' using errcode='42501';end if;
 select * into n from public.notifications where id=p_notice;
 if not found or n.created_at<statement_timestamp()-interval '1 day' then return null;end if;
 k:=lower(coalesce(nullif(n.kind,''),nullif(n.type,''),'general'));
 if k in ('app_update_push','app_update') then return null; end if;
 me:=n.user_id;actor:=n.actor_id;audience_name:=coalesce(n.audience,'all');
 private_kind:= (k ~ '(message|chat|follow|invite|stale_chat|private)' and k not like 'admin_%') or k in ('request_review_needed','request_review_result');
 if me is null and (not coalesce(n.is_broadcast,false) or private_kind) then return null; end if;
 if me is not null and (coalesce(n.is_broadcast,false) or me=actor or not student_preview_chat_private.active(me)) then return null;end if;
 if k not in ('request_review_needed','request_review_result') and me is not null and actor is not null and (
   not student_preview_chat_private.active(actor) or student_preview_chat_private.blocked(me,actor)) then return null;end if;
 if actor is not null then
  select student_push_private.clip(coalesce(nullif(p.full_name,''),nullif(p.username,''),'مستخدم'),55)
  into nam from public.profiles p where p.id=actor;
 end if;
 nam:=coalesce(nullif(nam,''),'مستخدم');
 ttl:=coalesce(nullif(student_push_private.clip(n.title,110),''),'Student');
 msg:=coalesce(nullif(student_push_private.clip(n.body,180),''),'لديك إشعار جديد');
 -- Navigation always derives from the trusted notification ID. Route is a
 -- sanitized convenience field; native app re-fetches authorized record on tap.
 route:=null;
 if k in ('request_review_needed','request_review_result') then
  -- The request-event migration exclusively verifies the canonical request,
  -- exact owner admin/claimant and current review state. Never use the raw body.
  if me is null or actor is null or to_regprocedure('public.student_request_notice_push_v1(uuid)') is null then return null;end if;
  execute 'select public.student_request_notice_push_v1($1)' into request_notice using n.id;
  if request_notice is null or coalesce(request_notice->>'title','')='' or coalesce(request_notice->>'body','')='' then return null;end if;
  ttl:=request_notice->>'title';msg:=request_notice->>'body';route:=request_notice->>'link';hide_actor:=true;
 elsif k in ('message','chat_message') then
  if me is null or actor is null then return null; end if;
  mid:=student_push_private.safe_uuid(coalesce(n.metadata->>'message_id',case when n.reference_type='message' then n.reference_id::text end));
  conv:=student_push_private.safe_uuid(coalesce(n.metadata->>'conversation_id',case when n.metadata->>'target_type' in ('message','chat','conversation') then n.metadata->>'target_id' end,case when n.reference_type in ('chat','conversation') then n.reference_id::text end));
  if mid is null or conv is null then return null; end if;
  select * into m from public.chat_messages where id=mid and conversation_id=conv and sender_id=actor and deleted_at is null;
  if not found then return null; end if;
  select * into c from public.chat_conversations where id=conv;
  if not found then return null; end if;
  if not exists(select 1 from public.chat_members cm where cm.conversation_id=conv and cm.user_id=me
     and not coalesce(cm.is_banned,false) and (cm.muted_until is null or cm.muted_until<=statement_timestamp())
     and cm.joined_at<=m.created_at)
  or not exists(select 1 from public.chat_members cm where cm.conversation_id=conv and cm.user_id=actor and not coalesce(cm.is_banned,false))
  or exists(select 1 from student_preview_chat_private.stale_chat_state s where s.conversation_id=conv and s.user_id=me and s.deleted_before>=m.created_at)
  then return null;end if;
  select coalesce(p.private_message_previews,true) into do_preview from public.student_notification_preferences p where p.user_id=me;
  do_preview:=coalesce(do_preview,true);
  route:='message/'||conv;
  if not do_preview then
   ttl:='رسالة جديدة';msg:='افتح Student لقراءة الرسالة.';hide_actor:=true;
  else
   ttl:='رسالة من '||nam;
   msg:=case lower(coalesce(m.message_type,''))
    when 'text' then coalesce(nullif(student_push_private.clip(m.body,150),''),'رسالة جديدة')
    when 'image' then 'أرسل صورة'
    when 'photo' then 'أرسل صورة'
    when 'video' then 'أرسل فيديو'
    when 'audio' then 'أرسل تسجيلًا صوتيًا'
    when 'voice' then 'أرسل تسجيلًا صوتيًا'
    when 'voice_note' then 'أرسل تسجيلًا صوتيًا'
    when 'pdf' then 'أرسل ملف PDF'
    when 'file' then 'أرسل ملفًا'
    when 'document' then 'أرسل مستندًا'
    else 'أرسل مرفقًا جديدًا' end;
   if c.kind<>'direct' then msg:='في «'||coalesce(nullif(student_push_private.clip(c.title,45),''),'محادثة')||'»: '||msg;end if;
  end if;
 elsif k='follow' then
  if me is null or actor is null or not exists(select 1 from public.follows f where f.follower_id=actor and f.following_id=me) then return null;end if;
  ttl:='متابعة جديدة من '||nam;msg:='بدأ '||nam||' بمتابعتك.';route:='profile/'||actor;
 elsif k in ('follow_request','friend_request') then
  if me is null or actor is null or not exists(select 1 from public.follow_requests f where f.sender_id=actor and f.receiver_id=me and f.status='pending') then return null;end if;
  ttl:='طلب متابعة من '||nam;msg:='أرسل إليك '||nam||' طلب متابعة.';route:='profile/'||actor;
 elsif k='game_invite' then
  if me is null or actor is null then return null;end if;
  target:=student_push_private.safe_uuid(coalesce(n.metadata->>'target_id',n.reference_id::text));
  select * into match from public.student_preview_game_matches_v1 where id=target and inviter_id=actor and invitee_id=me and status='pending' and invite_expires_at>statement_timestamp();
  if not found then return null;end if;
  ttl:='دعوة تحدٍّ من '||nam;
  msg:='يدعوك '||nam||' إلى لعبة '||case match.mode when 'guess' then 'التخمين الذكي' when 'duel' then 'المفردات' when 'context' then 'سباق السياق' when 'listen' then 'الاستماع والإملاء' when 'odd' then 'الكلمة الدخيلة' when 'wheel' then 'صائد الحروف' when 'truefalse' then 'صح أم خطأ' else 'تعليمية' end||'.';
  route:='game/'||target;
 elsif k='room_invite' then
  if me is null or actor is null then return null;end if;
  room:=student_push_private.safe_uuid(coalesce(n.metadata->>'target_id',n.reference_id::text));
  select * into r from public.student_rooms_v3 where id=room and created_by=actor and not is_private;
  if not found or not exists(select 1 from public.student_rooms_v3_members rm where rm.room_id=room and rm.user_id=actor and rm.is_owner and rm.expires_at>statement_timestamp())
   or exists(select 1 from public.student_notification_preferences p where p.user_id=me and coalesce((to_jsonb(p)->>'room_invites')::boolean,true)=false) then return null;end if;
  ttl:='دعوة غرفة من '||nam;msg:='يدعوك '||nam||' إلى غرفة «'||student_push_private.clip(r.name,75)||'».';route:='rooms/'||room;
 elsif k in ('post_like','reel_like','story_like','story_reaction','comment','post_comment','comment_reply','post_comment_reply','reel_comment','comment_mention') then
  if me is null or actor is null then return null;end if;
  ttl:=case when k like '%like' or k='story_reaction' then 'تفاعل من '||nam else 'تعليق من '||nam end;
  msg:=case k when 'post_like' then 'أعجب '||nam||' بمنشورك.' when 'reel_like' then 'أعجب '||nam||' بالريلز الخاص بك.'
  when 'story_like' then 'أعجب '||nam||' بقصتك.' when 'story_reaction' then 'تفاعل '||nam||' مع قصتك.'
  when 'comment_mention' then 'ذكرك '||nam||' في تعليق.' when 'reel_comment' then 'علّق '||nam||' على مقطعك.'
  when 'comment_reply' then 'ردّ '||nam||' على تعليقك.' when 'post_comment_reply' then 'ردّ '||nam||' على تعليقك.'
  else 'علّق '||nam||' على منشورك.' end;
 elsif k='chat_invite' or k='stale_chat_reminder' then
  -- These contain private chat context; no raw body or identifying title.
  ttl:=case when k='chat_invite' then 'دعوة إلى محادثة' else 'تذكير بمحادثة قديمة' end;
  msg:='افتح Student لعرض التفاصيل.';hide_actor:=true;
 end if;
 if me is null and audience_name not in ('all','admin') then return null;end if;
 return jsonb_build_object('id',n.id,'user_id',me,'actor_id',actor,'title',student_push_private.clip(ttl,120),
 'body',student_push_private.clip(msg,190),'kind',k,'link',coalesce(route,''),'audience',audience_name,
 'is_broadcast',coalesce(n.is_broadcast,false),'private_message',k in ('message','chat_message'),
 'hide_actor',hide_actor);
end $$;

-- No user/anon can ask the resolver to return another recipient's private data.
revoke all on all functions in schema student_push_private from public,anon,authenticated;
grant execute on function student_push_private.resolve(uuid) to service_role;
create or replace function public.student_push_payload_v1(p_notice uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select student_push_private.resolve(p_notice)
$$;
revoke all on function public.student_push_payload_v1(uuid) from public,anon,authenticated;
grant execute on function public.student_push_payload_v1(uuid) to service_role;
