create table if not exists student_earned_verification_private.xp_settings(
 id boolean primary key default true check(id), goal integer not null default 1000 check(goal between 1 and 10000000), xp_per_level integer not null default 500 check(xp_per_level between 1 and 10000000), mode text not null default 'combined' check(mode in ('combined','xp_only')), launched_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default now());
insert into student_earned_verification_private.xp_settings(id) values(true) on conflict do nothing;
create table if not exists student_earned_verification_private.xp_tasks(
 id uuid primary key default gen_random_uuid(), label text not null check(length(btrim(label)) between 2 and 100), metric text not null check(metric in ('posts','videos','comments','likes','orders','vocabulary')), period text not null check(period in ('daily','weekly')), target integer not null check(target between 1 and 100000), xp integer not null check(xp between 1 and 1000000), active boolean not null default true, created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default now());
create table if not exists student_earned_verification_private.xp_events(
 user_id uuid not null references public.profiles(id) on delete cascade, metric text not null check(metric in ('posts','videos','comments','likes','orders','vocabulary')), event_key text not null, source_id uuid not null, first_at timestamptz not null, primary key(user_id,metric,event_key));
create index if not exists student_verification_xp_events_period on student_earned_verification_private.xp_events(user_id,metric,first_at);
create table if not exists student_earned_verification_private.xp_awards(
 user_id uuid not null references public.profiles(id) on delete cascade, task_id uuid not null references student_earned_verification_private.xp_tasks(id), period_start timestamptz not null, xp integer not null check(xp>0), awarded_at timestamptz not null default clock_timestamp(), primary key(user_id,task_id,period_start));
create table if not exists student_earned_verification_private.xp_history(user_id uuid primary key references public.profiles(id) on delete cascade,xp bigint not null check(xp>=0),details jsonb not null,calculated_at timestamptz not null default now());
alter table student_earned_verification_private.xp_settings enable row level security;
alter table student_earned_verification_private.xp_tasks enable row level security;
alter table student_earned_verification_private.xp_events enable row level security;
alter table student_earned_verification_private.xp_awards enable row level security;
alter table student_earned_verification_private.xp_history enable row level security;
revoke all on all tables in schema student_earned_verification_private from public,anon,authenticated;
insert into student_earned_verification_private.xp_tasks(id,label,metric,period,target,xp,created_at) select v.id::uuid,v.label,v.metric,v.period,v.target,v.xp,s.launched_at from student_earned_verification_private.xp_settings s cross join (values
('ae000000-0000-4000-8000-000000000001','انشر منشوراً أصلياً','posts','daily',1,30),
('ae000000-0000-4000-8000-000000000002','علّق على 3 منشورات مختلفة','comments','daily',3,20),
('ae000000-0000-4000-8000-000000000003','أعجب بـ5 منشورات مختلفة','likes','daily',5,15),
('ae000000-0000-4000-8000-000000000004','انشر 3 منشورات أصلية','posts','weekly',3,100),
('ae000000-0000-4000-8000-000000000005','علّق على 10 منشورات مختلفة','comments','weekly',10,75),
('ae000000-0000-4000-8000-000000000006','أعجب بـ20 منشوراً مختلفاً','likes','weekly',20,50),
('ae000000-0000-4000-8000-000000000007','انشر فيديو أصلياً','videos','weekly',1,50),
('ae000000-0000-4000-8000-000000000008','أكمل دفعة المفردات اليومية','vocabulary','daily',1,40),
('ae000000-0000-4000-8000-000000000009','أكمل 3 دفعات مفردات','vocabulary','weekly',3,120))v(id,label,metric,period,target,xp) where s.id on conflict do nothing;
create or replace function student_earned_verification_private.post_signature(content text,media text) returns text language sql immutable set search_path='' as $$
 select case when btrim(coalesce(content,''))<>'' then 'text:'||md5(lower(btrim(regexp_replace(content,'[[:space:]]+',' ','g')))) else 'media:'||md5(split_part(btrim(coalesce(media,'')),'?',1)) end $$;
insert into student_earned_verification_private.xp_events(user_id,metric,event_key,source_id,first_at)
select distinct on (p.user_id,student_earned_verification_private.post_signature(p.content,p.media_url)) p.user_id,'posts',student_earned_verification_private.post_signature(p.content,p.media_url),p.id,p.created_at from public.posts p where p.deleted_at is null and p.moderation_status='approved' and (btrim(coalesce(p.content,''))<>'' or btrim(coalesce(p.media_url,''))<>'') order by p.user_id,student_earned_verification_private.post_signature(p.content,p.media_url),p.created_at,p.id on conflict do nothing;
insert into student_earned_verification_private.xp_events(user_id,metric,event_key,source_id,first_at)
select distinct on (p.user_id,student_earned_verification_private.post_signature(p.content,p.media_url)) p.user_id,'videos',student_earned_verification_private.post_signature(p.content,p.media_url),p.id,p.created_at from public.posts p where p.deleted_at is null and p.moderation_status='approved' and (p.media_type='video' or p.post_type='video') and btrim(coalesce(p.media_url,''))<>'' order by p.user_id,student_earned_verification_private.post_signature(p.content,p.media_url),p.created_at,p.id on conflict do nothing;
insert into student_earned_verification_private.xp_events(user_id,metric,event_key,source_id,first_at)
select l.user_id,'likes',l.post_id::text,l.post_id,l.created_at from public.post_likes l join public.posts p on p.id=l.post_id where l.user_id<>p.user_id and p.deleted_at is null and p.moderation_status='approved' on conflict do nothing;
insert into student_earned_verification_private.xp_events(user_id,metric,event_key,source_id,first_at)
select distinct on (c.user_id,c.post_id) c.user_id,'comments',c.post_id::text,c.post_id,c.created_at from public.comments c join public.posts p on p.id=c.post_id where c.user_id<>p.user_id and c.deleted_at is null and length(btrim(regexp_replace(c.content,'[[:space:]]+',' ','g')))>=5 and p.deleted_at is null and p.moderation_status='approved' order by c.user_id,c.post_id,c.created_at,c.id on conflict do nothing;
insert into student_earned_verification_private.xp_events(user_id,metric,event_key,source_id,first_at)
select o.buyer_id,'orders','market:'||o.id,o.id,o.updated_at from public.student_preview_market_orders o join public.student_preview_market_items i on i.id=o.item_id where o.live is true and o.status='released' and i.demo is false and o.price_iqd>0 and nullif(btrim(o.receipt_path),'') is not null on conflict do nothing;
insert into student_earned_verification_private.xp_events(user_id,metric,event_key,source_id,first_at)
select o.user_id,'orders','store:'||o.id,o.id,o.updated_at from public.store_orders o where o.status='completed' and o.order_kind='product' and o.product_type<>'verification' and o.money_amount>0 and (o.product_type='physical' or nullif(btrim(o.payment_reference),'') is not null or nullif(btrim(o.payment_proof_url),'') is not null) on conflict do nothing;
with activity as(select e.user_id,count(*) filter(where metric='posts') as posts_count,count(*) filter(where metric='comments') as comments_count,count(*) filter(where metric='likes') as likes_count,count(*) filter(where metric='orders') as orders_count from student_earned_verification_private.xp_events e cross join student_earned_verification_private.xp_settings s where s.id and e.first_at<s.launched_at group by e.user_id), learning as (
select l.user_id,coalesce(max(greatest(0,least(250,l.sequence_index+case when l.completed_at is not null then 1 else 0 end))) filter(where section_key='vocabulary'),0)::bigint vocab_batches,coalesce(max(greatest(0,least(12,l.sequence_index+case when l.completed_at is not null then 1 else 0 end))) filter(where section_key='verbs'),0)::bigint verb_batches from public.student_learning_progress_v24 l cross join student_earned_verification_private.xp_settings s where s.id and l.updated_at<=s.launched_at group by l.user_id)
insert into student_earned_verification_private.xp_history(user_id,xp,details)
select p.id,coalesce(a.posts_count,0)*10+coalesce(a.comments_count,0)*2+coalesce(a.likes_count,0)+coalesce(a.orders_count,0)*20+coalesce(l.vocab_batches,0)*20+coalesce(l.verb_batches,0)*10,
 jsonb_build_object('posts',coalesce(a.posts_count,0),'comments',coalesce(a.comments_count,0),'likes',coalesce(a.likes_count,0),'orders',coalesce(a.orders_count,0),'vocabulary_batches',coalesce(l.vocab_batches,0),'verb_batches',coalesce(l.verb_batches,0),'rates',jsonb_build_object('posts',10,'comments',2,'likes',1,'orders',20,'vocabulary_batch',20,'verb_batch',10))
from public.profiles p join auth.users u on u.id=p.id cross join student_earned_verification_private.xp_settings s left join activity a on a.user_id=p.id left join learning l on l.user_id=p.id where s.id and u.created_at<s.launched_at on conflict do nothing;
create or replace function student_earned_verification_private.event_valid(e student_earned_verification_private.xp_events) returns boolean language sql stable set search_path='' as $$
 select case e.metric
 when 'posts' then exists(select 1 from public.posts p where p.id=e.source_id and p.user_id=e.user_id and p.deleted_at is null and p.moderation_status='approved' and student_earned_verification_private.post_signature(p.content,p.media_url)=e.event_key)
 when 'videos' then exists(select 1 from public.posts p where p.id=e.source_id and p.user_id=e.user_id and p.deleted_at is null and p.moderation_status='approved' and (p.media_type='video' or p.post_type='video') and btrim(coalesce(p.media_url,''))<>'' and student_earned_verification_private.post_signature(p.content,p.media_url)=e.event_key)
 when 'likes' then exists(select 1 from public.post_likes l join public.posts p on p.id=l.post_id where l.user_id=e.user_id and l.post_id=e.source_id and p.user_id<>e.user_id and p.deleted_at is null and p.moderation_status='approved')
 when 'comments' then exists(select 1 from public.comments c join public.posts p on p.id=c.post_id where c.user_id=e.user_id and c.post_id=e.source_id and p.user_id<>e.user_id and c.deleted_at is null and length(btrim(regexp_replace(c.content,'[[:space:]]+',' ','g')))>=5 and p.deleted_at is null and p.moderation_status='approved')
 when 'orders' then case when e.event_key like 'market:%' then exists(select 1 from public.student_preview_market_orders o join public.student_preview_market_items i on i.id=o.item_id where o.id=e.source_id and o.buyer_id=e.user_id and o.live is true and o.status='released' and i.demo is false and o.price_iqd>0 and nullif(btrim(o.receipt_path),'') is not null) else exists(select 1 from public.store_orders o where o.id=e.source_id and o.user_id=e.user_id and o.status='completed' and o.order_kind='product' and o.product_type<>'verification' and o.money_amount>0 and (o.product_type='physical' or nullif(btrim(o.payment_reference),'') is not null or nullif(btrim(o.payment_proof_url),'') is not null)) end
 when 'vocabulary' then exists(select 1 from public.student_learning_progress_v24 v where v.user_id=e.user_id and v.section_key='vocabulary' and (v.sequence_index>e.event_key::integer or (v.sequence_index=e.event_key::integer and v.completed_at is not null))) else false end $$;
create or replace function student_earned_verification_private.period_start(period text) returns timestamptz language sql stable set search_path='' as $$ select date_trunc(case when period='daily' then 'day' else 'week' end,now() at time zone 'Asia/Baghdad') at time zone 'Asia/Baghdad' $$;
create or replace function student_earned_verification_private.task_count(u uuid,t student_earned_verification_private.xp_tasks) returns bigint language sql stable set search_path='' as $$
 select count(*) from student_earned_verification_private.xp_events e where e.user_id=u and e.metric=t.metric and e.first_at>=greatest(t.created_at,student_earned_verification_private.period_start(t.period)) and e.first_at<(case when t.period='daily' then student_earned_verification_private.period_start(t.period)+interval '1 day' else student_earned_verification_private.period_start(t.period)+interval '7 days' end) and student_earned_verification_private.event_valid(e) $$;
create or replace function student_earned_verification_private.xp_total(u uuid) returns bigint language sql stable set search_path='' as $$ select coalesce((select h.xp from student_earned_verification_private.xp_history h where h.user_id=u),0)+coalesce((select sum(a.xp) from student_earned_verification_private.xp_awards a where a.user_id=u),0) $$;
insert into public.student_preview_flags_v1(feature_key,name,description,state) values('verification_xp','مهام التوثيق XP','المهام اليومية والأسبوعية ومستويات الطلاب','active') on conflict do nothing;
create unique index if not exists student_verification_xp_once_source on student_earned_verification_private.xp_events(user_id,metric,source_id) where metric in ('posts','videos');
create or replace function student_earned_verification_private.sync_xp(u uuid,m text default null) returns void language plpgsql security definer set search_path='' as $$ begin
 if not student_earned_verification_private.flag_enabled('verification_xp') then return;end if;
 insert into student_earned_verification_private.xp_awards(user_id,task_id,period_start,xp)
 select u,t.id,student_earned_verification_private.period_start(t.period),t.xp from student_earned_verification_private.xp_tasks t
 where t.active and (m is null or t.metric=m) and student_earned_verification_private.task_count(u,t)>=t.target
 on conflict(user_id,task_id,period_start) do nothing;
 end $$;
create or replace function student_earned_verification_private.record_xp(u uuid,m text,k text,source uuid) returns void language plpgsql security definer set search_path='' as $$ begin
 if u is null or k is null or source is null then return;end if;
 insert into student_earned_verification_private.xp_events(user_id,metric,event_key,source_id,first_at) values(u,m,k,source,clock_timestamp()) on conflict do nothing;
 perform student_earned_verification_private.sync_xp(u,m);
 end $$;
create or replace function student_earned_verification_private.capture_xp() returns trigger language plpgsql security definer set search_path='' as $$
 declare sig text;begin
 if tg_table_name='posts' then
  if new.deleted_at is null and new.moderation_status='approved' and (btrim(coalesce(new.content,''))<>'' or btrim(coalesce(new.media_url,''))<>'') then
   sig:=student_earned_verification_private.post_signature(new.content,new.media_url);perform student_earned_verification_private.record_xp(new.user_id,'posts',sig,new.id);
   if (new.media_type='video' or new.post_type='video') and btrim(coalesce(new.media_url,''))<>'' then perform student_earned_verification_private.record_xp(new.user_id,'videos',sig,new.id);end if;
  end if;
 elsif tg_table_name='post_likes' then
  if exists(select 1 from public.posts p where p.id=new.post_id and p.user_id<>new.user_id and p.deleted_at is null and p.moderation_status='approved') then perform student_earned_verification_private.record_xp(new.user_id,'likes',new.post_id::text,new.post_id);end if;
 elsif tg_table_name='comments' then
  if new.deleted_at is null and length(btrim(regexp_replace(new.content,'[[:space:]]+',' ','g')))>=5 and exists(select 1 from public.posts p where p.id=new.post_id and p.user_id<>new.user_id and p.deleted_at is null and p.moderation_status='approved') then perform student_earned_verification_private.record_xp(new.user_id,'comments',new.post_id::text,new.post_id);end if;
 elsif tg_table_name='student_preview_market_orders' then
  if new.live is true and new.status='released' and new.price_iqd>0 and nullif(btrim(new.receipt_path),'') is not null and exists(select 1 from public.student_preview_market_items i where i.id=new.item_id and i.demo is false) then perform student_earned_verification_private.record_xp(new.buyer_id,'orders','market:'||new.id,new.id);end if;
 elsif tg_table_name='store_orders' then
  if new.status='completed' and new.order_kind='product' and new.product_type<>'verification' and new.money_amount>0 and (new.product_type='physical' or nullif(btrim(new.payment_reference),'') is not null or nullif(btrim(new.payment_proof_url),'') is not null) then perform student_earned_verification_private.record_xp(new.user_id,'orders','store:'||new.id,new.id);end if;
 end if;
 return new;
 exception when others then raise warning 'Student XP update failed: %',SQLSTATE;return new;
 end $$;
create or replace trigger student_xp_posts_v1 after insert or update of moderation_status,content,media_url,deleted_at on public.posts for each row execute function student_earned_verification_private.capture_xp();
create or replace trigger student_xp_likes_v1 after insert on public.post_likes for each row execute function student_earned_verification_private.capture_xp();
create or replace trigger student_xp_comments_v1 after insert or update of content on public.comments for each row execute function student_earned_verification_private.capture_xp();
create or replace trigger student_xp_market_orders_v1 after insert or update of status on public.student_preview_market_orders for each row execute function student_earned_verification_private.capture_xp();
create or replace trigger student_xp_store_orders_v1 after insert or update of status on public.store_orders for each row execute function student_earned_verification_private.capture_xp();
create or replace function student_earned_verification_private.xp_status(u uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
 declare cfg student_earned_verification_private.xp_settings%rowtype; total bigint; daily jsonb; weekly jsonb;begin
 select * into strict cfg from student_earned_verification_private.xp_settings where id;total:=student_earned_verification_private.xp_total(u);
 select coalesce(jsonb_agg(j order by created_at,id) filter(where period='daily'),'[]'::jsonb),coalesce(jsonb_agg(j order by created_at,id) filter(where period='weekly'),'[]'::jsonb) into daily,weekly from (
 select t.id,t.period,t.created_at,jsonb_build_object('id',t.id,'label',t.label,'current',student_earned_verification_private.task_count(u,t),'target',t.target,'xp',coalesce(a.xp,t.xp),'earned',a.task_id is not null) j from student_earned_verification_private.xp_tasks t left join student_earned_verification_private.xp_awards a on a.task_id=t.id and a.user_id=u and a.period_start=student_earned_verification_private.period_start(t.period) where t.active
 ) x;
 return jsonb_build_object('total',total,'target',cfg.goal,'complete',total>=cfg.goal,'daily',daily,'weekly',weekly,'level',total/cfg.xp_per_level,'level_progress',round(100.0*(total%cfg.xp_per_level)/cfg.xp_per_level,2),'xp_per_level',cfg.xp_per_level,'mode',cfg.mode);end $$;
do $$ declare d text;begin
 if to_regprocedure('student_earned_verification_private.base_progress(uuid)') is null then
 select pg_get_functiondef('student_earned_verification_private.progress(uuid)'::regprocedure) into d;
 if position('FUNCTION student_earned_verification_private.progress(' in d)=0 then raise exception 'verification_base_progress_missing';end if;
 execute replace(d,'FUNCTION student_earned_verification_private.progress(','FUNCTION student_earned_verification_private.base_progress(');
 end if;end $$;
create or replace function student_earned_verification_private.progress(u uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
 declare base jsonb; xp jsonb; ok boolean;begin
 base:=student_earned_verification_private.base_progress(u);xp:=student_earned_verification_private.xp_status(u);
 ok:=(xp->>'complete')::boolean and not (base->>'verified')::boolean and student_earned_verification_private.flag_enabled('verification_center') and student_earned_verification_private.flag_enabled('verification_earned') and student_earned_verification_private.flag_enabled('verification_xp') and (xp->>'mode'='xp_only' or (base->>'eligible')::boolean);
 return base||jsonb_build_object('xp',xp,'eligible',ok,'requirements',case when xp->>'mode'='xp_only' then '[]'::jsonb else base->'requirements' end);end $$;
create or replace function public.student_verification_center_v1() returns jsonb language plpgsql security definer set search_path='' as $$ declare u uuid:=student_earned_verification_private.require_user();begin perform student_earned_verification_private.sync_xp(u);return student_earned_verification_private.progress(u);end $$;
do $$ declare d text;begin
 select pg_get_functiondef('public.student_verification_claim_v1()'::regprocedure) into d;
 if position('student_earned_verification_private.sync_xp(u)' in d)=0 then
 if position('p:=student_earned_verification_private.progress(u);' in d)=0 then raise exception 'verification_claim_patch_missing';end if;
 execute replace(d,'p:=student_earned_verification_private.progress(u);','perform student_earned_verification_private.sync_xp(u);p:=student_earned_verification_private.progress(u);');end if;
 select pg_get_functiondef('public.student_verification_admin_review_v1(uuid,boolean,text)'::regprocedure) into d;
 if position('student_earned_verification_private.sync_xp(p_user)' in d)=0 then
 if position('pr:=student_earned_verification_private.progress(p_user);' in d)=0 then raise exception 'verification_review_patch_missing';end if;
 execute replace(d,'pr:=student_earned_verification_private.progress(p_user);','perform student_earned_verification_private.sync_xp(p_user);pr:=student_earned_verification_private.progress(p_user);');end if;
 end $$;
create or replace function public.student_verification_xp_level_v1(p_user uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
 declare me uuid:=student_earned_verification_private.require_user(); total bigint; divisor integer; joined timestamptz;begin
 if p_user is null then return jsonb_build_object('level',null,'total',null,'joined_at',null);end if;
 if p_user<>me and (coalesce(public.student_is_blocked_with(p_user),true) or not exists(select 1 from public.profiles p where p.id=p_user and (p.account_status='public' or exists(select 1 from public.follows f where f.follower_id=me and f.following_id=p_user)))) then return jsonb_build_object('level',null,'total',null,'joined_at',null);end if;
 select u.created_at into joined from auth.users u where u.id=p_user;
 if joined is null then return jsonb_build_object('level',null,'total',null,'joined_at',null);end if;
 total:=student_earned_verification_private.xp_total(p_user);select xp_per_level into strict divisor from student_earned_verification_private.xp_settings where id;return jsonb_build_object('level',total/divisor,'total',total,'joined_at',joined);end $$;
create or replace function public.student_verification_xp_levels_v1(p_users uuid[]) returns jsonb language plpgsql stable security definer set search_path='' as $$ declare out jsonb;begin perform student_earned_verification_private.require_user();if coalesce(cardinality(p_users),0)>100 then raise exception 'verification_too_many_accounts';end if;
 select coalesce(jsonb_agg(jsonb_build_object('user_id',x.user_id)||x.data) filter(where x.data->>'level' is not null),'[]'::jsonb) into out from (select distinct k as user_id,public.student_verification_xp_level_v1(k) data from unnest(p_users) k where k is not null)x;return out;end $$;
create table if not exists student_earned_verification_private.xp_credits(
 user_id uuid not null references public.profiles(id) on delete cascade, source text not null check(length(source) between 1 and 50),source_key text not null check(length(source_key) between 1 and 200),xp integer not null check(xp>0),awarded_at timestamptz not null default clock_timestamp(),primary key(user_id,source,source_key));
alter table student_earned_verification_private.xp_credits enable row level security;
revoke all on student_earned_verification_private.xp_credits from public,anon,authenticated;
create or replace function student_earned_verification_private.xp_total(u uuid) returns bigint language sql stable set search_path='' as $$ select coalesce((select h.xp from student_earned_verification_private.xp_history h where h.user_id=u),0)+coalesce((select sum(a.xp) from student_earned_verification_private.xp_awards a where a.user_id=u),0)+coalesce((select sum(c.xp) from student_earned_verification_private.xp_credits c where c.user_id=u),0)+coalesce(student_preview_referral_private.xp_total(u),0) $$;
create or replace function public.student_verification_xp_admin_save_v1(p_goal integer,p_xp_per_level integer default null,p_mode text default null) returns jsonb language plpgsql security definer set search_path='' as $$
 declare old_row jsonb;new_row jsonb;begin perform student_earned_verification_private.require_owner();
 if p_goal is null or p_goal not between 1 and 10000000 or (p_xp_per_level is not null and p_xp_per_level not between 1 and 10000000) or (p_mode is not null and p_mode not in ('combined','xp_only')) then raise exception 'verification_invalid_xp_config';end if;
 select to_jsonb(s) into old_row from student_earned_verification_private.xp_settings s where id for update;
 update student_earned_verification_private.xp_settings s set goal=p_goal,xp_per_level=coalesce(p_xp_per_level,s.xp_per_level),mode=coalesce(p_mode,s.mode),updated_at=clock_timestamp() where id returning to_jsonb(s) into new_row;
 perform student_preview_admin_private.audit('verification_xp_config','verification','xp',jsonb_build_object('before',old_row,'after',new_row));return jsonb_build_object('status','saved');end $$;
create or replace function public.student_verification_xp_task_save_v1(p_task jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
 declare k uuid; old_row student_earned_verification_private.xp_tasks%rowtype; new_row student_earned_verification_private.xp_tasks%rowtype; lbl text; m text; per text; target_n integer; xp_n integer; active_n boolean;begin
 perform student_earned_verification_private.require_owner();
 if jsonb_typeof(p_task) is distinct from 'object' or not (p_task ?& array['label','metric','period','target','xp']) or (p_task-array['id','label','metric','period','target','xp','active'])<>'{}'::jsonb then raise exception 'verification_invalid_xp_task';end if;
 lbl:=btrim(p_task->>'label');m:=p_task->>'metric';per:=p_task->>'period';
 if length(coalesce(lbl,'')) not between 2 and 100 or m is null or m not in ('posts','videos','comments','likes','orders','vocabulary') or per is null or per not in ('daily','weekly') or jsonb_typeof(p_task->'target') is distinct from 'number' or jsonb_typeof(p_task->'xp') is distinct from 'number' or coalesce(p_task->>'target','') !~ '^[0-9]+$' or coalesce(p_task->>'xp','') !~ '^[0-9]+$' or (p_task?'active' and jsonb_typeof(p_task->'active')<>'boolean') then raise exception 'verification_invalid_xp_task';end if;
 target_n:=(p_task->>'target')::integer;xp_n:=(p_task->>'xp')::integer;active_n:=coalesce((p_task->>'active')::boolean,true);k:=nullif(p_task->>'id','')::uuid;
 if target_n not between 1 and 100000 or xp_n not between 1 and 1000000 then raise exception 'verification_invalid_xp_task';end if;
 perform 1 from student_earned_verification_private.xp_settings where id for update;
 if active_n and (select count(*) from student_earned_verification_private.xp_tasks t where t.active and t.id is distinct from k)>=50 then raise exception 'verification_xp_task_limit';end if;
 if k is null then insert into student_earned_verification_private.xp_tasks(label,metric,period,target,xp,active) values(lbl,m,per,target_n,xp_n,active_n) returning * into new_row;
 else select * into old_row from student_earned_verification_private.xp_tasks where id=k for update;if not found then raise exception 'verification_xp_task_missing';end if;
 if old_row.metric<>m or old_row.period<>per then raise exception 'verification_task_period_immutable';end if;
 update student_earned_verification_private.xp_tasks set label=lbl,target=target_n,xp=xp_n,active=active_n,updated_at=clock_timestamp() where id=k returning * into new_row;end if;
 perform student_preview_admin_private.audit('verification_xp_task_save','verification_task',new_row.id::text,jsonb_build_object('before',to_jsonb(old_row),'after',to_jsonb(new_row)));return jsonb_build_object('status','saved','id',new_row.id);end $$;
create or replace function public.student_verification_xp_task_delete_v1(p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$ begin
 perform student_earned_verification_private.require_owner();
 perform 1 from student_earned_verification_private.xp_settings where id for update;
 update student_earned_verification_private.xp_tasks set active=false,updated_at=clock_timestamp() where id=p_id;if not found then raise exception 'verification_xp_task_missing';end if;
 perform student_preview_admin_private.audit('verification_xp_task_archive','verification_task',p_id::text,jsonb_build_object('active',false));return jsonb_build_object('status','archived');end $$;
create or replace function public.student_verification_admin_v1() returns jsonb language plpgsql stable security definer set search_path='' as $$
 declare cfg jsonb; pending jsonb; xs student_earned_verification_private.xp_settings%rowtype; tasks jsonb;begin perform student_earned_verification_private.require_owner();
 select to_jsonb(c)-'id'-'updated_at' into cfg from student_earned_verification_private.config c where id;
 select * into strict xs from student_earned_verification_private.xp_settings where id;
 select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'label',t.label,'metric',t.metric,'period',t.period,'target',t.target,'xp',t.xp,'active',t.active) order by t.created_at,t.id),'[]'::jsonb) into tasks from student_earned_verification_private.xp_tasks t;
 select coalesce(jsonb_agg(jsonb_build_object('user_id',c.user_id,'full_name',p.full_name,'username',p.username,'requested_at',c.requested_at,'status',c.status,'eligible',(pr.progress->>'eligible')::boolean,'requirements',pr.progress->'requirements','xp',pr.progress->'xp') order by c.requested_at),'[]'::jsonb) into pending
 from (select * from student_earned_verification_private.claims where status='pending' order by requested_at limit 100)c join public.profiles p on p.id=c.user_id cross join lateral (select student_earned_verification_private.progress(c.user_id) progress)pr;
 return jsonb_build_object('config',cfg,'pending',pending,'xp_goal',xs.goal,'xp_per_level',xs.xp_per_level,'xp_mode',xs.mode,'xp_tasks',tasks);end $$;
create or replace function student_earned_verification_private.capture_vocab_xp() returns trigger language plpgsql security definer set search_path='' as $$ begin
 if new.section_key='vocabulary' and new.completed_at is not null and new.completed_at>=(select launched_at from student_earned_verification_private.xp_settings where id) and (tg_op='INSERT' or old.completed_at is distinct from new.completed_at or old.sequence_index is distinct from new.sequence_index) then
  perform student_earned_verification_private.record_xp(new.user_id,'vocabulary',new.sequence_index::text,new.user_id);
 end if;return new;exception when others then raise warning 'Student vocabulary XP update failed: %',SQLSTATE;return new;end $$;
create or replace trigger student_xp_vocabulary_v1 after insert or update of completed_at,sequence_index on public.student_learning_progress_v24 for each row execute function student_earned_verification_private.capture_vocab_xp();
revoke all on all functions in schema student_earned_verification_private from public,anon,authenticated;
revoke all on function public.student_verification_xp_level_v1(uuid),public.student_verification_xp_levels_v1(uuid[]),public.student_verification_xp_admin_save_v1(integer,integer,text),public.student_verification_xp_task_save_v1(jsonb),public.student_verification_xp_task_delete_v1(uuid) from public,anon,authenticated;
grant execute on function public.student_verification_xp_level_v1(uuid),public.student_verification_xp_levels_v1(uuid[]),public.student_verification_xp_admin_save_v1(integer,integer,text),public.student_verification_xp_task_save_v1(jsonb),public.student_verification_xp_task_delete_v1(uuid) to authenticated;
