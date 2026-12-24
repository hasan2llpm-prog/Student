-- NEXT-UPDATE DRAFT. Apply to an isolated test database first. No production data changes.
begin;
alter table public.student_beta_feature_controls_v1 add column if not exists display_name text not null default '';
alter table public.student_beta_feature_controls_v1 add column if not exists description text not null default '';
alter table public.store_diamond_packages add column if not exists image_url text;
alter table public.store_diamond_purchase_requests add column if not exists receipt_path text;
create schema if not exists student_admin_v2_private;
revoke all on schema student_admin_v2_private from public,anon,authenticated;
create table if not exists student_admin_v2_private.audit(
 operation_id uuid primary key, actor_id uuid not null, action text not null,
 target text, request_data jsonb not null, result jsonb not null default '{}', created_at timestamptz not null default now()
);
alter table student_admin_v2_private.audit enable row level security;
create table if not exists public.student_admin_v2_refresh(
 scope text primary key, revision bigint not null default 0, changed_at timestamptz not null default now()
);
alter table public.student_admin_v2_refresh enable row level security;
revoke all on public.student_admin_v2_refresh from public,anon,authenticated;
grant select on public.student_admin_v2_refresh to authenticated;
drop policy if exists admin_v2_refresh_read on public.student_admin_v2_refresh;
create policy admin_v2_refresh_read on public.student_admin_v2_refresh for select to authenticated
 using(scope in ('store','features','rooms') or scope='account:'||auth.uid()::text or (scope='admin' and public.current_user_is_admin()));
create table if not exists public.student_admin_v2_reports(
 id uuid primary key default gen_random_uuid(), reporter_id uuid not null references auth.users(id),
 target_kind text not null check(target_kind in ('post','reel','direct_message','room_message')),
 target_id text not null, reason text not null check(length(reason) between 1 and 500),
 status text not null default 'pending' check(status in ('pending','dismissed','removed')),
 created_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by uuid,
 unique(reporter_id,target_kind,target_id)
);
create table if not exists public.student_admin_v2_errors(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id),
 area text not null, error_code text not null, version text not null, created_at timestamptz not null default now()
);
alter table public.student_admin_v2_reports enable row level security;
alter table public.student_admin_v2_errors enable row level security;
revoke all on public.student_admin_v2_reports,public.student_admin_v2_errors from public,anon,authenticated;
-- These tables are accessed only through bounded RPCs; no arbitrary client insert privileges.
create or replace function student_admin_v2_private.assert_admin() returns void
 language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.current_user_is_admin(),false) or
  not exists(select 1 from auth.users where id=auth.uid() and (banned_until is null or banned_until<=now()))
 then raise exception 'admin_only' using errcode='42501'; end if;
end $$;
revoke all on function student_admin_v2_private.assert_admin() from public,anon,authenticated;
create or replace function student_admin_v2_private.bump(p_scope text) returns void
 language sql security definer set search_path='' as $$
 insert into public.student_admin_v2_refresh(scope,revision) values(p_scope,1)
 on conflict(scope) do update set revision=public.student_admin_v2_refresh.revision+1,changed_at=now();
$$;
revoke all on function student_admin_v2_private.bump(text) from public,anon,authenticated;
create or replace function public.student_admin_v2_list(p_section text,p_query text default '',p_role text default '',p_governorate text default '',p_offset int default 0)
 returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; n int:=greatest(0,coalesce(p_offset,0)); q text:='%'||left(coalesce(p_query,''),100)||'%';
begin
 perform student_admin_v2_private.assert_admin();
 case p_section
 when 'features' then select jsonb_agg(to_jsonb(x) order by x.feature_key) into result from public.student_beta_feature_controls_v1 x where x.scope='beta';
 when 'users' then select jsonb_agg(to_jsonb(x)) into result from (
 select p.id,p.full_name,p.username,p.avatar_url,p.role,p.governorate,p.is_verified,
 coalesce(a.banned_until>now(),false) banned, i.identity_locked_until,coalesce(w.available_balance,0) balance
 from public.profiles p join auth.users a on a.id=p.id
 left join student_identity_private.identity_state i on i.user_id=p.id
 left join public.store_wallets w on w.user_id=p.id
 where (p.full_name ilike q or p.username ilike q or p.id::text ilike q)
 and (coalesce(p_role,'')='' or p.role=p_role) and (coalesce(p_governorate,'')='' or p.governorate=p_governorate)
 order by p.created_at desc,p.id limit 50 offset n) x;
 when 'products' then select jsonb_agg(to_jsonb(x)) into result from (select id,name,description,product_type,price_money,price_diamonds,allow_money,allow_diamonds,is_active,image_url from public.store_products where name ilike q order by created_at desc,id limit 50 offset n) x;
 when 'packages' then select jsonb_agg(to_jsonb(x)) into result from (select id,title,diamonds,user_price_iqd,agent_price_iqd,is_active,image_url from public.store_diamond_packages where title ilike q order by sort_order,id limit 50 offset n) x;
 when 'tasks' then select jsonb_agg(to_jsonb(x)) into result from (select id,title,description,reward_diamonds,repeat_kind,verification_type,is_active from public.store_tasks where title ilike q order by sort_order,id limit 50 offset n) x;
 when 'payments' then select jsonb_agg(to_jsonb(x)) into result from (select r.id,r.user_id,p.full_name,p.username,r.diamonds,r.amount_iqd,r.payment_reference,r.receipt_path,r.status,r.created_at from public.store_diamond_purchase_requests r join public.profiles p on p.id=r.user_id order by r.created_at desc,r.id limit 50 offset n) x;
 when 'rooms' then select jsonb_agg(to_jsonb(x)) into result from (select r.id,r.title,r.owner_id,p.full_name,r.is_active,r.created_at,r.capacity,(select count(*) from public.student_voice_room_members m where m.room_id=r.id) members from public.student_voice_rooms r left join public.profiles p on p.id=r.owner_id where r.title ilike q order by r.is_active desc,r.created_at desc,r.id limit 50 offset n) x;
 when 'reports' then select jsonb_agg(to_jsonb(x)) into result from (
 select * from (select id,target_kind,target_id,reason,status,created_at from public.student_admin_v2_reports
 union all select id,'legacy_reel',reel_id::text,reason,'pending',created_at from public.reel_reports) r
 order by created_at desc,id limit 50 offset n) x;
 when 'errors' then select jsonb_agg(to_jsonb(x)) into result from (
 select id,area,error_code,version,created_at from public.student_admin_v2_errors
 union all select id,'Student AI',left(kind,100),'server',created_at from public.notifications where kind='admin_student_ai_error'
 order by created_at desc,id limit 50 offset n) x;
 when 'notifications' then select jsonb_build_array(jsonb_build_object('id','summary','old_count',count(*) filter(where created_at < date_trunc('day',now() at time zone 'Asia/Baghdad') at time zone 'Asia/Baghdad'),'total',count(*))) into result from public.notifications;
 else raise exception 'unknown_section';
 end case;
 return coalesce(result,'[]'::jsonb);
end $$;
revoke all on function public.student_admin_v2_list(text,text,text,text,int) from public,anon;
grant execute on function public.student_admin_v2_list(text,text,text,text,int) to authenticated;

-- Idempotent mutation: action and target are recorded atomically with the change.
create or replace function public.student_admin_v2_action(p_operation uuid,p_action text,p_target text,p_data jsonb)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare v_result jsonb:='{}'; v_id uuid; delta bigint; prior record; target_user uuid; report record; old_count bigint; state text; scope text:='admin'; v_title text;
begin
 perform student_admin_v2_private.assert_admin();
 if p_operation is null or p_data is null or p_data->>'confirm' is distinct from 'true' then raise exception 'confirmation_required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 select * into prior from student_admin_v2_private.audit where operation_id=p_operation;
 if found then
  if prior.actor_id<>auth.uid() or prior.action<>p_action or prior.target is distinct from p_target or prior.request_data is distinct from p_data then raise exception 'operation_conflict'; end if;
  return prior.result;
 end if;
 if p_action in ('ban','wallet','unlock','notify','approve_payment','reject_payment','delete_product','delete_package','delete_task','close_room','dismiss_report','remove_report','legacy_reel_remove','legacy_reel_dismiss','gift_verification','gift_frame','gift_badge') then v_id:=p_target::uuid; end if;
 case p_action
 when 'feature' then
  state:=p_data->>'availability';
  if state not in ('ACTIVE','HIDDEN','COMING_SOON','SCHEDULED') or length(coalesce(p_data->>'message',''))>500 or length(coalesce(p_data->>'name',''))>80 or length(coalesce(p_data->>'description',''))>300 then raise exception 'invalid_feature'; end if;
  -- Existing optimistic SQL validation and version check, atomically combined with labels.
  perform public.student_beta_feature_save_v1(p_target,state,coalesce(p_data->>'message',''),nullif(p_data->>'launch_at','')::timestamptz,(p_data->>'updated_at')::timestamptz);
  update public.student_beta_feature_controls_v1 set display_name=trim(coalesce(p_data->>'name','')),description=trim(coalesce(p_data->>'description','')),updated_at=clock_timestamp() where feature_key=p_target;
  scope:='features';
 when 'ban' then
  if v_id=auth.uid() or exists(select 1 from public.profiles where id=v_id and role='admin') then raise exception 'protected_admin'; end if;
  update auth.users set banned_until=case when (p_data->>'banned')::boolean then now()+interval '100 years' else null end where id=v_id;
  if not found then raise exception 'user_not_found'; end if;
  scope:='account:'||v_id::text;
 when 'wallet' then
  delta:=(p_data->>'delta')::bigint;
  if delta=0 or abs(delta)>1000000 or length(trim(coalesce(p_data->>'reason','')))<3 then raise exception 'invalid_wallet_adjustment'; end if;
  -- Use the actual balance consumed by store_get_wallet_summary, not the legacy parallel balance.
  if delta>0 then perform public.store_wallet_credit(v_id,delta,'admin_adjustment',p_data->>'reason','admin_v2',null,'admin-v2:'||p_operation::text);
  else perform public.store_wallet_debit(v_id,-delta,'admin_adjustment',p_data->>'reason','admin_v2',null,'admin-v2:'||p_operation::text); end if;
  scope:='account:'||v_id::text;
 when 'unlock' then
  update student_identity_private.identity_state set identity_locked_until=now()-interval '1 second' where user_id=v_id;
  if not found then raise exception 'identity_not_found'; end if;
  scope:='account:'||v_id::text;
 when 'notify' then
  if length(trim(coalesce(p_data->>'title',''))) not between 1 and 100 or length(trim(coalesce(p_data->>'body',''))) not between 1 and 500 then raise exception 'invalid_notification'; end if;
  insert into public.notifications(user_id,actor_id,title,body,type,kind,is_broadcast,is_read,audience,created_at) values(v_id,auth.uid(),p_data->>'title',p_data->>'body','admin_broadcast','admin_broadcast',false,false,'user',now());
  scope:='account:'||v_id::text;
 when 'broadcast' then perform public.student_admin_broadcast_v2(p_data->>'title',p_data->>'body',null);
 when 'gift_verification' then perform public.student_admin_gift_profile_cosmetic(v_id,'verification',p_data->>'value','هدية الإدارة',p_data->>'value'); scope:='account:'||v_id::text;
 when 'gift_frame' then perform public.student_admin_gift_profile_cosmetic(v_id,'frame',p_data->>'value','هدية الإدارة',null); scope:='account:'||v_id::text;
 when 'gift_badge' then perform public.student_admin_gift_profile_cosmetic(v_id,'custom_badge',p_data->>'icon',p_data->>'value',p_data->>'color'); scope:='account:'||v_id::text;
 when 'save_product' then
  v_id:=public.student_admin_store_product_upsert(nullif(p_target,'')::uuid,p_data->>'name',p_data->>'description',p_data->>'product_type',(p_data->>'price_money')::numeric,(p_data->>'price_diamonds')::int,(p_data->>'allow_money')::boolean,(p_data->>'allow_diamonds')::boolean,(p_data->>'active')::boolean);
  update public.store_products set image_url=nullif(p_data->>'image_url','') where id=v_id;scope:='store';
 when 'delete_product' then perform public.student_admin_store_product_delete(v_id);scope:='store';
 when 'save_package' then
  v_id:=public.student_admin_diamond_package_upsert(nullif(p_target,'')::uuid,p_data->>'title',(p_data->>'diamonds')::int,(p_data->>'user_price_iqd')::int,(p_data->>'agent_price_iqd')::int,(p_data->>'active')::boolean);
  update public.store_diamond_packages set image_url=nullif(p_data->>'image_url','') where id=v_id;scope:='store';
 when 'delete_package' then perform public.student_admin_diamond_package_delete(v_id);scope:='store';
 when 'save_task' then
  v_id:=public.student_admin_store_task_upsert(nullif(p_target,'')::uuid,p_data->>'title',p_data->>'description',(p_data->>'reward')::int,p_data->>'repeat_kind',p_data->>'verification_type',(p_data->>'active')::boolean);scope:='store';
 when 'delete_task' then perform public.student_admin_store_task_delete(v_id);scope:='store';
 when 'approve_payment','reject_payment' then
  select user_id into target_user from public.store_diamond_purchase_requests where id=v_id and status='pending' for update;
  if not found then raise exception 'payment_already_reviewed'; end if;
  perform public.admin_review_diamond_request(v_id,p_action='approve_payment'); scope:='account:'||target_user::text;
 when 'close_room' then
  update public.student_voice_rooms set is_active=false,updated_at=now() where id=v_id and is_active;
  if not found then raise exception 'room_not_active'; end if;
  -- Do not delete wallet/gift history. The media server requires a separately verified close operation.
  scope:='rooms';
 when 'legacy_reel_remove','legacy_reel_dismiss' then
  select * into report from public.reel_reports where id=v_id for update;
  if not found then raise exception 'report_not_pending';end if;
  if p_action='legacy_reel_remove' then
   update public.reels set moderation_status='rejected',visibility='private' where id=report.reel_id;
  end if;
  delete from public.reel_reports where id=v_id;
 when 'dismiss_report','remove_report' then
  select * into report from public.student_admin_v2_reports where id=v_id and status='pending' for update;
  if not found then raise exception 'report_not_pending'; end if;
  if p_action='remove_report' then
   case report.target_kind
    when 'post' then update public.posts set deleted_at=now() where id=report.target_id::uuid;
    when 'reel' then update public.reels set moderation_status='rejected',visibility='private' where id=report.target_id::bigint;
    when 'direct_message' then update public.chat_messages set deleted_at=now() where id=report.target_id::uuid;
    when 'room_message' then update public.student_social_room_messages set deleted_at=now() where id=report.target_id::uuid;
   end case;
  end if;
  update public.student_admin_v2_reports set status=case when p_action='remove_report' then 'removed' else 'dismissed' end,reviewed_at=now(),reviewed_by=auth.uid() where id=v_id;
 when 'clean_old_notifications' then
  -- Delete only before Baghdad's current day; never delete today's interactions or vocabulary.
  delete from public.notifications where created_at < date_trunc('day',now() at time zone 'Asia/Baghdad') at time zone 'Asia/Baghdad';
  get diagnostics old_count=row_count;v_result:=jsonb_build_object('removed',old_count);
 else raise exception 'unsupported_action';
 end case;
 perform student_admin_v2_private.bump('admin');
 if scope<>'admin' then perform student_admin_v2_private.bump(scope); end if;
 insert into student_admin_v2_private.audit(operation_id,actor_id,action,target,request_data,result) values(p_operation,auth.uid(),p_action,p_target,p_data,v_result);
 return v_result;
end $$;
revoke all on function public.student_admin_v2_action(uuid,text,text,jsonb) from public,anon;
grant execute on function public.student_admin_v2_action(uuid,text,text,jsonb) to authenticated;

-- Non-sensitive invalidation event only, never contents of messages, receipts or logs.
create or replace function student_admin_v2_private.store_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin perform student_admin_v2_private.bump('store');perform student_admin_v2_private.bump('admin');return null;end $$;
do $$ declare t text;begin
 foreach t in array array['store_products','store_tasks','store_diamond_packages'] loop
  execute format('drop trigger if exists student_admin_v2_store_changed on public.%I',t);
  execute format('create trigger student_admin_v2_store_changed after insert or update or delete on public.%I for each statement execute function student_admin_v2_private.store_changed()',t);
 end loop;
 if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_admin_v2_refresh') then
  alter publication supabase_realtime add table public.student_admin_v2_refresh;
 end if;
end $$;
-- User-visible lockout check (JWT revocation / media-server disconnection tested separately).
create or replace function public.student_account_allowed_beta() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.users where id=auth.uid() and (banned_until is null or banned_until<=now()))
$$;
revoke all on function public.student_account_allowed_beta() from public,anon;
grant execute on function public.student_account_allowed_beta() to authenticated;
-- Bounded telemetry: only area/version/error class, not raw messages, tokens, files or stack traces.
create or replace function public.student_admin_v2_log_error(p_area text,p_code text,p_version text) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'unauthorized'; end if;
 if (select count(*) from public.student_admin_v2_errors where user_id=auth.uid() and created_at>now()-interval '1 minute')>=10 then return;end if;
 insert into public.student_admin_v2_errors(user_id,area,error_code,version) values(auth.uid(),left(p_area,80),left(p_code,80),left(p_version,30));
 perform student_admin_v2_private.bump('admin');
end $$;
revoke all on function public.student_admin_v2_log_error(text,text,text) from public,anon;
grant execute on function public.student_admin_v2_log_error(text,text,text) to authenticated;
create or replace function public.student_admin_v2_report(p_kind text,p_target text,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); allowed boolean:=false;
begin
 if uid is null or length(trim(coalesce(p_reason,''))) not between 1 and 500 then raise exception 'invalid_report';end if;
 case p_kind
 when 'direct_message' then select exists(select 1 from public.chat_messages m where m.id=p_target::uuid and m.deleted_at is null and public.student_is_chat_member(m.conversation_id,uid)) into allowed;
 when 'room_message' then select exists(select 1 from public.student_social_room_messages m where m.id=p_target::uuid and m.deleted_at is null and public.student_is_social_room_member(m.room_id)) into allowed;
 when 'post' then select exists(select 1 from public.posts where id=p_target::uuid and deleted_at is null) into allowed;
 when 'reel' then select exists(select 1 from public.reels where id=p_target::bigint) into allowed;
 else raise exception 'invalid_report_kind';
 end case;
 if not allowed then raise exception 'report_target_not_available';end if;
 insert into public.student_admin_v2_reports(reporter_id,target_kind,target_id,reason) values(uid,p_kind,p_target,trim(p_reason))
 on conflict(reporter_id,target_kind,target_id) do nothing;
 perform student_admin_v2_private.bump('admin');
end $$;
revoke all on function public.student_admin_v2_report(text,text,text) from public,anon;
grant execute on function public.student_admin_v2_report(text,text,text) to authenticated;
commit;
