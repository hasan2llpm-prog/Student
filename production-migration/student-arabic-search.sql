-- Arabic/English discovery normalization. No saved account names, credentials, or data are changed.
-- Existing RPC contracts remain intact; only term normalization and rank change.
begin;
create or replace function public.student_search_normalize_v1(p_text text)
returns text language sql immutable parallel safe security invoker set search_path='' as $$
 select btrim(ltrim(btrim(regexp_replace(lower(translate(
  regexp_replace(normalize(coalesce(p_text,''), NFKC),
    U&'[\0610-\061A\0640\064B-\065F\0670\06D6-\06ED\200B-\200F\202A-\202E\2066-\2069\FEFF]','','g'),
  'أإآٱىیکة٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','ااااييكه01234567890123456789')), '[[:space:]]+', ' ', 'g')), '@'))
$$;
-- Lower rank means a better prefix match. Substring matches remain discoverable.
create or replace function public.student_search_rank_v1(p_username text, p_name text, p_term text)
returns integer language sql immutable parallel safe security invoker set search_path='' as $$
 with n as (select public.student_search_normalize_v1(p_username) as username,public.student_search_normalize_v1(p_name) as name,public.student_search_normalize_v1(p_term) as term)
 select case when term='' then 0
 when username=term then 0 when strpos(username,term)=1 then 1
 when strpos(name,term)=1 or strpos(name,' '||term)>0 then 2
 when strpos(username,term)>0 or strpos(name,term)>0 then 3 else 4 end from n
$$;
revoke all on function public.student_search_normalize_v1(text),public.student_search_rank_v1(text,text,text) from public,anon;
grant execute on function public.student_search_normalize_v1(text),public.student_search_rank_v1(text,text,text) to authenticated,service_role;

CREATE OR REPLACE FUNCTION public.student_search_accounts_v1(p_term text)
 RETURNS TABLE(id uuid, full_name text, username text, avatar_url text, governorate text, role text, is_verified boolean, verification_color text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with q as (select public.student_search_normalize_v1(left(coalesce(p_term,''),120)) as term, exists(select 1 from public.student_preview_flags_v1 where feature_key='verified_priority' and (state='active' or (state='scheduled' and launch_at<=now()))) priority)
 select p.id,p.full_name,p.username,p.avatar_url,case when p.account_status='private' and p.id<>auth.uid() then null else p.governorate end,p.role,p.is_verified,p.verification_color
 from public.profiles p cross join q
 where auth.uid() is not null and public.student_beta_chat_account_allowed() and length(q.term)>0 and nullif(btrim(p.username),'') is not null
 and (p.id=auth.uid() or not coalesce(public.student_is_blocked_with(p.id),true))
 and public.student_search_rank_v1(p.username,p.full_name,q.term)<4
 order by public.student_search_rank_v1(p.username,p.full_name,q.term),(q.priority and coalesce(p.is_verified,false)) desc,lower(p.username),p.id
 limit 30
$function$;

CREATE OR REPLACE FUNCTION public.student_preview_chat_people_v1(p_term text DEFAULT ''::text, p_limit integer DEFAULT 60)
 RETURNS TABLE(id uuid, full_name text, username text, avatar_url text, role text, is_verified boolean, verification_color text, profile_completed_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with q as (
   select public.student_search_normalize_v1(left(coalesce(p_term,''),120)) as term,
     exists(select 1 from public.student_preview_flags_v1 where feature_key='verified_priority' and (state='active' or (state='scheduled' and launch_at<=now()))) priority
 )
 select p.id,p.full_name,p.username,p.avatar_url,p.role,p.is_verified,p.verification_color,p.profile_completed_at
 from public.profiles p cross join q
 where auth.uid() is not null and public.student_beta_chat_account_allowed()
   and p.id<>auth.uid()
   and not coalesce(public.student_is_blocked_with(p.id),true)
   and (nullif(btrim(p.full_name),'') is not null or nullif(btrim(p.username),'') is not null)
   and public.student_search_rank_v1(p.username,p.full_name,q.term)<4
 order by public.student_search_rank_v1(p.username,p.full_name,q.term),
  (q.priority and coalesce(p.is_verified,false)) desc,p.created_at desc,p.id
 limit least(greatest(coalesce(p_limit,60),1),500);
$function$;

CREATE OR REPLACE FUNCTION public.student_preview_game_search_v1(p_term text)
 RETURNS TABLE(id uuid, username text, full_name text, avatar_url text, online boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m uuid:=student_preview_games_private.me(); term text:=public.student_search_normalize_v1(left(coalesce(p_term,''),120));
 priority boolean:=exists(select 1 from public.student_preview_flags_v1 where feature_key='verified_priority' and (state='active' or (state='scheduled' and launch_at<=now())));
begin
 if term='' then return;end if;
 return query
 select p.id,p.username,p.full_name,p.avatar_url,student_preview_games_private.is_online(p.id)
 from public.profiles p join auth.users u on u.id=p.id
 where p.id<>m and nullif(btrim(p.username),'') is not null
 and (u.banned_until is null or u.banned_until<=statement_timestamp())
 and not coalesce(public.student_is_blocked_with(p.id),true)
 and public.student_search_rank_v1(p.username,p.full_name,term)<4
 order by public.student_search_rank_v1(p.username,p.full_name,term),student_preview_games_private.is_online(p.id) desc,(priority and coalesce(p.is_verified,false)) desc,lower(p.username),p.id
 limit 30;
end $function$;

CREATE OR REPLACE FUNCTION public.student_preview_chat_discover(p_query text)
 RETURNS TABLE(id uuid, kind text, title text, description text, avatar_url text, member_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 select c.id,c.kind,c.title,c.description,c.avatar_url,(select count(*) from public.chat_members m where m.conversation_id=c.id and not m.is_banned) from public.chat_conversations c
 where student_preview_chat_private.active(auth.uid()) and c.kind in ('group','channel') and c.is_public and length(public.student_search_normalize_v1(coalesce(p_query,''))) between 1 and 100 and strpos(public.student_search_normalize_v1(c.title),public.student_search_normalize_v1(p_query))>0 and not exists(select 1 from public.chat_members m where m.conversation_id=c.id and m.user_id=auth.uid()) order by c.updated_at desc limit 30
$function$;

CREATE OR REPLACE FUNCTION public.student_preview_verification_list_v1(p_query text DEFAULT ''::text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q text:=public.student_search_normalize_v1(left(coalesce(p_query,''),200)); result jsonb;begin
 perform student_admin_private.require_admin();
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from (
 select p.id,p.full_name,p.username,p.role,p.is_verified,p.verification_color from public.profiles p
 where public.student_search_rank_v1(p.username,p.full_name,q)<4
 order by public.student_search_rank_v1(p.username,p.full_name,q),p.created_at desc,p.id limit least(greatest(coalesce(p_limit,30),1),60) offset greatest(coalesce(p_offset,0),0))x;
 return result;end$function$;

CREATE OR REPLACE FUNCTION public.student_cosmetics_admin_people_v1(p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q text:=public.student_search_normalize_v1(left(coalesce(p_query,''),200));
begin
 perform student_earned_verification_private.require_owner();
 return coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'full_name',s.full_name,'username',s.username)) from (
   select p.id,p.full_name,p.username
   from public.profiles p join auth.users u on u.id=p.id
   where q='' or p.id::text=q or public.student_search_rank_v1(p.username,p.full_name,q)<4
   order by (p.id::text=q) desc,public.student_search_rank_v1(p.username,p.full_name,q),p.created_at desc,p.id
   limit 30
 ) s),'[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.student_preview_support_candidates_v1(p_term text DEFAULT ''::text, p_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q text:=public.student_search_normalize_v1(left(coalesce(p_term,''),120));result jsonb;
begin
 perform student_preview_admin_private.require('settings');
 q:=trim(leading '@' from q);
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into result from (
  select p.id,p.full_name,p.username,p.avatar_url,coalesce(st.role,p.role,'student') role
  from public.profiles p join auth.users u on u.id=p.id left join student_preview_admin_private.staff st on st.user_id=p.id
  where nullif(btrim(p.username),'') is not null and (u.banned_until is null or u.banned_until<=now())
  and (p_id is null or p.id=p_id) and public.student_search_rank_v1(p.username,p.full_name,q)<4
  order by public.student_search_rank_v1(p.username,p.full_name,q),case when p.role='admin' then 0 when st.role is not null then 1 else 2 end,lower(p.username),p.id limit 25
 ) x;
 return result;
end $function$;

CREATE OR REPLACE FUNCTION student_preview_admin_private.data(p_section text, p_query text DEFAULT ''::text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q text:=public.student_search_normalize_v1(left(coalesce(p_query,''),200)); n int:=greatest(1,least(coalesce(p_limit,30),100)); o int:=greatest(0,least(coalesce(p_offset,0),100000)); r jsonb;begin
 perform student_preview_admin_private.require(case p_section when 'people' then 'users' else p_section end);
 case p_section
 when 'overview' then
 select jsonb_build_object('users',(select count(*) from public.profiles),'active',(select count(*) from public.profiles where last_active_at>=now()-interval '5 minutes'),'new',(select count(*) from public.profiles where created_at>=now()-interval '24 hours'),'flags',(select count(*) from public.student_preview_flags_v1 where state='active' or state='scheduled' and launch_at<=now()),'reports',(select count(*) from (select id from public.student_user_reports where status not in ('closed','reviewed','resolved') union all select id from public.reel_reports where not exists(select 1 from student_admin_private.report_decisions d where d.kind='legacy_reel' and d.report_id=reel_reports.id) union all select id from student_admin_private.content_reports where kind<>'group_message' and not exists(select 1 from student_admin_private.report_decisions d where d.kind='content' and d.report_id=content_reports.id)) x),'interactions',(select count(*) from public.post_likes where created_at>=now()-interval '24 hours')+(select count(*) from public.comments where created_at>=now()-interval '24 hours')) into r;
 when 'users','profiles' then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]') into r from (select p.id,p.username,p.full_name,p.role,p.governorate,p.avatar_url,p.created_at,coalesce(u.banned_until>now(),false) banned,i.identity_locked_until from public.profiles p join auth.users u on u.id=p.id left join student_identity_private.identity_state i on i.user_id=p.id where (q='' or strpos(public.student_search_normalize_v1(coalesce(p.username,'')||' '||coalesce(p.full_name,'')||' '||coalesce(p.governorate,'')),q)>0) and (p_section<>'profiles' or i.identity_locked_until>now()) order by public.student_search_rank_v1(p.username,p.full_name,q),p.created_at desc,p.id limit n offset o)x;
 when 'roles' then select coalesce(jsonb_agg(to_jsonb(s)),'[]') into r from student_preview_admin_private.staff s;
 when 'audit' then select coalesce(jsonb_agg(to_jsonb(x)),'[]') into r from(select id,admin_id,action,target_type,target_id,created_at from public.student_admin_audit_log_v21 order by created_at desc,id limit n offset o)x;
 when 'errors' then select coalesce(jsonb_agg(to_jsonb(x)),'[]') into r from(select e.id,e.code,e.component,e.app_version,e.created_at,case when v.id is null then 'open' else 'reviewed' end status from student_admin_private.client_errors e left join student_preview_admin_private.reviewed_errors v on v.id=e.id order by e.created_at desc,e.id limit n offset o)x;
 when 'reports' then select coalesce(jsonb_agg(to_jsonb(x)),'[]') into r from(select * from (
 select r.id,'user'::text kind,r.reported_user_id::text target_id,r.reporter_id,r.reason,coalesce(d.status,r.status) status,r.created_at,null::text content_excerpt from public.student_user_reports r left join student_admin_private.report_decisions d on d.kind='user' and d.report_id=r.id
 union all select r.id,'reel',r.reel_id::text,r.user_id,r.reason,coalesce(d.status,'open'),r.created_at,left(v.caption,500) from public.reel_reports r left join public.reels v on v.id=r.reel_id left join student_admin_private.report_decisions d on d.kind='legacy_reel' and d.report_id=r.id
 union all select r.id,r.kind,r.target_id,r.reporter_id,r.reason,coalesce(d.status,'open'),r.created_at,case r.kind when 'post' then (select left(p.content,500) from public.posts p where p.id::text=r.target_id) when 'reel' then (select left(v.caption,500) from public.reels v where v.id::text=r.target_id) when 'direct_message' then (select left(m.body,500) from public.chat_messages m where m.id::text=r.target_id) end from student_admin_private.content_reports r left join student_admin_private.report_decisions d on d.kind='content' and d.report_id=r.id where r.kind in ('post','reel','direct_message','user')
 ) z where q='' or strpos(public.student_search_normalize_v1(kind||' '||status||' '||coalesce(reason,'')),q)>0 order by (status='open') desc,created_at desc,id limit n offset o)x;
 when 'content' then select coalesce(jsonb_agg(to_jsonb(x)),'[]') into r from(select id,user_id,content,moderation_status,deleted_at,created_at from public.posts where deleted_at is null and (q='' or strpos(public.student_search_normalize_v1(content),q)>0) order by created_at desc,id limit n offset o)x;
 else raise exception 'unknown_section';end case;return r;
end $function$;

CREATE OR REPLACE FUNCTION student_preview_admin_private.community_list(p_query text, p_status text, p_limit integer, p_offset integer, p_post uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q text:=public.student_search_normalize_v1(left(coalesce(p_query,''),200)); r jsonb;
begin
 perform student_preview_admin_private.require('content');
 if p_status not in ('all','approved','hidden','deleted') then raise exception 'invalid_status';end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) into r from (
 select p.id,p.user_id,p.content,p.media_url,p.media_type,p.post_type,p.moderation_status,p.deleted_at,p.created_at,
 pr.full_name,pr.username,pr.avatar_url,pr.is_verified,pr.verification_color,
 (select count(*) from public.post_likes l where l.post_id=p.id) likes,
 (select count(*) from public.comments c where c.post_id=p.id and c.deleted_at is null) comments
 from public.posts p left join public.profiles pr on pr.id=p.user_id
 where (p_post is null or p.id=p_post) and
 (p_status='all' or p_status='approved' and p.deleted_at is null and p.moderation_status='approved'
 or p_status='hidden' and p.deleted_at is null and p.moderation_status is distinct from 'approved'
 or p_status='deleted' and p.deleted_at is not null)
 and (q='' or strpos(public.student_search_normalize_v1(p.content),q)>0 or public.student_search_rank_v1(pr.username,pr.full_name,q)<4 or p.id::text=q)
 order by p.created_at desc,p.id desc limit greatest(1,least(coalesce(p_limit,20),50)) offset greatest(0,coalesce(p_offset,0))
 )x; return r;
end $function$;

-- Dictionary and course materials: same published/active rows, projection,
-- invoker permissions and caps as the previous direct table queries.
create or replace function public.student_search_words_folded_v1(p_term text)
returns table(id uuid,word text,meaning_ar text,level text,part_of_speech text,example_en text,example_ar text)
language sql stable security invoker set search_path='' as $$
 with q as (select public.student_search_normalize_v1(left(coalesce(p_term,''),120)) term)
 select w.id,w.word,w.meaning_ar,w.level,w.part_of_speech,w.example_en,w.example_ar from public.english_vocabulary w cross join q
 where auth.uid() is not null and q.term<>'' and w.is_active
 and (public.student_search_rank_v1(w.word,w.meaning_ar,q.term)<4
 or strpos(public.student_search_normalize_v1(w.example_en),q.term)>0
 or strpos(public.student_search_normalize_v1(w.example_ar),q.term)>0)
 order by public.student_search_rank_v1(w.word,w.meaning_ar,q.term),w.source_rank asc nulls last,w.id limit 60
$$;
create or replace function public.student_search_materials_folded_v1(p_term text)
returns table(id uuid,title text,description text,material_type text,file_url text,external_url text,file_name text,mime_type text)
language sql stable security invoker set search_path='' as $$
 with q as (select public.student_search_normalize_v1(left(coalesce(p_term,''),120)) term)
 select m.id,m.title,m.description,m.material_type,m.file_url,m.external_url,m.file_name,m.mime_type from public.education_materials m cross join q
 where auth.uid() is not null and q.term<>'' and m.status='published'
 and (strpos(public.student_search_normalize_v1(m.title),q.term)>0 or strpos(public.student_search_normalize_v1(m.description),q.term)>0)
 order by case when strpos(public.student_search_normalize_v1(m.title),q.term)=1 then 0 else 1 end,m.created_at desc,m.id limit 40
$$;
revoke all on function public.student_search_words_folded_v1(text),public.student_search_materials_folded_v1(text) from public,anon;
grant execute on function public.student_search_words_folded_v1(text),public.student_search_materials_folded_v1(text) to authenticated;
commit;

