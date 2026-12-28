
-- Canonical, private request-event notices. No backfill and no outgoing test sends.
create schema if not exists student_request_notice_private;
revoke all on schema student_request_notice_private from public,anon,authenticated;
create table if not exists student_request_notice_private.events (
 notice_id uuid primary key,
 event_key text not null,
 source_table text not null,
 request_id uuid not null,
 status text not null,
 recipient_id uuid not null,
 actor_id uuid,
 kind text not null check(kind in ('request_review_needed','request_review_result')),
 title text not null,
 push_body text not null,
 link text not null,
 created_at timestamptz not null default now(),
 unique(event_key,recipient_id)
);
alter table student_request_notice_private.events enable row level security;
revoke all on student_request_notice_private.events from public,anon,authenticated,service_role;

create or replace function student_request_notice_private.owner(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles p join public.admin_users a on a.user_id=p.id
 join auth.users u on u.id=p.id where p.id=p_user and lower(p.role)='admin' and lower(a.role)='admin'
 and (u.banned_until is null or u.banned_until<=now()))
$$;
revoke all on function student_request_notice_private.owner(uuid) from public,anon,authenticated,service_role;

create or replace function student_request_notice_private.emit(
 p_source text,p_request uuid,p_cycle text,p_status text,p_recipient uuid,p_actor uuid,
 p_title text,p_body text,p_link text,p_reason text default null
) returns void language plpgsql security definer set search_path='' as $$
declare v_event text; v_id uuid:=gen_random_uuid(); v_notice uuid; v_kind text; v_profiles integer;
begin
 if p_recipient is null or p_request is null or p_actor is null or p_recipient=p_actor then return; end if;
 -- Both notification foreign keys point to profiles; lock in stable order to prevent concurrent deletion.
 select count(*) into v_profiles from (select p.id from public.profiles p where p.id in (p_recipient,p_actor) order by p.id for key share) locked;
 if v_profiles<>2 then return;end if;
 if not exists(select 1 from auth.users u where u.id=p_recipient and (u.banned_until is null or u.banned_until<=now())) then return; end if;
 v_kind:=case when p_status in ('pending','open','disputed') then 'request_review_needed' else 'request_review_result' end;
 if v_kind='request_review_needed' and not student_request_notice_private.owner(p_recipient) then return;end if;
 v_event:=p_source||':'||p_request::text||':'||coalesce(p_cycle,'')||':'||p_status;
 insert into student_request_notice_private.events(notice_id,event_key,source_table,request_id,status,recipient_id,actor_id,kind,title,push_body,link)
 values(v_id,v_event,p_source,p_request,p_status,p_recipient,p_actor,v_kind,p_title,p_body,p_link)
 on conflict(event_key,recipient_id) do nothing;
 if not found then return;end if;
 insert into public.notifications(id,user_id,actor_id,title,body,kind,type,reference_type,reference_id,audience,is_broadcast,is_read,link,metadata)
 values(v_id,p_recipient,p_actor,p_title,p_body||case when p_reason is not null and btrim(p_reason)<>'' then E'\nالسبب: '||left(btrim(regexp_replace(p_reason,'[[:cntrl:]]',' ','g')),500) else '' end,
 v_kind,v_kind,'request',p_request,'user',false,false,p_link,
 jsonb_build_object('source_table',p_source,'request_id',p_request,'status',p_status,'target_id',v_event,'action_type',v_kind,'actor_name',(select coalesce(nullif(p.full_name,''),nullif(p.username,''),'مستخدم') from public.profiles p where p.id=p_actor)))
 returning id into v_notice;
 if v_notice is null then delete from student_request_notice_private.events where notice_id=v_id; end if;
end $$;
revoke all on function student_request_notice_private.emit(text,uuid,text,text,uuid,uuid,text,text,text,text) from public,anon,authenticated,service_role;

create or replace function student_request_notice_private.capture() returns trigger
language plpgsql security definer set search_path='' as $$
declare j jsonb:=to_jsonb(new); o jsonb:=case when tg_op='UPDATE' then to_jsonb(old) else '{}'::jsonb end;
 src text:=tg_table_schema||'.'||tg_table_name; req uuid; usr uuid; other_usr uuid; actor uuid;
 st text:=coalesce(j->>'status','open'); prev text:=o->>'status'; cycle text; label text; admin_link text; user_link text;
 reason text; a record; review_needed boolean; event_title text; event_body text;
begin
 case src
 when 'public.student_preview_profile_requests_v1' then
  req:=(j->>'id')::uuid;usr:=(j->>'user_id')::uuid;cycle:=j->>'created_at';label:='تعديل بيانات الملف الشخصي';admin_link:='admin/profiles';user_link:='profile';reason:=j->>'review_note';
 when 'student_earned_verification_private.claims' then
  req:=(j->>'user_id')::uuid;usr:=req;cycle:=j->>'requested_at';label:='التوثيق المجاني';admin_link:='admin/verification';user_link:='profile';reason:=j->>'review_reason';
  -- Existing canonical verification_granted notice covers approval.
  if st='approved' then return new;end if;
 when 'public.student_preview_market_verifications' then
  if j->>'live_consent_at' is null then return new;end if;
  req:=(j->>'user_id')::uuid;usr:=req;cycle:=j->>'submitted_at';label:='توثيق البائع';admin_link:='admin/market';user_link:='store';reason:=j->>'reason';
 when 'public.student_preview_market_orders' then
  if coalesce((j->>'live')::boolean,false) is false then return new;end if;
  req:=(j->>'id')::uuid;usr:=(j->>'buyer_id')::uuid;other_usr:=(j->>'seller_id')::uuid;cycle:=j->>'created_at';label:='نزاع المتجر';admin_link:='admin/market';user_link:='store';
  if st<>'disputed' and not (prev='disputed' and st in ('released','cancelled') and j->>'reviewed_by' is not null) then return new;end if;
 when 'student_reels_v2_private.reports' then
  req:=(j->>'id')::uuid;usr:=(j->>'reporter_id')::uuid;cycle:=j->>'created_at';label:='بلاغ ريل';admin_link:='admin/reports';user_link:='notifications';
 when 'public.student_subscription_requests' then
  req:=(j->>'id')::uuid;usr:=(j->>'user_id')::uuid;cycle:=j->>'created_at';label:='الاشتراك';admin_link:='admin';user_link:='store';
  -- A payment approval already emits premium_activated; avoid a second notice.
  if st='approved' and exists(select 1 from public.student_premium_payment_orders p where p.user_id=usr and p.status='approved' and p.reviewed_by=(j->>'reviewed_by')::uuid and p.reviewed_at=(j->>'reviewed_at')::timestamptz) then return new;end if;
 when 'student_admin_private.content_reports' then
  req:=(j->>'id')::uuid;usr:=(j->>'reporter_id')::uuid;cycle:=j->>'created_at';label:='بلاغ محتوى';admin_link:='admin/reports';user_link:='notifications';
  if j->>'kind' not in ('post','reel','direct_message','user') then return new;end if;
 when 'public.reel_reports' then
  req:=(j->>'id')::uuid;usr:=(j->>'user_id')::uuid;cycle:=j->>'created_at';label:='بلاغ ريل';admin_link:='admin/reports';user_link:='notifications';
 else return new;
 end case;
 review_needed:=st in ('pending','open','disputed') and (tg_op='INSERT' or st is distinct from prev or (src='public.student_preview_market_verifications' and (j->>'live_consent_at') is distinct from (o->>'live_consent_at') and (o->>'live_consent_at') is null));
 if review_needed then
  actor:=case when src='public.student_preview_market_orders' then auth.uid() else usr end;
  if actor is null or actor is distinct from auth.uid() or (other_usr is not null and actor not in (usr,other_usr)) then return new;end if;
  for a in select p.id from public.profiles p join public.admin_users adm on adm.user_id=p.id where lower(p.role)='admin' and lower(adm.role)='admin' loop
   perform student_request_notice_private.emit(src,req,cycle,st,a.id,actor,'طلب جديد: '||label,'وصل طلب جديد بانتظار مراجعة الإدارة.',admin_link);
  end loop;
 elsif tg_op='UPDATE' and st is distinct from prev and prev in ('pending','open','disputed') and st in ('approved','rejected','released','cancelled','removed','closed') then
  actor:=coalesce(nullif(j->>'reviewed_by','')::uuid,auth.uid());
  if actor is null or actor is distinct from auth.uid() then return new;end if;
  if not (student_request_notice_private.owner(actor)
    or (src='public.student_preview_profile_requests_v1' and 'profiles'=any(student_preview_admin_private.permissions()))
    or (src='student_reels_v2_private.reports' and 'reports'=any(student_preview_admin_private.permissions()))) then return new;end if;
  event_title:='تمت مراجعة طلبك';
  event_body:=case st when 'approved' then 'تمت الموافقة على طلبك: ' when 'rejected' then 'تم رفض طلبك: ' when 'released' then 'قررت الإدارة تحرير الطلب بعد مراجعة ' when 'cancelled' then 'قررت الإدارة إلغاء الطلب بعد مراجعة ' else 'تمت مراجعة ' end||label||'.';
  perform student_request_notice_private.emit(src,req,cycle,st,usr,actor,event_title,event_body,user_link,case when st='rejected' then reason end);
  if other_usr is not null then perform student_request_notice_private.emit(src,req,cycle,st,other_usr,actor,event_title,event_body,user_link);end if;
 end if;return new;
end $$;
revoke all on function student_request_notice_private.capture() from public,anon,authenticated,service_role;

-- Narrow recipient restriction, independent of permissive legacy read policies.
drop policy if exists student_request_notice_recipient_only on public.notifications;
create policy student_request_notice_recipient_only on public.notifications as restrictive for select to authenticated using (
 coalesce(kind,'') not in ('request_review_needed','request_review_result') or user_id=(select auth.uid())
);

create or replace function public.student_request_notice_push_v1(p_notice uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('title',e.title,'body',e.push_body,'link',e.link)
 from student_request_notice_private.events e join public.notifications n on n.id=e.notice_id
 join auth.users u on u.id=e.recipient_id
 where e.notice_id=p_notice and n.user_id=e.recipient_id and n.actor_id is not distinct from e.actor_id and n.kind=e.kind
 and not coalesce(n.is_broadcast,false) and n.audience='user' and n.reference_id=e.request_id
 and n.metadata->>'source_table'=e.source_table and n.metadata->>'status'=e.status and n.metadata->>'target_id'=e.event_key
 and (u.banned_until is null or u.banned_until<=now())
 and exists(select 1 from public.profiles p where p.id=e.recipient_id)
 and (e.kind<>'request_review_needed' or student_request_notice_private.owner(e.recipient_id))
$$;
revoke all on function public.student_request_notice_push_v1(uuid) from public,anon,authenticated;
grant execute on function public.student_request_notice_push_v1(uuid) to service_role;

do $$ declare t regclass; begin
 foreach t in array array['public.student_preview_profile_requests_v1'::regclass,'student_earned_verification_private.claims'::regclass,
 'public.student_preview_market_verifications'::regclass,'public.student_preview_market_orders'::regclass,
 'student_reels_v2_private.reports'::regclass,'student_admin_private.content_reports'::regclass,'public.reel_reports'::regclass,'public.student_subscription_requests'::regclass] loop
 execute format('drop trigger if exists student_request_notice_capture on %s',t);
 execute format('create trigger student_request_notice_capture after insert or update on %s for each row execute function student_request_notice_private.capture()',t);
 end loop;
end $$;

create or replace function student_request_notice_private.report_decision() returns trigger language plpgsql security definer set search_path='' as $$ declare usr uuid;begin if new.admin_id is distinct from auth.uid() or new.status not in ('closed','removed') or not(student_request_notice_private.owner(new.admin_id) or 'reports'=any(student_preview_admin_private.permissions())) then return new;end if;case new.kind when 'user' then select reporter_id into usr from public.student_user_reports where id=new.report_id; when 'legacy_reel' then select user_id into usr from public.reel_reports where id=new.report_id; when 'content' then select reporter_id into usr from student_admin_private.content_reports where id=new.report_id;else return new;end case;perform student_request_notice_private.emit('student_admin_private.report_decisions',new.report_id,new.kind,new.status,usr,new.admin_id,'تمت مراجعة بلاغك','تمت مراجعة البلاغ من الإدارة.','notifications');return new;end $$;
revoke all on function student_request_notice_private.report_decision() from public,anon,authenticated,service_role;
drop trigger if exists student_request_notice_report_decision on student_admin_private.report_decisions;
create trigger student_request_notice_report_decision after insert on student_admin_private.report_decisions for each row execute function student_request_notice_private.report_decision();
