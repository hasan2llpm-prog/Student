-- Current Student presence + challenges only. No old rooms, learning, wallet or shared account changes.
-- A short server-clock lease prevents persistent fake online status when a device loses its connection.
create table if not exists student_preview_games_private.presence (
 user_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null,
 expires_at timestamptz not null,
 primary key(user_id,session_id)
);
alter table student_preview_games_private.presence enable row level security;
revoke all on student_preview_games_private.presence from public,anon,authenticated;

create or replace function student_preview_games_private.is_online(p_user uuid) returns boolean
 language sql stable security definer set search_path='' as $$
 select exists(select 1 from student_preview_games_private.presence
 where user_id=p_user and expires_at>statement_timestamp())
$$;
revoke all on function student_preview_games_private.is_online(uuid) from public,anon,authenticated;

create or replace function public.student_preview_game_presence_v1(p_online boolean) returns void
 language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); sid uuid;
begin
 if p_online is null then raise exception 'game_presence_invalid';end if;
 sid:=(auth.jwt()->>'session_id')::uuid;
 if sid is null then raise exception 'game_auth_required' using errcode='42501';end if;
 delete from student_preview_games_private.presence where user_id=m and expires_at<=statement_timestamp();
 if p_online then
  insert into student_preview_games_private.presence(user_id,session_id,expires_at)
  values(m,sid,statement_timestamp()+interval '32 seconds')
  on conflict(user_id,session_id) do update set expires_at=excluded.expires_at;
 else
  delete from student_preview_games_private.presence where user_id=m and session_id=sid;
 end if;
end $$;
revoke all on function public.student_preview_game_presence_v1(boolean) from public,anon,authenticated;
grant execute on function public.student_preview_game_presence_v1(boolean) to authenticated;

-- Literal matching from the first letter. No client-controlled SQL patterns, no email or private session data.
create or replace function public.student_preview_game_search_v1(p_term text) returns table(
 id uuid,username text,full_name text,avatar_url text,online boolean
) language plpgsql stable security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); term text:=lower(left(trim(leading '@' from btrim(coalesce(p_term,''))),120));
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
 when strpos(lower(coalesce(p.full_name,'')),term)=1 then 2 else 3 end,lower(p.username),p.id
 limit 30;
end $$;
revoke all on function public.student_preview_game_search_v1(text) from public,anon,authenticated;
grant execute on function public.student_preview_game_search_v1(text) to authenticated;

-- Genuine new match rows only. Existing/retried invitations produce no additional notice.
create or replace function student_preview_games_private.notify_invite() returns trigger
 language plpgsql security definer set search_path='' as $$
declare title_ar text;
begin
 title_ar:=case new.mode when 'guess' then 'التخمين الذكي' when 'duel' then 'المفردات'
 when 'context' then 'سباق السياق' when 'listen' then 'الاستماع والإملاء'
 when 'odd' then 'الكلمة الدخيلة' when 'wheel' then 'صائد الحروف' else 'صح أم خطأ' end;
 insert into public.notifications(user_id,actor_id,type,kind,title,body,reference_type,reference_id,audience,is_broadcast,is_read,link,metadata)
 values(new.invitee_id,new.inviter_id,'game_invite','game_invite','دعوة تحدٍّ',
 'تحدّاك '||new.inviter_name||' في لعبة '||title_ar||'. افتح الدعوة للموافقة أو الرفض.',
 'game',new.id,'user',false,false,'game/'||new.id,
 jsonb_build_object('target_type','game','target_id',new.id::text,'actor_name',new.inviter_name,'mode',new.mode));
 return new;
end $$;
revoke all on function student_preview_games_private.notify_invite() from public,anon,authenticated;
drop trigger if exists preview_game_invite_notice on public.student_preview_game_matches_v1;
create trigger preview_game_invite_notice after insert on public.student_preview_game_matches_v1
 for each row when(new.status='pending') execute function student_preview_games_private.notify_invite();

-- Preserve the canonical invitation function and its feature, moderation, block, and concurrency guards.
create or replace function public.student_preview_game_invite_v1(p_mode text,p_username text) returns jsonb language plpgsql security definer set search_path='' as $$
declare m uuid:=student_preview_games_private.me(); other uuid; a_name text; b_name text; r public.student_preview_game_matches_v1; normalized text:=lower(ltrim(trim(coalesce(p_username,'')),'@')); t timestamptz:=clock_timestamp();
begin
 if p_mode is null or p_mode not in ('guess','duel','context','listen','odd','wheel','truefalse') then raise exception 'game_mode_invalid';end if;
 perform student_preview_games_private.require_enabled(p_mode);
 if length(normalized) not between 1 and 80 then raise exception 'game_account_missing'; end if;
 select p.id,coalesce(nullif(trim(p.full_name),''),p.username) into other,b_name
 from public.profiles p join auth.users u on u.id=p.id where lower(p.username)=normalized and (u.banned_until is null or u.banned_until<=now());
 if not found or other=m or coalesce(public.student_is_blocked_with(other),true) then raise exception 'game_account_missing'; end if;
 select coalesce(nullif(trim(p.full_name),''),p.username,'Student') into a_name from public.profiles p where p.id=m;
 if (select count(*) from (select 1 from public.student_preview_game_questions_v1 where mode=p_mode limit 10)k)<10 then raise exception 'game_questions_unavailable';end if;
 -- Serializes invitations made by one user and checks existing open matches.
 perform pg_advisory_xact_lock(hashtextextended(m::text,4521));
 perform student_preview_games_private.expire(m);
 select * into r from public.student_preview_game_matches_v1 where least(inviter_id,invitee_id)=least(m,other) and greatest(inviter_id,invitee_id)=greatest(m,other) and mode=p_mode and status in ('pending','active');
 if found then return student_preview_games_private.summary(r,m); end if;
 if not student_preview_games_private.is_online(other) then raise exception 'game_peer_offline';end if;
 if (select count(*) from public.student_preview_game_matches_v1 where inviter_id=m and status in ('pending','active'))>=5 then raise exception 'game_too_many_invites';end if;
 begin
  insert into public.student_preview_game_matches_v1(mode,inviter_id,invitee_id,inviter_name,invitee_name,invite_expires_at)
  values(p_mode,m,other,a_name,coalesce(b_name,'Student'),t+interval '5 minutes') returning * into r;
 exception when unique_violation then
  select * into r from public.student_preview_game_matches_v1 where least(inviter_id,invitee_id)=least(m,other) and greatest(inviter_id,invitee_id)=greatest(m,other) and mode=p_mode and status in ('pending','active');
  if not found then raise;end if;
 end;
 return student_preview_games_private.summary(r,m);
end $$;

revoke all on function public.student_preview_game_invite_v1(text,text) from public,anon,authenticated;
grant execute on function public.student_preview_game_invite_v1(text,text) to authenticated;

-- The installation has two legacy push hooks. Keep both unchanged for all
-- existing categories, but exclude new game invitations from the second one.
-- Use the server's own trigger definition without reading/logging credentials.
do $$
declare definition text;
begin
 select pg_get_triggerdef(oid) into definition
 from pg_trigger where tgrelid='public.notifications'::regclass
 and tgname='student_notifications_send_push' and tgqual is null;
 if definition is not null and exists(select 1 from pg_trigger where tgrelid='public.notifications'::regclass and tgname='notifications-to-push' and tgenabled<>'D') then
  if position('FOR EACH ROW EXECUTE FUNCTION' in definition)>0 then
   definition:=replace(definition,'CREATE TRIGGER ','CREATE OR REPLACE TRIGGER ');
   definition:=replace(definition,'FOR EACH ROW EXECUTE FUNCTION','FOR EACH ROW WHEN (NEW.kind IS DISTINCT FROM ''game_invite'') EXECUTE FUNCTION');
   execute definition;
  end if;
 end if;
end $$;
