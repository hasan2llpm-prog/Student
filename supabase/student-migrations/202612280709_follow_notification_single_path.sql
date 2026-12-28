-- One canonical in-app follow notification; preserve other social and admin triggers.
alter table public.follows disable trigger student_background_push_follows;
alter table public.follows disable trigger student_social_notification;
-- Both webhooks call the same send-push endpoint. Retain the original, which handles every inserted notification.
alter table public.notifications disable trigger student_notifications_send_push;

create or replace function public.student_guard_notification_v16()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  k text:=lower(coalesce(new.kind,''));
  target text:=coalesce(new.metadata->>'target_id',new.metadata->>'post_id',new.metadata->>'story_id',new.metadata->>'conversation_id',new.link,'');
  conv text:=coalesce(new.metadata->>'conversation_id','');
  postid text:=coalesce(new.metadata->>'post_id','');
  commentid text:=coalesce(new.metadata->>'comment_id','');
  storyid text:=coalesce(new.metadata->>'story_id','');
begin
  if new.user_id is not null and new.actor_id is not null and new.user_id=new.actor_id then return null; end if;

  if k like 'admin_%' or k in ('verification_request','verified_support','recharge_request','teacher_request','store_order_admin') then
    new.user_id:=null; new.audience:='admin'; new.is_broadcast:=true;
  end if;

  if (k like '%message%' or k like '%chat%') and conv<>'' then
    new.link:='message/'||conv;
    new.metadata:=coalesce(new.metadata,'{}'::jsonb)||jsonb_build_object('target_type','message','target_id',conv);
  elsif k in ('comment','comment_reply') and postid<>'' then
    new.link:='post/'||postid||case when commentid<>'' then '/comment/'||commentid else '' end;
  elsif k like 'post_%' and postid<>'' then
    new.link:='post/'||postid;
  elsif k like 'story_%' and storyid<>'' then
    new.link:='story/'||storyid;
  elsif k='follow' and new.actor_id is not null and new.user_id is not null then
    new.link:='profile/'||new.actor_id;
    new.type:='follow';
    target:=new.actor_id::text;
    new.metadata:=coalesce(new.metadata,'{}'::jsonb)||jsonb_build_object('target_type','profile','target_id',new.actor_id,'follower_id',new.actor_id);
    -- Serialize only the same actor/recipient pair; ignore legacy metadata differences.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('student_follow_notice:'||new.user_id::text||':'||new.actor_id::text,0));
    if exists(select 1 from public.notifications n where n.user_id=new.user_id and n.actor_id=new.actor_id and lower(coalesce(n.kind,''))='follow' and n.created_at > now()-interval '5 seconds') then
      return null;
    end if;
  end if;

  if exists(
    select 1 from public.notifications n
    where coalesce(n.user_id::text,'broadcast')=coalesce(new.user_id::text,'broadcast')
      and coalesce(n.actor_id::text,'')=coalesce(new.actor_id::text,'')
      and lower(coalesce(n.kind,''))=k
      and coalesce(n.metadata->>'target_id',n.metadata->>'post_id',n.metadata->>'story_id',n.metadata->>'conversation_id',n.link,'')=target
      and n.created_at > now()-interval '5 seconds'
  ) then return null; end if;
  return new;
end $function$;
