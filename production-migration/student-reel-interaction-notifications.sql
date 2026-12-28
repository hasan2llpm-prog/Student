begin;
-- Notification receipts prevent repeated unlike/re-like from spamming a recipient.
create table if not exists student_reels_v2_private.interaction_notices(
 day date not null, kind text not null,actor_id uuid not null,recipient_id uuid not null,target_id uuid not null,
 primary key(day,kind,actor_id,recipient_id,target_id));
alter table student_reels_v2_private.interaction_notices enable row level security;
revoke all on table student_reels_v2_private.interaction_notices from public,anon,authenticated;
create or replace function student_reels_v2_private.notify_interaction(p_kind text,p_actor uuid,p_recipient uuid,p_reel uuid,p_comment uuid default null) returns void
language plpgsql security definer set search_path='' as $$
declare reel student_reels_v2_private.reels%rowtype;who text;heading text;message text;
begin
 if p_actor is null or p_recipient is null or p_actor=p_recipient or p_kind not in ('reel_like','reel_comment','reel_comment_reply','reel_comment_like') then return;end if;
 select * into reel from student_reels_v2_private.reels where id=p_reel and state='ready';
 if not found or not student_reels_v2_private.visible(p_actor,reel.user_id) or not student_reels_v2_private.visible(p_recipient,reel.user_id)
 or not student_reels_v2_private.comment_author_visible(p_recipient,p_actor) then return;end if;
 if p_comment is not null and not exists(select 1 from student_reels_v2_private.comments c where c.id=p_comment and c.reel_id=p_reel and student_reels_v2_private.comment_row_visible(p_recipient,c)) then return;end if;
 if p_kind in ('reel_like','reel_comment_like') then
  insert into student_reels_v2_private.interaction_notices(day,kind,actor_id,recipient_id,target_id)
  values((now() at time zone 'Asia/Baghdad')::date,p_kind,p_actor,p_recipient,coalesce(p_comment,p_reel)) on conflict do nothing;
  if not found then return;end if;
  delete from student_reels_v2_private.interaction_notices where day<(now() at time zone 'Asia/Baghdad')::date-2;
 end if;
 select coalesce(nullif(display_name,''),nullif(full_name,''),nullif(username,''),'مستخدم') into who from public.profiles where id=p_actor;
 heading:=case p_kind when 'reel_like' then 'إعجاب بالريلز' when 'reel_comment' then 'تعليق جديد على الريل' when 'reel_comment_reply' then 'رد على تعليقك في الريلز' else 'إعجاب بتعليقك في الريلز' end;
 message:=left(coalesce(who,'مستخدم')||case p_kind when 'reel_like' then ' أعجب بمقطع الريلز الخاص بك.' when 'reel_comment' then ' علّق على مقطع الريلز الخاص بك.' when 'reel_comment_reply' then ' ردّ على تعليقك.' else ' أعجب بتعليقك.' end,500);
 insert into public.notifications(user_id,actor_id,type,kind,title,body,reference_type,reference_id,link,audience,is_broadcast,is_read,metadata)
 values(p_recipient,p_actor,p_kind,p_kind,heading,message,'reel',p_reel,'reel/'||p_reel::text||case when p_comment is not null then '/comment/'||p_comment::text else '' end,'user',false,false,
 jsonb_strip_nulls(jsonb_build_object('target_type','reel','target_id',p_reel,'reel_id',p_reel,'comment_id',p_comment,'actor_name',who)));
end $$;
create or replace function student_reels_v2_private.notify_reel_like() returns trigger language plpgsql security definer set search_path='' as $$
declare owner uuid;
begin
 select user_id into owner from student_reels_v2_private.reels where id=new.reel_id;
 perform student_reels_v2_private.notify_interaction('reel_like',new.user_id,owner,new.reel_id);
 return new;
end $$;
create or replace function student_reels_v2_private.notify_reel_comment() returns trigger language plpgsql security definer set search_path='' as $$
declare owner uuid;parent_author uuid;
begin
 if not student_reels_v2_private.comments_enabled() then return new;end if;
 select user_id into owner from student_reels_v2_private.reels where id=new.reel_id;
 if new.parent_id is not null then
  select user_id into parent_author from student_reels_v2_private.comments where id=new.parent_id and reel_id=new.reel_id and deleted_at is null;
  perform student_reels_v2_private.notify_interaction('reel_comment_reply',new.user_id,parent_author,new.reel_id,new.id);
 end if;
 if owner is distinct from parent_author then
  perform student_reels_v2_private.notify_interaction('reel_comment',new.user_id,owner,new.reel_id,new.id);
 end if;
 return new;
end $$;
create or replace function student_reels_v2_private.notify_reel_comment_like() returns trigger language plpgsql security definer set search_path='' as $$
declare c student_reels_v2_private.comments%rowtype;
begin
 if not student_reels_v2_private.comments_enabled() then return new;end if;
 select * into c from student_reels_v2_private.comments where id=new.comment_id and deleted_at is null;
 if found then perform student_reels_v2_private.notify_interaction('reel_comment_like',new.user_id,c.user_id,c.reel_id,c.id);end if;
 return new;
end $$;
revoke all on function student_reels_v2_private.notify_interaction(text,uuid,uuid,uuid,uuid),
student_reels_v2_private.notify_reel_like(),student_reels_v2_private.notify_reel_comment(),student_reels_v2_private.notify_reel_comment_like() from public,anon,authenticated;
drop trigger if exists student_reel_like_notice on student_reels_v2_private.likes;
create trigger student_reel_like_notice after insert on student_reels_v2_private.likes for each row execute function student_reels_v2_private.notify_reel_like();
drop trigger if exists student_reel_comment_notice on student_reels_v2_private.comments;
create trigger student_reel_comment_notice after insert on student_reels_v2_private.comments for each row execute function student_reels_v2_private.notify_reel_comment();
drop trigger if exists student_reel_comment_like_notice on student_reels_v2_private.comment_likes;
create trigger student_reel_comment_like_notice after insert on student_reels_v2_private.comment_likes for each row execute function student_reels_v2_private.notify_reel_comment_like();
-- Notification page can verify a private-table reel through this narrow ACL checked helper.
create or replace function public.student_reel_v2_notice_target(p_reel uuid,p_comment uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();cid uuid;excerpt text;
begin
 if u is null or not exists(select 1 from student_reels_v2_private.reels r where r.id=p_reel and r.state='ready' and student_reels_v2_private.visible(u,r.user_id)) then return null;end if;
 if p_comment is not null and student_reels_v2_private.comments_enabled() then
 select c.id,left(c.content,180) into cid,excerpt from student_reels_v2_private.comments c where c.id=p_comment and c.reel_id=p_reel and student_reels_v2_private.comment_row_visible(u,c);
 end if;
 return jsonb_build_object('available',true,'comment_id',cid,'excerpt',excerpt);
end $$;
revoke all on function public.student_reel_v2_notice_target(uuid,uuid) from public,anon,authenticated;
grant execute on function public.student_reel_v2_notice_target(uuid,uuid) to authenticated;
commit;
