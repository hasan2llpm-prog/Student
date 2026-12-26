create schema if not exists student_earned_verification_private;
revoke all on schema student_earned_verification_private from public,anon,authenticated;
create table if not exists student_earned_verification_private.config(
 id boolean primary key default true check(id), age_days integer not null default 60 check(age_days between 0 and 3650),
 posts_count integer not null default 50 check(posts_count between 0 and 100000), interactions_count integer not null default 1000 check(interactions_count between 0 and 1000000),
 orders_count integer not null default 1 check(orders_count between 0 and 10000), require_profile boolean not null default true,
 updated_at timestamptz not null default now());
insert into student_earned_verification_private.config(id) values(true) on conflict do nothing;
create table if not exists student_earned_verification_private.claims(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 status text not null check(status in ('pending','approved','rejected')), requested_at timestamptz not null default now(),
 reviewed_at timestamptz, reviewed_by uuid, review_reason text, approved_verified_at timestamptz);
alter table student_earned_verification_private.config enable row level security;
alter table student_earned_verification_private.claims enable row level security;
revoke all on all tables in schema student_earned_verification_private from public,anon,authenticated;
insert into public.student_preview_flags_v1(feature_key,name,description,state) values
('verification_center','مركز التوثيق','يظهر أسفل الملف الشخصي ويعرض الشروط الحقيقية للتوثيق.','active'),
('verification_earned','التوثيق المجاني','إرسال طلب توثيق مكتسب بعد إكمال الشروط.','active'),
('verification_paid','التوثيق المدفوع','الاشتراكات المدفوعة متوقفة حالياً؛ لا تحصيل ولا جمع وثائق.','coming_soon')
on conflict(feature_key) do nothing;
create index if not exists student_verification_post_likes_actor_v1 on public.post_likes(user_id,post_id);
create index if not exists student_verification_comments_actor_v1 on public.comments(user_id,post_id) where deleted_at is null;
create or replace function student_earned_verification_private.flag_enabled(k text) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.student_preview_flags_v1 f where f.feature_key=k and (f.state='active' or (f.state='scheduled' and f.launch_at<=now()))) $$;
create or replace function student_earned_verification_private.require_user() returns uuid language plpgsql stable security definer set search_path='' as $$
 declare u uuid:=auth.uid(); begin
 if u is null or not coalesce(public.student_beta_chat_account_allowed(),false) or not exists(select 1 from public.profiles p where p.id=u) then raise exception 'verification_auth_required' using errcode='42501'; end if;return u;end $$;
create or replace function student_earned_verification_private.require_owner() returns uuid language plpgsql stable security definer set search_path='' as $$
 declare u uuid;begin u:=student_earned_verification_private.require_user();
 if student_preview_admin_private.role() is distinct from 'owner' then raise exception 'admin_required' using errcode='42501';end if;return u;end $$;
-- Count trusted database rows, not client counters. Unique actor/post across both likes and comments, excludes self and deleted/unapproved/duplicate posts.
create or replace function student_earned_verification_private.progress(u uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
 declare cfg student_earned_verification_private.config%rowtype; p public.profiles%rowtype; days_n bigint; posts_n bigint; interactions_n bigint; orders_n bigint; profile_n integer; claim student_earned_verification_private.claims%rowtype;
 ready boolean; v boolean; t text; st text; req jsonb;
 begin
 select * into strict cfg from student_earned_verification_private.config where id;
 select * into strict p from public.profiles where id=u;
 select greatest(0,floor(extract(epoch from (now()-a.created_at))/86400))::bigint into days_n from auth.users a where a.id=u;
 with candidate_ids as (
  select s.id from public.posts s where s.user_id=u
  union select l.post_id from public.post_likes l where l.user_id=u
  union select x.post_id from public.comments x where x.user_id=u and x.deleted_at is null
 ), candidates as materialized (
  select s.id,s.user_id,s.created_at,case when btrim(coalesce(s.content,''))<>'' then 'text:'||md5(lower(btrim(regexp_replace(s.content,'[[:space:]]+',' ','g')))) else 'media:'||md5(split_part(btrim(coalesce(s.media_url,'')),'?',1)) end as signature
  from candidate_ids k join public.posts s on s.id=k.id where s.deleted_at is null and s.moderation_status='approved' and (btrim(coalesce(s.content,''))<>'' or btrim(coalesce(s.media_url,''))<>'')
 ), canonical as materialized (
  select c.id,c.user_id from candidates c where not exists(select 1 from public.posts prev where prev.user_id=c.user_id and prev.deleted_at is null and prev.moderation_status='approved' and (coalesce(prev.created_at,'infinity'::timestamptz),prev.id)<(coalesce(c.created_at,'infinity'::timestamptz),c.id) and (btrim(coalesce(prev.content,''))<>'' or btrim(coalesce(prev.media_url,''))<>'') and (case when btrim(coalesce(prev.content,''))<>'' then 'text:'||md5(lower(btrim(regexp_replace(prev.content,'[[:space:]]+',' ','g')))) else 'media:'||md5(split_part(btrim(coalesce(prev.media_url,'')),'?',1)) end)=c.signature)
 ), distinct_interaction as (
  select l.post_id,l.user_id actor from public.post_likes l join canonical c on c.id=l.post_id where c.user_id=u and l.user_id<>u
  union select l.post_id,l.user_id actor from public.post_likes l join canonical c on c.id=l.post_id where l.user_id=u and c.user_id<>u
  union select x.post_id,x.user_id actor from public.comments x join canonical c on c.id=x.post_id where c.user_id=u and x.user_id<>u and x.deleted_at is null and btrim(coalesce(x.content,''))<>''
  union select x.post_id,x.user_id actor from public.comments x join canonical c on c.id=x.post_id where x.user_id=u and c.user_id<>u and x.deleted_at is null and btrim(coalesce(x.content,''))<>''
 ) select (select count(*) from canonical where user_id=u),(select count(*) from distinct_interaction) into posts_n,interactions_n;
 select (select count(*) from public.student_preview_market_orders o join public.student_preview_market_items i on i.id=o.item_id where o.buyer_id=u and o.live is true and o.status='released' and i.demo is false and o.price_iqd>0 and nullif(btrim(o.receipt_path),'') is not null)
 + (select count(*) from public.store_orders o where o.user_id=u and o.status='completed' and o.order_kind='product' and o.product_type<>'verification' and o.money_amount>0 and (o.product_type='physical' or nullif(btrim(o.payment_reference),'') is not null or nullif(btrim(o.payment_proof_url),'') is not null)) into orders_n;
 select case when coalesce(student_identity_private.identity_complete(p.full_name,p.username,p.governorate,s.gender,coalesce(p.requested_role,p.role),p.avatar_url),false) and length(btrim(coalesce(p.school_name,'')))>=2 and (p.profile_completed_at is not null or exists(select 1 from student_preview_profile_private.completed c where c.user_id=u)) then 1 else 0 end into profile_n from (select 1) dummy left join student_identity_private.identity_state s on s.user_id=u;
 req:=jsonb_build_array(
 jsonb_build_object('key','age_days','label','عمر الحساب بالأيام','current',coalesce(days_n,0),'target',cfg.age_days,'complete',coalesce(days_n,0)>=cfg.age_days),
 jsonb_build_object('key','posts_count','label','المنشورات الأصلية','current',posts_n,'target',cfg.posts_count,'complete',posts_n>=cfg.posts_count),
 jsonb_build_object('key','interactions_count','label','التفاعلات الفريدة','current',interactions_n,'target',cfg.interactions_count,'complete',interactions_n>=cfg.interactions_count),
 jsonb_build_object('key','orders_count','label','طلبات المتجر المكتملة','current',orders_n,'target',cfg.orders_count,'complete',orders_n>=cfg.orders_count),
 jsonb_build_object('key','profile_complete','label','إكمال بيانات الملف','current',coalesce(profile_n,0),'target',case when cfg.require_profile then 1 else 0 end,'complete',not cfg.require_profile or coalesce(profile_n,0)=1));
 ready:=not exists(select 1 from jsonb_array_elements(req) el where not (el->>'complete')::boolean);
 select * into claim from student_earned_verification_private.claims where user_id=u;
 v:=coalesce(p.is_verified,false);t:=case when v and claim.status='approved' and p.verified_at=claim.approved_verified_at and p.verification_source='admin' then 'earned' when v then 'legacy' else 'none' end;
 st:=case when v then 'approved' when claim.status='approved' then 'rejected' else coalesce(claim.status,'none') end;
 return jsonb_build_object('type',t,'verified',v,'subscription_end_date',null,'requirements',req,'eligible',ready and not v and student_earned_verification_private.flag_enabled('verification_center') and student_earned_verification_private.flag_enabled('verification_earned'),'status',st,'paid_enabled',false);
 end $$;
create or replace function public.student_verification_center_v1() returns jsonb language plpgsql stable security definer set search_path='' as $$ begin return student_earned_verification_private.progress(student_earned_verification_private.require_user());end $$;
create or replace function public.student_verification_claim_v1() returns jsonb language plpgsql security definer set search_path='' as $$
 declare u uuid:=student_earned_verification_private.require_user(); p jsonb; begin
 perform 1 from student_earned_verification_private.config where id for share;
 perform 1 from public.profiles where id=u for update;
 p:=student_earned_verification_private.progress(u);
 if (p->>'verified')::boolean then raise exception 'verification_already_verified';end if;
 if p->>'status'='pending' then return jsonb_build_object('status','pending');end if;
 if not (p->>'eligible')::boolean then raise exception 'verification_requirements_incomplete';end if;
 insert into student_earned_verification_private.claims(user_id,status) values(u,'pending')
 on conflict(user_id) do update set status='pending',requested_at=now(),reviewed_at=null,reviewed_by=null,review_reason=null,approved_verified_at=null;
 update public.student_preview_admin_events_v1 set updated_at=clock_timestamp() where id=1;
 return jsonb_build_object('status','pending');end $$;
create or replace function public.student_verification_admin_v1() returns jsonb language plpgsql stable security definer set search_path='' as $$
 declare cfg jsonb; pending jsonb; begin perform student_earned_verification_private.require_owner();
 select to_jsonb(c)-'id'-'updated_at' into cfg from student_earned_verification_private.config c where id;
 select coalesce(jsonb_agg(jsonb_build_object('user_id',c.user_id,'full_name',p.full_name,'username',p.username,'requested_at',c.requested_at,'status',c.status,'eligible',(pr.progress->>'eligible')::boolean,'requirements',pr.progress->'requirements') order by c.requested_at),'[]'::jsonb) into pending
 from (select * from student_earned_verification_private.claims where status='pending' order by requested_at limit 100)c join public.profiles p on p.id=c.user_id cross join lateral (select student_earned_verification_private.progress(c.user_id) progress)pr;
 return jsonb_build_object('config',cfg,'pending',pending);end $$;
create or replace function public.student_verification_admin_save_v1(p_config jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
 declare before_cfg jsonb; after_cfg jsonb; begin perform student_earned_verification_private.require_owner();
 if jsonb_typeof(p_config) is distinct from 'object' or not (p_config ?& array['age_days','posts_count','interactions_count','orders_count','require_profile']) or (p_config-array['age_days','posts_count','interactions_count','orders_count','require_profile']) <> '{}'::jsonb then raise exception 'verification_invalid_config';end if;
 if jsonb_typeof(p_config->'age_days')<>'number' or jsonb_typeof(p_config->'posts_count')<>'number' or jsonb_typeof(p_config->'interactions_count')<>'number' or jsonb_typeof(p_config->'orders_count')<>'number' or jsonb_typeof(p_config->'require_profile')<>'boolean' or (p_config->>'age_days') !~ '^[0-9]+$' or (p_config->>'posts_count') !~ '^[0-9]+$' or (p_config->>'interactions_count') !~ '^[0-9]+$' or (p_config->>'orders_count') !~ '^[0-9]+$' then raise exception 'verification_invalid_config';end if;
 select to_jsonb(c)-'id'-'updated_at' into before_cfg from student_earned_verification_private.config c where id for update;
 update student_earned_verification_private.config as c set age_days=(p_config->>'age_days')::integer,posts_count=(p_config->>'posts_count')::integer,interactions_count=(p_config->>'interactions_count')::integer,orders_count=(p_config->>'orders_count')::integer,require_profile=(p_config->>'require_profile')::boolean,updated_at=clock_timestamp() where id
 returning to_jsonb(c)-'id'-'updated_at' into after_cfg;
 perform student_preview_admin_private.audit('verification_requirements_update','verification','earned',jsonb_build_object('before',before_cfg,'after',after_cfg));return jsonb_build_object('status','saved','config',after_cfg);end $$;
create or replace function public.student_verification_admin_review_v1(p_user uuid,p_approve boolean,p_reason text) returns jsonb language plpgsql security definer set search_path='' as $$
 declare a uuid:=student_earned_verification_private.require_owner(); claim student_earned_verification_private.claims%rowtype; pr jsonb; granted_at timestamptz; result text; reason text:=btrim(coalesce(p_reason,''));begin
 if p_user is null or p_user=a or p_approve is null or length(reason)<2 or length(reason)>500 then raise exception 'verification_invalid_review';end if;
 perform 1 from student_earned_verification_private.config where id for share;
 perform 1 from public.profiles where id=p_user for update;if not found then raise exception 'verification_profile_missing';end if;
 select * into claim from student_earned_verification_private.claims where user_id=p_user for update;
 if not found or claim.status<>'pending' then raise exception 'verification_request_not_pending';end if;
 if p_approve then
 if not exists(select 1 from auth.users u where u.id=p_user and (u.banned_until is null or u.banned_until<=now())) then raise exception 'verification_account_unavailable';end if;
 pr:=student_earned_verification_private.progress(p_user);
 if (pr->>'verified')::boolean or not (pr->>'eligible')::boolean then raise exception 'verification_requirements_incomplete';end if;
 perform public.student_preview_verification_set_v1(p_user,true);
 select verified_at into granted_at from public.profiles where id=p_user and is_verified is true;
 if granted_at is null then raise exception 'verification_grant_failed';end if;result:='approved';else result:='rejected';end if;
 update student_earned_verification_private.claims set status=result,reviewed_at=clock_timestamp(),reviewed_by=a,review_reason=reason,approved_verified_at=granted_at where user_id=p_user;
 perform student_preview_admin_private.audit('verification_earned_'||result,'profile',p_user::text,jsonb_build_object('reason',reason));return jsonb_build_object('status',result);end $$;
revoke all on all functions in schema student_earned_verification_private from public,anon,authenticated;
revoke all on function public.student_verification_center_v1(),public.student_verification_claim_v1(),public.student_verification_admin_v1(),public.student_verification_admin_save_v1(jsonb),public.student_verification_admin_review_v1(uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.student_verification_center_v1(),public.student_verification_claim_v1(),public.student_verification_admin_v1(),public.student_verification_admin_save_v1(jsonb),public.student_verification_admin_review_v1(uuid,boolean,text) to authenticated;
