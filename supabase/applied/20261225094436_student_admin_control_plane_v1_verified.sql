
-- Student admin control plane v1: reviewed additive draft. No live execution.
-- Does not write, publish, or change any voice/study room table, RPC, or feature row.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create schema if not exists student_admin_private;
revoke all on schema student_admin_private from public,anon,authenticated;
create or replace function student_admin_private.is_admin() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select auth.uid() is not null and exists(
 select 1 from public.profiles p join public.admin_users a on a.user_id=p.id
 join auth.users u on u.id=p.id where p.id=auth.uid() and lower(p.role)='admin'
 and lower(a.role)='admin' and (u.banned_until is null or u.banned_until<=now()))
$$;
revoke all on function student_admin_private.is_admin() from public,anon,authenticated;
-- RLS event policy must call only a current-caller, no-argument check.
create or replace function public.student_is_dashboard_admin_v1() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select student_admin_private.is_admin()
$$;
revoke all on function public.student_is_dashboard_admin_v1() from public,anon;
grant execute on function public.student_is_dashboard_admin_v1() to authenticated;
create or replace function student_admin_private.require_admin() returns void
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not student_admin_private.is_admin() then raise exception 'admin_required' using errcode='42501';end if;
end $$;
revoke all on function student_admin_private.require_admin() from public,anon,authenticated;
create table if not exists student_admin_private.operations (
 operation_id uuid primary key, admin_id uuid not null references auth.users(id),
 request jsonb not null, response jsonb not null, created_at timestamptz not null default clock_timestamp()
);
alter table student_admin_private.operations enable row level security;
revoke all on student_admin_private.operations from public,anon,authenticated;
create table if not exists public.student_admin_client_events_v1(
 event_key text primary key,scope text not null check(scope in ('admin','store','tasks','account')),
 user_id uuid references auth.users(id) on delete cascade,
 updated_at timestamptz not null default clock_timestamp(),
 check((scope='account')=(user_id is not null)),
 check(event_key=case when scope='account' then 'account:'||user_id::text else scope end)
);
alter table public.student_admin_client_events_v1 enable row level security;
revoke all on public.student_admin_client_events_v1 from public,anon,authenticated;
grant select on public.student_admin_client_events_v1 to authenticated;
drop policy if exists admin_event_reader on public.student_admin_client_events_v1;
create policy admin_event_reader on public.student_admin_client_events_v1 for select to authenticated using(
 scope in ('store','tasks') or (scope='account' and user_id=(select auth.uid())) or
 (scope='admin' and (select public.student_is_dashboard_admin_v1()))
);
create or replace function student_admin_private.signal(p_scope text,p_user uuid default null) returns void
language plpgsql security definer set search_path=pg_catalog as $$
begin
 insert into public.student_admin_client_events_v1(event_key,scope,user_id,updated_at)
 values(case when p_scope='account' then 'account:'||p_user::text else p_scope end,p_scope,p_user,clock_timestamp())
 on conflict(event_key) do update set updated_at=excluded.updated_at;
end $$;
revoke all on function student_admin_private.signal(text,uuid) from public,anon,authenticated;
insert into public.student_admin_client_events_v1(event_key,scope) values('admin','admin'),('store','store'),('tasks','tasks') on conflict do nothing;
do $$begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime' and not puballtables)
 and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_admin_client_events_v1')
 then alter publication supabase_realtime add table public.student_admin_client_events_v1;end if;
end $$;
create or replace function student_admin_private.prior(p_operation uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare old student_admin_private.operations%rowtype;
begin
 perform student_admin_private.require_admin();
 if p_operation is null or p_request is null then raise exception 'operation_required';end if;
 perform pg_advisory_xact_lock(hashtextextended('student-admin-operation:'||p_operation::text,0));
 select * into old from student_admin_private.operations where operation_id=p_operation;
 if not found then return null;end if;
 if old.admin_id<>auth.uid() or old.request is distinct from p_request then raise exception 'operation_conflict';end if;
 return old.response;
end $$;
revoke all on function student_admin_private.prior(uuid,jsonb) from public,anon,authenticated;
create or replace function student_admin_private.finish(p_operation uuid,p_request jsonb,p_result jsonb,p_action text,p_target_type text,p_target_id text,p_details jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform student_admin_private.require_admin();
 insert into student_admin_private.operations(operation_id,admin_id,request,response)
 values(p_operation,auth.uid(),p_request,p_result);
 insert into public.student_admin_audit_log_v21(admin_id,action,target_type,target_id,details)
 values(auth.uid(),p_action,p_target_type,coalesce(p_target_id,''),coalesce(p_details,'{}'::jsonb)||jsonb_build_object('operation_id',p_operation));
 perform student_admin_private.signal('admin');
 return p_result;
end $$;
revoke all on function student_admin_private.finish(uuid,jsonb,jsonb,text,text,text,jsonb) from public,anon,authenticated;

-- Existing snapshot uses to_jsonb(control) and therefore includes the new fields.
alter table public.student_beta_feature_controls_v1 add column if not exists display_name text not null default '';
alter table public.student_beta_feature_controls_v1 add column if not exists description text not null default '';
alter table public.student_beta_feature_controls_v1 drop constraint if exists student_beta_feature_controls_v1_feature_key_check;
alter table public.student_beta_feature_controls_v1 add constraint student_beta_feature_controls_v1_feature_key_check check(feature_key in
('stories','reels','posts','chats','rooms','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds','dictionary'));
insert into public.student_beta_feature_controls_v1(feature_key,scope,availability,custom_message,display_name)
 values('dictionary','beta','ACTIVE','','القاموس') on conflict(feature_key) do nothing;
create or replace function public.student_admin_feature_save_v2(p_feature_key text,p_availability text,p_custom_message text,p_launch_at timestamptz,p_name text,p_description text,p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare saved public.student_beta_feature_controls_v1%rowtype; st text:=upper(trim(coalesce(p_availability,'')));
begin
 perform student_admin_private.require_admin();
 if p_feature_key not in ('stories','reels','posts','chats','store','diamonds','file_reader','speech','education','game_hub','guess_game','word_duel','context_run','listen_spell','guess_game_diamonds','dictionary') or p_feature_key is null then raise exception 'feature_not_editable';end if;
 if st not in ('ACTIVE','HIDDEN','COMING_SOON','SCHEDULED') or length(coalesce(p_custom_message,''))>500 or length(coalesce(p_name,''))>80 or length(coalesce(p_description,''))>500 then raise exception 'invalid_feature';end if;
 if (st='SCHEDULED' and (p_launch_at is null or p_launch_at<=statement_timestamp())) or (st<>'SCHEDULED' and p_launch_at is not null) then raise exception 'invalid_launch';end if;
 if p_expected_updated_at is null then raise exception 'refresh_required';end if;
 update public.student_beta_feature_controls_v1 set availability=st,custom_message=trim(coalesce(p_custom_message,'')),launch_at=p_launch_at,
 display_name=trim(coalesce(p_name,'')),description=trim(coalesce(p_description,'')),updated_at=clock_timestamp()
 where feature_key=p_feature_key and scope='beta' and updated_at=p_expected_updated_at returning * into saved;
 if not found then raise exception 'feature_changed_refresh_required' using errcode='40001';end if;
 insert into public.student_admin_audit_log_v21(admin_id,action,target_type,target_id,details)
 values(auth.uid(),'feature_save','feature',p_feature_key,jsonb_build_object('availability',st,'launch_at',p_launch_at));
 perform student_admin_private.signal('admin');
 return jsonb_build_object('server_now',statement_timestamp(),'control',to_jsonb(saved));
end $$;
revoke all on function public.student_admin_feature_save_v2(text,text,text,timestamptz,text,text,timestamptz) from public,anon;
grant execute on function public.student_admin_feature_save_v2(text,text,text,timestamptz,text,text,timestamptz) to authenticated;

create or replace function public.student_admin_account_status_v1() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare b timestamptz; lock_until timestamptz;
begin
 if auth.uid() is null then raise exception 'unauthorized' using errcode='42501';end if;
 select banned_until into b from auth.users where id=auth.uid();
 if not found then raise exception 'unauthorized' using errcode='42501';end if;
 select identity_locked_until into lock_until from student_identity_private.identity_state where user_id=auth.uid();
 return jsonb_build_object('banned',coalesce(b>statement_timestamp(),false),'banned_until',b,'identity_locked_until',lock_until);
end $$;
revoke all on function public.student_admin_account_status_v1() from public,anon;
grant execute on function public.student_admin_account_status_v1() to authenticated;

-- Serialize wallet updates. The two existing ledgers may disagree; never overwrite
-- an existing differing balance, invent a transfer, or silently clamp deductions.
create or replace function student_admin_private.wallet_change(p_user uuid,p_delta bigint,p_type text,p_reason text,p_ref_type text,p_ref uuid,p_idempotency text)
returns bigint language plpgsql security definer set search_path=pg_catalog as $$
declare w public.store_wallets%rowtype; old_legacy integer; new_balance bigint;
begin
 perform student_admin_private.require_admin();
 if p_user is null or p_delta is null or p_delta=0 or p_delta not between -1000000000 and 1000000000 then raise exception 'invalid_adjustment';end if;
 perform pg_advisory_xact_lock(hashtextextended('student-admin-wallet:'||p_user::text,0));
 select * into w from public.store_wallets where user_id=p_user for update;
 select balance into old_legacy from public.store_user_diamonds where user_id=p_user for update;
 if (w.user_id is null and coalesce(old_legacy,0)<>0)
 or (w.user_id is not null and old_legacy is not null and old_legacy<>w.available_balance) then raise exception 'wallet_reconciliation_required';end if;
 if coalesce(w.available_balance,0)+p_delta not between 0 and 2147483647 then raise exception 'invalid_or_insufficient_balance';end if;
 if p_delta>0 then
 new_balance:=public.store_wallet_credit(p_user,p_delta,p_type,p_reason,p_ref_type,p_ref,p_idempotency);
 else
 new_balance:=public.store_wallet_debit(p_user,-p_delta,p_type,p_reason,p_ref_type,p_ref,p_idempotency);
 end if;
 if new_balance not between 0 and 2147483647 then raise exception 'legacy_balance_overflow';end if;
 perform public.student_sync_legacy_diamond_balance(p_user,new_balance);
 return new_balance;
end $$;
revoke all on function student_admin_private.wallet_change(uuid,bigint,text,text,text,uuid,text) from public,anon,authenticated;

create or replace function public.student_admin_user_action_v1(p_user uuid,p_action text,p_reason text,p_operation uuid,p_delta bigint default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare req jsonb:=jsonb_build_object('action',p_action,'user',p_user,'reason',p_reason,'delta',p_delta);
 result jsonb; b timestamptz; lock_until timestamptz; balance bigint;
begin
 result:=student_admin_private.prior(p_operation,req); if result is not null then return result;end if;
 if p_user is null or p_action is null or p_action not in ('ban','unban','unlock','adjust') or length(trim(coalesce(p_reason,''))) not between 2 and 500 then raise exception 'invalid_user_action';end if;
 if not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=p_user) then raise exception 'user_not_found';end if;
 if p_action in ('ban','unban') then
 if p_user=auth.uid() or exists(select 1 from public.profiles where id=p_user and lower(role)='admin') or exists(select 1 from public.admin_users where user_id=p_user and lower(role)='admin') then raise exception 'protected_admin';end if;
 b:=case when p_action='ban' then statement_timestamp()+interval '100 years' else null end;
 update auth.users set banned_until=b where id=p_user;
 result:=jsonb_build_object('id',p_user,'action',p_action,'banned',p_action='ban','banned_until',b);
 elsif p_action='unlock' then
 -- A completed V2 profile must retain a valid timestamp to avoid onboarding lockout.
 update student_identity_private.identity_state set identity_locked_until=least(identity_locked_until,statement_timestamp())
 where user_id=p_user and identity_locked_until is not null returning identity_locked_until into lock_until;
 if not found then raise exception 'identity_not_locked';end if;
 result:=jsonb_build_object('id',p_user,'action',p_action,'identity_locked_until',lock_until);
 else
 balance:=student_admin_private.wallet_change(p_user,p_delta,'admin_adjustment',trim(p_reason),'admin_adjustment',p_operation,'dashboard-adjust:'||p_operation::text);
 result:=jsonb_build_object('id',p_user,'action',p_action,'balance',balance,'legacy_balance',balance);
 end if;
 perform student_admin_private.signal('account',p_user);
 return student_admin_private.finish(p_operation,req,result,'user_'||p_action,'user',p_user::text,jsonb_build_object('reason',trim(p_reason),'delta',p_delta));
end $$;
revoke all on function public.student_admin_user_action_v1(uuid,text,text,uuid,bigint) from public,anon;
grant execute on function public.student_admin_user_action_v1(uuid,text,text,uuid,bigint) to authenticated;

-- Preserve old purchase requests; private proof reference is optional for historic rows.
alter table public.store_diamond_packages add column if not exists image_url text;
alter table public.store_diamond_purchase_requests add column if not exists proof_path text;
create or replace function public.student_admin_review_recharge_v1(p_request_id uuid,p_approve boolean,p_operation uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare req jsonb:=jsonb_build_object('action','recharge_review','id',p_request_id,'approve',p_approve);
 result jsonb; r public.store_diamond_purchase_requests%rowtype; balance bigint;
begin
 result:=student_admin_private.prior(p_operation,req);if result is not null then return result;end if;
 if p_request_id is null or p_approve is null then raise exception 'invalid_review';end if;
 select * into r from public.store_diamond_purchase_requests where id=p_request_id for update;
 if not found then raise exception 'request_not_found';end if;
 if r.status<>'pending' then raise exception 'request_already_reviewed';end if;
 if p_approve then
 balance:=student_admin_private.wallet_change(r.user_id,r.diamonds,'diamond_purchase','اعتماد حوالة ألماس','diamond_request',r.id,'diamond-request:'||r.id::text);
 end if;
 update public.store_diamond_purchase_requests set status=case when p_approve then 'approved' else 'rejected' end,reviewed_by=auth.uid(),reviewed_at=clock_timestamp() where id=r.id;
 result:=jsonb_build_object('id',r.id,'status',case when p_approve then 'approved' else 'rejected' end,'balance',balance);
 perform student_admin_private.signal('account',r.user_id);
 return student_admin_private.finish(p_operation,req,result,'recharge_review','recharge',r.id::text,jsonb_build_object('approved',p_approve,'diamonds',r.diamonds));
end $$;
revoke all on function public.student_admin_review_recharge_v1(uuid,boolean,uuid) from public,anon;
grant execute on function public.student_admin_review_recharge_v1(uuid,boolean,uuid) to authenticated;

create or replace function student_admin_private.valid_catalog_image(p_url text) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select p_url is null or p_url='' or
 (length(p_url)<=1000 and p_url ~ '^https://mlcbixsyizsuxxfjwrym[.]supabase[.]co/storage/v1/object/public/store-media/[a-zA-Z0-9_./-]+$' and position('..' in p_url)=0)
$$;
revoke all on function student_admin_private.valid_catalog_image(text) from public,anon,authenticated;
create or replace function public.student_admin_catalog_save_v1(p_kind text,p_id uuid,p_data jsonb,p_operation uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare req jsonb:=jsonb_build_object('action','catalog_save','kind',p_kind,'id',p_id,'data',p_data);
 result jsonb; rid uuid; product public.store_products%rowtype; package public.store_diamond_packages%rowtype; task public.store_tasks%rowtype;
 v_title text; typ text; ver text; cond text; repeat_type text; reward int; target int; starts timestamptz; ends timestamptz;
begin
 result:=student_admin_private.prior(p_operation,req);if result is not null then return result;end if;
 if p_kind is null or p_kind not in ('product','package','task') or p_data is null or jsonb_typeof(p_data)<>'object' or length(p_data::text)>12000 then raise exception 'invalid_catalog_data';end if;
 if p_data?'image_url' and not student_admin_private.valid_catalog_image(nullif(trim(p_data->>'image_url'),'')) then raise exception 'invalid_catalog_image';end if;
 if p_kind='product' then
 if p_id is not null then select * into product from public.store_products where id=p_id for update;if not found then raise exception 'product_not_found';end if;end if;
 v_title:=trim(coalesce(p_data->>'name',product.name,'')); typ:=coalesce(p_data->>'product_type',product.product_type,'physical');
 if length(v_title) not between 1 and 120 or (p_id is null and typ not in ('physical','digital')) or (p_id is not null and typ is distinct from product.product_type) then raise exception 'invalid_product';end if;
 if (p_data?'price_money' and (p_data->>'price_money')::numeric not between 0 and 1000000000) or (p_data?'price_diamonds' and (p_data->>'price_diamonds')::int not between 0 and 1000000000) then raise exception 'invalid_product_price';end if;
 if not coalesce((p_data->>'allow_money')::boolean,product.allow_money,true) and not coalesce((p_data->>'allow_diamonds')::boolean,product.allow_diamonds,false) then raise exception 'payment_method_required';end if;
 if p_id is null then
 insert into public.store_products(name,description,image_url,product_type,price_money,price_diamonds,currency,allow_money,allow_diamonds,stock,sort_order,is_active,created_by)
 values(v_title,left(coalesce(p_data->>'description',''),3000),nullif(trim(p_data->>'image_url'),''),typ,coalesce((p_data->>'price_money')::numeric,0),coalesce((p_data->>'price_diamonds')::int,0),'IQD',
 coalesce((p_data->>'allow_money')::boolean,true),coalesce((p_data->>'allow_diamonds')::boolean,false),(p_data->>'stock')::int,coalesce((p_data->>'sort_order')::int,0),coalesce((p_data->>'is_active')::boolean,true),auth.uid()) returning id into rid;
 else
 update public.store_products set name=v_title,description=left(coalesce(p_data->>'description',product.description,''),3000),
 image_url=case when p_data?'image_url' then nullif(trim(p_data->>'image_url'),'') else product.image_url end,
 price_money=coalesce((p_data->>'price_money')::numeric,product.price_money),price_diamonds=coalesce((p_data->>'price_diamonds')::int,product.price_diamonds),
 allow_money=coalesce((p_data->>'allow_money')::boolean,product.allow_money),allow_diamonds=coalesce((p_data->>'allow_diamonds')::boolean,product.allow_diamonds),
 stock=case when p_data?'stock' then (p_data->>'stock')::int else product.stock end,sort_order=coalesce((p_data->>'sort_order')::int,product.sort_order),is_active=coalesce((p_data->>'is_active')::boolean,product.is_active),updated_at=clock_timestamp()
 where id=p_id returning id into rid;
 end if;
 elsif p_kind='package' then
 if p_id is not null then select * into package from public.store_diamond_packages where id=p_id for update;if not found then raise exception 'package_not_found';end if;end if;
 v_title:=trim(coalesce(p_data->>'title',package.title,''));reward:=coalesce((p_data->>'diamonds')::int,package.diamonds,0);
 if length(v_title) not between 1 and 120 or reward not between 1 and 1000000000
 or coalesce((p_data->>'user_price_iqd')::int,package.user_price_iqd,0) not between 1 and 1000000000
 or coalesce((p_data->>'agent_price_iqd')::int,package.agent_price_iqd,0) not between 1 and coalesce((p_data->>'user_price_iqd')::int,package.user_price_iqd,0) then raise exception 'invalid_package';end if;
 if p_id is null then
 insert into public.store_diamond_packages(title,diamonds,user_price_iqd,agent_price_iqd,sort_order,is_active,image_url)
 values(v_title,reward,(p_data->>'user_price_iqd')::int,(p_data->>'agent_price_iqd')::int,coalesce((p_data->>'sort_order')::int,0),coalesce((p_data->>'is_active')::boolean,true),nullif(trim(p_data->>'image_url'),'')) returning id into rid;
 else
 update public.store_diamond_packages set title=v_title,diamonds=reward,user_price_iqd=coalesce((p_data->>'user_price_iqd')::int,package.user_price_iqd),agent_price_iqd=coalesce((p_data->>'agent_price_iqd')::int,package.agent_price_iqd),
 sort_order=coalesce((p_data->>'sort_order')::int,package.sort_order),is_active=coalesce((p_data->>'is_active')::boolean,package.is_active),image_url=case when p_data?'image_url' then nullif(trim(p_data->>'image_url'),'') else package.image_url end,updated_at=clock_timestamp()
 where id=p_id returning id into rid;
 end if;
 else
 if p_id is not null then select * into task from public.store_tasks where id=p_id for update;if not found then raise exception 'task_not_found';end if;end if;
 v_title:=trim(coalesce(p_data->>'title',task.title,'')); reward:=coalesce((p_data->>'reward_diamonds')::int,task.reward_diamonds,0);
 repeat_type:=coalesce(p_data->>'repeat_kind',task.repeat_kind,'daily');ver:=coalesce(p_data->>'verification_type',task.verification_type,'daily_visit');
 cond:=case when p_data?'condition_type' then nullif(p_data->>'condition_type','') else task.condition_type end;
 target:=coalesce((p_data->>'target_count')::int,task.target_count,1);
 starts:=case when p_data?'starts_at' then nullif(p_data->>'starts_at','')::timestamptz else task.starts_at end;
 ends:=case when p_data?'ends_at' then nullif(p_data->>'ends_at','')::timestamptz else task.ends_at end;
 if length(v_title) not between 1 and 120 or reward not between 1 and 10000 or target not between 1 and 100000 or repeat_type not in ('daily','once') or ver not in ('daily_visit','system') or (starts is not null and ends is not null and ends<=starts) then raise exception 'invalid_task';end if;
 if (ver='daily_visit' and (cond is not null or target<>1)) or (ver='system' and (cond is null or cond not in ('english_open_daily','english_open_challenge','english_vocabulary','english_grammar','english_mcq_answered','english_mcq_correct','english_level_reached','english_daily_complete'))) then raise exception 'unsupported_task_condition';end if;
 if p_id is null then
 insert into public.store_tasks(title,description,reward_diamonds,repeat_kind,verification_type,condition_type,target_count,starts_at,ends_at,sort_order,is_active,created_by)
 values(v_title,left(coalesce(p_data->>'description',''),3000),reward,repeat_type,ver,cond,target,starts,ends,coalesce((p_data->>'sort_order')::int,0),coalesce((p_data->>'is_active')::boolean,true),auth.uid()) returning id into rid;
 else
 update public.store_tasks set title=v_title,description=left(coalesce(p_data->>'description',task.description,''),3000),reward_diamonds=reward,repeat_kind=repeat_type,verification_type=ver,condition_type=cond,target_count=target,starts_at=starts,ends_at=ends,sort_order=coalesce((p_data->>'sort_order')::int,task.sort_order),is_active=coalesce((p_data->>'is_active')::boolean,task.is_active),updated_at=clock_timestamp() where id=p_id returning id into rid;
 end if;
 end if;
 result:=jsonb_build_object('id',rid,'kind',p_kind);
 perform student_admin_private.signal(case when p_kind='task' then 'tasks' else 'store' end);
 return student_admin_private.finish(p_operation,req,result,'catalog_save',p_kind,rid::text,'{}'::jsonb);
end $$;
revoke all on function public.student_admin_catalog_save_v1(text,uuid,jsonb,uuid) from public,anon;
grant execute on function public.student_admin_catalog_save_v1(text,uuid,jsonb,uuid) to authenticated;
create or replace function public.student_admin_catalog_archive_v1(p_kind text,p_id uuid,p_operation uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare req jsonb:=jsonb_build_object('action','catalog_archive','kind',p_kind,'id',p_id);
 result jsonb;
begin
 result:=student_admin_private.prior(p_operation,req);if result is not null then return result;end if;
 case p_kind
 when 'product' then update public.store_products set is_active=false,updated_at=clock_timestamp() where id=p_id;
 when 'package' then update public.store_diamond_packages set is_active=false,updated_at=clock_timestamp() where id=p_id;
 when 'task' then update public.store_tasks set is_active=false,updated_at=clock_timestamp() where id=p_id;
 else raise exception 'invalid_catalog_kind';end case;
 if not found then raise exception 'catalog_item_not_found';end if;
 perform student_admin_private.signal(case when p_kind='task' then 'tasks' else 'store' end);
 return student_admin_private.finish(p_operation,req,jsonb_build_object('id',p_id,'archived',true),'catalog_archive',p_kind,p_id::text,'{}'::jsonb);
end $$;
revoke all on function public.student_admin_catalog_archive_v1(text,uuid,uuid) from public,anon;
grant execute on function public.student_admin_catalog_archive_v1(text,uuid,uuid) to authenticated;

-- Actual proof upload is private and bound to the caller's pending request.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('student-recharge-proof-v1','student-recharge-proof-v1',false,5242880,array['image/jpeg','image/png','image/webp'])
 on conflict(id) do nothing;
create or replace function public.student_recharge_proof_acl_v1(p_path text,p_write boolean)
returns boolean language plpgsql stable security definer set search_path=pg_catalog as $$
declare parts text[];uid uuid:=auth.uid();rid uuid;
begin
 if uid is null or p_path is null or p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|jpeg|png|webp)$' then return false;end if;
 parts:=string_to_array(p_path,'/');rid:=parts[2]::uuid;
 if p_write then
 return public.student_beta_chat_account_allowed() and parts[1]=uid::text and exists(select 1 from public.store_diamond_purchase_requests r where id=rid and user_id=uid and status='pending');
 end if;
 return exists(select 1 from public.store_diamond_purchase_requests r where id=rid and
 ((r.user_id=uid and parts[1]=uid::text) or (student_admin_private.is_admin() and r.proof_path=p_path)));
exception when invalid_text_representation then return false;
end $$;
revoke all on function public.student_recharge_proof_acl_v1(text,boolean) from public,anon;
grant execute on function public.student_recharge_proof_acl_v1(text,boolean) to authenticated;
drop policy if exists student_recharge_proof_insert on storage.objects;
create policy student_recharge_proof_insert on storage.objects for insert to authenticated with check(bucket_id='student-recharge-proof-v1' and owner_id=auth.uid()::text and public.student_recharge_proof_acl_v1(name,true));
drop policy if exists student_recharge_proof_select on storage.objects;
create policy student_recharge_proof_select on storage.objects for select to authenticated using(bucket_id='student-recharge-proof-v1' and public.student_recharge_proof_acl_v1(name,false));
drop policy if exists student_recharge_proof_insert_guard on storage.objects;
create policy student_recharge_proof_insert_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'student-recharge-proof-v1' or (owner_id=auth.uid()::text and public.student_recharge_proof_acl_v1(name,true)));
drop policy if exists student_recharge_proof_read_guard on storage.objects;
create policy student_recharge_proof_read_guard on storage.objects as restrictive for select to authenticated using(bucket_id<>'student-recharge-proof-v1' or public.student_recharge_proof_acl_v1(name,false));
drop policy if exists student_recharge_proof_no_update on storage.objects;
create policy student_recharge_proof_no_update on storage.objects as restrictive for update to authenticated using(bucket_id<>'student-recharge-proof-v1') with check(bucket_id<>'student-recharge-proof-v1');

create or replace function public.student_recharge_proof_delete_allowed_v1(p_path text)
returns boolean language plpgsql volatile security definer set search_path=pg_catalog as $$
declare parts text[]; attached text;
begin
 if auth.uid() is null or p_path is null or p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|jpeg|png|webp)$' then return false;end if;
 parts:=string_to_array(p_path,'/');
 if parts[1]<>auth.uid()::text then return false;end if;
 select proof_path into attached from public.store_diamond_purchase_requests where id=parts[2]::uuid and user_id=auth.uid() for share;
 return found and attached is distinct from p_path;
exception when invalid_text_representation then return false;
end $$;
revoke all on function public.student_recharge_proof_delete_allowed_v1(text) from public,anon;
grant execute on function public.student_recharge_proof_delete_allowed_v1(text) to authenticated;
drop policy if exists student_recharge_proof_no_delete on storage.objects;
drop policy if exists student_recharge_proof_delete on storage.objects;
create policy student_recharge_proof_delete on storage.objects for delete to authenticated using(bucket_id='student-recharge-proof-v1' and owner_id=auth.uid()::text and public.student_recharge_proof_delete_allowed_v1(name));
create policy student_recharge_proof_no_delete on storage.objects as restrictive for delete to authenticated using(bucket_id<>'student-recharge-proof-v1' or (owner_id=auth.uid()::text and public.student_recharge_proof_delete_allowed_v1(name)));

drop policy if exists student_recharge_proof_no_anon on storage.objects;
create policy student_recharge_proof_no_anon on storage.objects as restrictive for all to anon using(bucket_id<>'student-recharge-proof-v1') with check(bucket_id<>'student-recharge-proof-v1');
create or replace function public.student_attach_recharge_proof_v1(p_request_id uuid,p_object_path text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare r public.store_diamond_purchase_requests%rowtype; data jsonb; owner text;
begin
 if not public.student_recharge_proof_acl_v1(p_object_path,true) or split_part(p_object_path,'/',2)<>p_request_id::text then raise exception 'proof_denied' using errcode='42501';end if;
 select * into r from public.store_diamond_purchase_requests where id=p_request_id and user_id=auth.uid() and status='pending' for update;
 if not found then raise exception 'request_not_pending';end if;
 if r.proof_path is not null and r.proof_path<>p_object_path then raise exception 'proof_already_attached';end if;
 select metadata,owner_id into data,owner from storage.objects where bucket_id='student-recharge-proof-v1' and name=p_object_path;
 if owner is distinct from auth.uid()::text or data is null or coalesce(data->>'size','') !~ '^[0-9]{1,7}$' or (data->>'size')::bigint not between 1 and 5242880 or lower(coalesce(data->>'mimetype','')) not in ('image/jpeg','image/png','image/webp') then raise exception 'invalid_proof_object';end if;
 update public.store_diamond_purchase_requests set proof_path=p_object_path where id=p_request_id;
 perform student_admin_private.signal('admin');
end $$;
revoke all on function public.student_attach_recharge_proof_v1(uuid,text) from public,anon;
grant execute on function public.student_attach_recharge_proof_v1(uuid,text) to authenticated;

create table if not exists student_admin_private.content_reports (
 id uuid primary key default gen_random_uuid(),reporter_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('post','reel','direct_message','group_message')),target_id text not null,
 reason text not null check(length(reason) between 2 and 500),created_at timestamptz not null default clock_timestamp(),
 unique(reporter_id,kind,target_id)
);
alter table student_admin_private.content_reports enable row level security;
revoke all on student_admin_private.content_reports from public,anon,authenticated;
create table if not exists student_admin_private.report_decisions(
 kind text not null,report_id uuid not null,status text not null check(status in ('closed','removed')),
 admin_id uuid not null references auth.users(id),reason text not null,reviewed_at timestamptz not null default clock_timestamp(),
 primary key(kind,report_id)
);
alter table student_admin_private.report_decisions enable row level security;
revoke all on student_admin_private.report_decisions from public,anon,authenticated;
create or replace function public.student_report_content_v1(p_kind text,p_target_id text,p_reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare rid uuid; visible boolean:=false; normalized text;
begin
 if not public.student_beta_chat_account_allowed() or p_kind is null or p_target_id is null or length(trim(coalesce(p_reason,''))) not between 2 and 500 then raise exception 'invalid_report';end if;
 if p_kind='reel' then
 normalized:=(p_target_id::bigint)::text;
 select exists(select 1 from public.reels r where r.id=normalized::bigint and r.moderation_status='approved' and public.student_can_view_owner_content_v27(r.user_id)
 and (r.visibility='public' or r.user_id=auth.uid() or (r.visibility='followers' and exists(select 1 from public.follows f where f.follower_id=auth.uid() and f.following_id=r.user_id)))) into visible;
 else
 normalized:=(p_target_id::uuid)::text;
 if p_kind='post' then select exists(select 1 from public.posts p where p.id=normalized::uuid and p.deleted_at is null and p.moderation_status='approved' and public.student_can_view_owner_content_v27(p.user_id)) into visible;
 elsif p_kind='direct_message' then select exists(select 1 from public.chat_messages m where m.id=normalized::uuid and m.deleted_at is null and student_chat_private.member_of_thread(m.conversation_id)) into visible;
 elsif p_kind='group_message' then select exists(select 1 from public.student_social_room_messages m where m.id=normalized::uuid and m.deleted_at is null and public.student_is_social_room_member(m.room_id)) into visible;
 end if;
 end if;
 if not visible then raise exception 'report_target_unavailable' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('student-content-report:'||auth.uid()::text,0));
 select id into rid from student_admin_private.content_reports where reporter_id=auth.uid() and kind=p_kind and target_id=normalized;
 if found then return rid;end if;
 if (select count(*) from student_admin_private.content_reports where reporter_id=auth.uid() and created_at>statement_timestamp()-interval '1 hour')>=10 then raise exception 'report_rate_limit';end if;
 insert into student_admin_private.content_reports(reporter_id,kind,target_id,reason) values(auth.uid(),p_kind,normalized,trim(p_reason)) returning id into rid;
 perform student_admin_private.signal('admin');
 return rid;
exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'invalid_target_id';
end $$;
revoke all on function public.student_report_content_v1(text,text,text) from public,anon;
grant execute on function public.student_report_content_v1(text,text,text) to authenticated;

create or replace function public.student_admin_moderate_v1(p_report_id uuid,p_action text,p_reason text,p_operation uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare req jsonb:=jsonb_build_object('action','moderate','report_id',p_report_id,'decision',p_action,'reason',p_reason);
 result jsonb; cnt int; k text; target text; source_kind text; status_value text;
begin
 result:=student_admin_private.prior(p_operation,req);if result is not null then return result;end if;
 if p_report_id is null or p_action is null or p_action not in ('close','remove') or length(trim(coalesce(p_reason,''))) not between 2 and 500 then raise exception 'invalid_moderation';end if;
 perform pg_advisory_xact_lock(hashtextextended('student-report-decision:'||p_report_id::text,0));
 select count(*) into cnt from (
 select id from student_admin_private.content_reports where id=p_report_id union all
 select id from public.student_user_reports where id=p_report_id union all
 select id from public.reel_reports where id=p_report_id) q;
 if cnt<>1 then raise exception 'report_missing_or_ambiguous';end if;
 select kind,target_id into k,target from student_admin_private.content_reports where id=p_report_id;
 if found then source_kind:='content';
 else select 'user',reported_user_id::text into k,target from public.student_user_reports where id=p_report_id;
 if found then source_kind:='user';else select 'reel',reel_id::text into k,target from public.reel_reports where id=p_report_id;source_kind:='legacy_reel';end if;end if;
 if exists(select 1 from student_admin_private.report_decisions where kind=source_kind and report_id=p_report_id) then raise exception 'report_already_reviewed';end if;
 if p_action='remove' then
 if k='user' then raise exception 'user_report_requires_separate_action';end if;
 -- Remove from feeds and redact message payload, retain thread/report audit.
 case k
 when 'post' then update public.posts set deleted_at=clock_timestamp(),moderation_status='rejected' where id=target::uuid;
 when 'reel' then update public.reels set moderation_status='rejected',visibility='private',updated_at=clock_timestamp() where id=target::bigint;
 when 'direct_message' then update public.chat_messages set body='',media_url=null,file_name=null,file_size=null,deleted_at=clock_timestamp() where id=target::uuid;
 when 'group_message' then update public.student_social_room_messages set body='',media_url=null,file_name=null,file_size=null,deleted_at=clock_timestamp() where id=target::uuid;
 else raise exception 'invalid_report_kind';end case;
 end if;
 status_value:=case when p_action='remove' then 'removed' else 'closed' end;
 insert into student_admin_private.report_decisions(kind,report_id,status,admin_id,reason) values(source_kind,p_report_id,status_value,auth.uid(),trim(p_reason));
 if source_kind='user' then update public.student_user_reports set status='closed',reviewed_by=auth.uid(),reviewed_at=clock_timestamp() where id=p_report_id;end if;
 result:=jsonb_build_object('id',p_report_id,'status',status_value);
 return student_admin_private.finish(p_operation,req,result,'moderate_'||p_action,k,target,jsonb_build_object('report_id',p_report_id,'reason',trim(p_reason)));
end $$;
revoke all on function public.student_admin_moderate_v1(uuid,text,text,uuid) from public,anon;
grant execute on function public.student_admin_moderate_v1(uuid,text,text,uuid) to authenticated;

create table if not exists student_admin_private.client_errors(
 id uuid primary key default gen_random_uuid(),user_id uuid references auth.users(id) on delete set null,
 code text not null,component text not null,app_version text not null,created_at timestamptz not null default clock_timestamp()
);
create index if not exists admin_client_error_user_time_idx on student_admin_private.client_errors(user_id,created_at desc);
alter table student_admin_private.client_errors enable row level security;
revoke all on student_admin_private.client_errors from public,anon,authenticated;
create or replace function public.student_report_client_error_v1(p_code text,p_component text,p_app_version text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not public.student_beta_chat_account_allowed() or p_code is null or p_component is null or p_app_version is null
 or p_code not in ('ACCOUNT_STATUS_FAILED','FEATURE_SNAPSHOT_FAILED','STORE_REFRESH_FAILED','TASKS_REFRESH_FAILED','REPORT_SUBMIT_FAILED','RECEIPT_UPLOAD_FAILED','CHAT_LOAD_FAILED','DUEL_LOAD_FAILED','APP_START_FAILED')
 or p_component not in ('account','feature','store','tasks','report','receipt','chat','duel','app')
 or p_app_version !~ '^[0-9]{1,6}([.][0-9]{1,6}){0,3}(-[a-zA-Z0-9.-]{1,12})?$' or length(p_app_version)>32 then raise exception 'invalid_error_event';end if;
 perform pg_advisory_xact_lock(hashtextextended('student-client-error:'||auth.uid()::text,0));
 if (select count(*) from student_admin_private.client_errors where user_id=auth.uid() and created_at>now()-interval '1 minute')>=5 then return;end if;
 insert into student_admin_private.client_errors(user_id,code,component,app_version) values(auth.uid(),p_code,p_component,p_app_version);
 perform student_admin_private.signal('admin');
end $$;
revoke all on function public.student_report_client_error_v1(text,text,text) from public,anon;
grant execute on function public.student_report_client_error_v1(text,text,text) to authenticated;

create or replace function public.student_admin_send_notice_v1(p_user uuid,p_title text,p_body text,p_operation uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare req jsonb:=jsonb_build_object('action','notice','user',p_user,'title',p_title,'body',p_body);
 result jsonb; rid uuid;
begin
 result:=student_admin_private.prior(p_operation,req);if result is not null then return result;end if;
 if length(trim(coalesce(p_title,''))) not between 1 and 100 or length(trim(coalesce(p_body,''))) not between 1 and 500 then raise exception 'invalid_notice';end if;
 if p_user is not null and not exists(select 1 from auth.users where id=p_user) then raise exception 'user_not_found';end if;
 insert into public.notifications(user_id,actor_id,type,kind,title,body,audience,is_broadcast,is_read,metadata,created_at)
 values(p_user,auth.uid(),'admin_broadcast','admin_broadcast',trim(p_title),trim(p_body),'all',p_user is null,false,jsonb_build_object('published_by',auth.uid(),'actor_name',coalesce((select coalesce(nullif(full_name,''),nullif(username,'')) from public.profiles where id=auth.uid()),''),'action_type','admin_notice'),clock_timestamp()) returning id into rid;
 return student_admin_private.finish(p_operation,req,jsonb_build_object('id',rid),'notice_send','notification',rid::text,jsonb_build_object('recipient',p_user));
end $$;
revoke all on function public.student_admin_send_notice_v1(uuid,text,text,uuid) from public,anon;
grant execute on function public.student_admin_send_notice_v1(uuid,text,text,uuid) to authenticated;

create or replace function public.student_admin_cleanup_retired_v1(p_before timestamptz,p_confirm boolean,p_operation uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare req jsonb:=jsonb_build_object('action','cleanup_retired','before',p_before);result jsonb;n integer;
begin
 perform student_admin_private.require_admin();
 if p_before is null or p_before>statement_timestamp() or p_confirm is null then raise exception 'invalid_cleanup_cutoff';end if;
 if not p_confirm then
 select count(*)::integer into n from public.notifications where created_at<p_before and actor_id is null
 and lower(coalesce(nullif(kind,''),type,'')) in ('daily_learning','daily_learning_refresh','app_update','app_update_push')
 and public.student_is_retired_static_notification_beta(coalesce(nullif(kind,''),type),metadata,title,body,link,actor_id);
 return jsonb_build_object('matched',n,'deleted',0);
 end if;
 result:=student_admin_private.prior(p_operation,req);if result is not null then return result;end if;
 delete from public.notifications where created_at<p_before and actor_id is null
 and lower(coalesce(nullif(kind,''),type,'')) in ('daily_learning','daily_learning_refresh','app_update','app_update_push')
 and public.student_is_retired_static_notification_beta(coalesce(nullif(kind,''),type),metadata,title,body,link,actor_id);
 get diagnostics n=row_count;
 return student_admin_private.finish(p_operation,req,jsonb_build_object('matched',n,'deleted',n),'cleanup_retired','notification','',jsonb_build_object('deleted',n,'before',p_before));
end $$;
revoke all on function public.student_admin_cleanup_retired_v1(timestamptz,boolean,uuid) from public,anon;
grant execute on function public.student_admin_cleanup_retired_v1(timestamptz,boolean,uuid) to authenticated;

create or replace function public.student_admin_dashboard_v1(p_section text,p_query text default '',p_limit integer default 100,p_offset integer default 0,p_role text default null,p_governorate text default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare q text:=lower(trim(coalesce(p_query,''))); lim int:=least(200,greatest(1,coalesce(p_limit,100))); off int:=greatest(0,coalesce(p_offset,0)); result jsonb;
begin
 perform student_admin_private.require_admin();
 if length(q)>200 or off>100000 then raise exception 'invalid_page';end if;
 case p_section
 when 'users' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from (
 select p.id,p.username,p.full_name,p.role,p.governorate,p.created_at,p.is_verified,p.avatar_url,
 coalesce(u.banned_until>statement_timestamp(),false) banned,u.banned_until,i.identity_locked_until,
 w.available_balance balance,d.balance legacy_balance,
 ((w.user_id is not null and d.user_id is not null and w.available_balance<>d.balance) or (w.user_id is null and coalesce(d.balance,0)<>0)) wallet_mismatch
 from public.profiles p join auth.users u on u.id=p.id left join student_identity_private.identity_state i on i.user_id=p.id
 left join public.store_wallets w on w.user_id=p.id left join public.store_user_diamonds d on d.user_id=p.id
 where (q='' or position(q in lower(coalesce(p.username,'')||' '||coalesce(p.full_name,'')))>0)
 and (p_role is null or p_role='' or lower(p.role)=lower(p_role)) and (p_governorate is null or p_governorate='' or p.governorate=p_governorate)
 order by p.created_at desc,p.id limit lim offset off) x;
 when 'products' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from(select p.* from public.store_products p where q='' or position(q in lower(p.name))>0 order by p.sort_order,p.id limit lim offset off)x;
 when 'packages' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from(select p.* from public.store_diamond_packages p where q='' or position(q in lower(p.title))>0 order by p.sort_order,p.id limit lim offset off)x;
 when 'tasks' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from(select t.* from public.store_tasks t where q='' or position(q in lower(t.title))>0 order by t.sort_order,t.id limit lim offset off)x;
 when 'recharge' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from(
 select r.id,r.user_id,r.package_id,r.diamonds,r.amount_iqd,r.payment_reference,r.proof_path,r.status,r.reviewed_at,r.created_at,p.username,p.full_name
 from public.store_diamond_purchase_requests r left join public.profiles p on p.id=r.user_id
 where q='' or position(q in lower(coalesce(p.username,'')||' '||coalesce(p.full_name,'')||' '||r.status))>0
 order by (r.status='pending') desc,r.created_at desc,r.id limit lim offset off)x;
 when 'reports' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from(
 select * from (
 select r.id,'user'::text kind,r.reported_user_id::text target_id,r.reporter_id,r.reason,coalesce(d.status,r.status) status,r.created_at,coalesce(d.reviewed_at,r.reviewed_at) reviewed_at,null::text content_excerpt
 from public.student_user_reports r left join student_admin_private.report_decisions d on d.kind='user' and d.report_id=r.id
 union all
 select r.id,'reel',r.reel_id::text,r.user_id,r.reason,coalesce(d.status,'open'),r.created_at,d.reviewed_at,left(v.caption,500)
 from public.reel_reports r left join public.reels v on v.id=r.reel_id left join student_admin_private.report_decisions d on d.kind='legacy_reel' and d.report_id=r.id
 union all
 select r.id,r.kind,r.target_id,r.reporter_id,r.reason,coalesce(d.status,'open'),r.created_at,d.reviewed_at,
 case r.kind when 'post' then (select left(p.content,500) from public.posts p where p.id::text=r.target_id)
 when 'reel' then (select left(v.caption,500) from public.reels v where v.id::text=r.target_id)
 when 'direct_message' then (select left(m.body,500) from public.chat_messages m where m.id::text=r.target_id)
 when 'group_message' then (select left(m.body,500) from public.student_social_room_messages m where m.id::text=r.target_id) end
 from student_admin_private.content_reports r left join student_admin_private.report_decisions d on d.kind='content' and d.report_id=r.id
 ) all_reports where q='' or position(q in lower(kind||' '||status||' '||coalesce(reason,'')))>0
 order by (status='open') desc,created_at desc,id limit lim offset off)x;
 when 'errors' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from(select e.id,e.code,e.component,e.app_version,e.created_at,e.user_id from student_admin_private.client_errors e where q='' or position(q in lower(e.code||' '||e.component||' '||e.app_version))>0 order by e.created_at desc,e.id limit lim offset off)x;
 when 'audit' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from(select a.* from public.student_admin_audit_log_v21 a where q='' or position(q in lower(a.action||' '||coalesce(a.target_type,'')||' '||coalesce(a.target_id,'')))>0 order by a.created_at desc,a.id limit lim offset off)x;
 else raise exception 'unknown_dashboard_section';
 end case;
 return result;
end $$;
revoke all on function public.student_admin_dashboard_v1(text,text,integer,integer,text,text) from public,anon;
grant execute on function public.student_admin_dashboard_v1(text,text,integer,integer,text,text) to authenticated;

-- One minimal invalidation row, no table contents or PII in realtime event payload.
-- Old catalog clients and incoming reports/recharge requests signal this same event.
create or replace function student_admin_private.signal_changed_table() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if tg_table_name='store_tasks' then perform student_admin_private.signal('tasks');
 elsif tg_table_name in ('store_products','store_diamond_packages') then perform student_admin_private.signal('store');
 end if;
 perform student_admin_private.signal('admin');
 return null;
end $$;
revoke all on function student_admin_private.signal_changed_table() from public,anon,authenticated;
drop trigger if exists admin_dashboard_store_products_event on public.store_products;
create trigger admin_dashboard_store_products_event after insert or update or delete on public.store_products for each statement execute function student_admin_private.signal_changed_table();
drop trigger if exists admin_dashboard_store_packages_event on public.store_diamond_packages;
create trigger admin_dashboard_store_packages_event after insert or update or delete on public.store_diamond_packages for each statement execute function student_admin_private.signal_changed_table();
drop trigger if exists admin_dashboard_store_tasks_event on public.store_tasks;
create trigger admin_dashboard_store_tasks_event after insert or update or delete on public.store_tasks for each statement execute function student_admin_private.signal_changed_table();
drop trigger if exists admin_dashboard_recharge_event on public.store_diamond_purchase_requests;
create trigger admin_dashboard_recharge_event after insert or update on public.store_diamond_purchase_requests for each statement execute function student_admin_private.signal_changed_table();
drop trigger if exists admin_dashboard_user_report_event on public.student_user_reports;
create trigger admin_dashboard_user_report_event after insert or update on public.student_user_reports for each statement execute function student_admin_private.signal_changed_table();
drop trigger if exists admin_dashboard_reel_report_event on public.reel_reports;
create trigger admin_dashboard_reel_report_event after insert on public.reel_reports for each statement execute function student_admin_private.signal_changed_table();

create table if not exists student_admin_private.recharge_submit_operations(
 user_id uuid not null references auth.users(id) on delete cascade,
 request_key uuid not null,
 request_hash text not null,
 request_id uuid not null references public.store_diamond_purchase_requests(id) on delete cascade,
 created_at timestamptz not null default clock_timestamp(),
 primary key(user_id,request_key)
);
alter table student_admin_private.recharge_submit_operations enable row level security;
revoke all on student_admin_private.recharge_submit_operations from public,anon,authenticated;
create or replace function public.student_submit_recharge_request_v1(p_package_id uuid,p_sender_name text,p_card_last4 text,p_request_key uuid,p_expected_amount integer,p_expected_diamonds integer)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid:=auth.uid();p public.store_diamond_packages%rowtype;op student_admin_private.recharge_submit_operations%rowtype;
 request_hash_value text;rid uuid;
begin
 if not public.student_beta_chat_account_allowed() or uid is null then raise exception 'unauthorized' using errcode='42501';end if;
 if p_request_key is null or p_package_id is null or length(trim(coalesce(p_sender_name,''))) not between 2 and 80 or coalesce(p_card_last4,'') !~ '^[0-9]{4}$' then raise exception 'invalid_payment_reference';end if;
 request_hash_value:=encode(sha256(convert_to(jsonb_build_object('package',p_package_id,'sender',trim(p_sender_name),'last4',p_card_last4,'amount',p_expected_amount,'diamonds',p_expected_diamonds)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended('student-recharge-submit:'||uid::text,0));
 select * into op from student_admin_private.recharge_submit_operations where user_id=uid and request_key=p_request_key;
 if found then
  if op.request_hash<>request_hash_value then raise exception 'operation_conflict';end if;
  return op.request_id;
 end if;
 select * into p from public.store_diamond_packages where id=p_package_id and is_active for share;
 if not found then raise exception 'package_not_available';end if;
 if p.user_price_iqd is distinct from p_expected_amount or p.diamonds is distinct from p_expected_diamonds then raise exception 'package_price_changed';end if;
 rid:=public.store_submit_diamond_payment(p_package_id,p_sender_name,p_card_last4);
 if not exists(select 1 from public.store_diamond_purchase_requests where id=rid and user_id=uid and package_id=p_package_id and amount_iqd=p_expected_amount and diamonds=p_expected_diamonds) then raise exception 'payment_request_unconfirmed';end if;
 insert into student_admin_private.recharge_submit_operations(user_id,request_key,request_hash,request_id) values(uid,p_request_key,request_hash_value,rid);
 return rid;
end $$;
revoke all on function public.student_submit_recharge_request_v1(uuid,text,text,uuid,integer,integer) from public,anon;
grant execute on function public.student_submit_recharge_request_v1(uuid,text,text,uuid,integer,integer) to authenticated;

commit;