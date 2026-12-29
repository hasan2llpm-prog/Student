-- Personal notebook. No task reward, social feed, public profile, or admin reads.
create schema if not exists student_grades_private;
revoke all on schema student_grades_private from public, anon, authenticated, service_role;
grant usage on schema student_grades_private to authenticated;

create table if not exists student_grades_private.locks(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 pin_hash text, failures smallint not null default 0 check(failures between 0 and 5),
 maxima jsonb not null default '{}'::jsonb,
 blocked_until timestamptz, token_hash bytea, token_expires timestamptz, session_id text
);
create table if not exists student_grades_private.rows(
 user_id uuid not null references public.profiles(id) on delete cascade,
 id uuid not null, mode text not null check(mode in ('student','teacher')),
 label text not null check(char_length(label) between 1 and 120),
 section text not null default '' check(char_length(section)<=120),
 grades jsonb not null check(jsonb_typeof(grades)='object'),
 version integer not null default 1 check(version>0),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 primary key(user_id,id)
);
alter table student_grades_private.locks enable row level security;
alter table student_grades_private.rows enable row level security;
revoke all on all tables in schema student_grades_private from public,anon,authenticated,service_role;
create index if not exists student_grades_rows_owner_mode on student_grades_private.rows(user_id,mode,updated_at desc);
create or replace function student_grades_private.command(p_action text,p_token text,p_pin text,p_new_pin text,p_mode text,p_row jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=student_earned_verification_private.require_user(); cfg student_grades_private.locks%rowtype;
 roles text[]; role_name text; sess text:=auth.jwt()->>'session_id'; tok text; valid_token boolean;
 keys text[]; v_maxima jsonb; item_key text; value jsonb; normalized jsonb:='{}'; val numeric; rowid uuid; label_text text; section_text text;
 expected_version integer; outrow student_grades_private.rows%rowtype;
begin
 if not student_earned_verification_private.flag_enabled('private_grades') then raise exception 'grades_disabled' using errcode='42501';end if;
 select lower(role) into role_name from public.profiles where id=u;
 roles:=case when role_name='admin' then array['student','teacher'] when role_name='teacher' then array['teacher'] else array['student'] end;
 insert into student_grades_private.locks(user_id) values(u) on conflict do nothing;
 select * into cfg from student_grades_private.locks where user_id=u for update;
 if p_action='status' then return jsonb_build_object('pin_enabled',cfg.pin_hash is not null,'modes',roles);end if;
 valid_token:=cfg.pin_hash is null or coalesce(p_token ~ '^[a-f0-9]{64}$' and cfg.token_hash=extensions.digest(p_token,'sha256') and cfg.token_expires>clock_timestamp() and sess is not null and cfg.session_id=sess,false);
 if p_action='lock' then
  if cfg.pin_hash is not null and valid_token then update student_grades_private.locks set token_hash=null,token_expires=null,session_id=null where user_id=u;end if;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='unlock' or p_action in ('set_pin','remove_pin') then
  if p_action='unlock' and cfg.pin_hash is null then return jsonb_build_object('ok',true,'pin_enabled',false);end if;
  if p_action<>'unlock' and not valid_token then return jsonb_build_object('error','locked');end if;
  if p_action='set_pin' and (p_new_pin is null or p_new_pin !~ '^[0-9]{6,12}$') then return jsonb_build_object('error','invalid_pin');end if;
  if cfg.pin_hash is not null then
   if cfg.blocked_until>clock_timestamp() then return jsonb_build_object('error','rate_limited','retry_after',ceil(extract(epoch from cfg.blocked_until-clock_timestamp())));end if;
   if p_pin is null or p_pin !~ '^[0-9]{6,12}$' or extensions.crypt(p_pin,cfg.pin_hash)<>cfg.pin_hash then
    update student_grades_private.locks set failures=least(5,case when blocked_until is not null and blocked_until<=clock_timestamp() then 1 else failures+1 end),blocked_until=case when (blocked_until is null and failures>=4) then clock_timestamp()+interval '5 minutes' else null end where user_id=u returning * into cfg;
    return jsonb_build_object('error',case when cfg.blocked_until is not null then 'rate_limited' else 'wrong_pin' end,'retry_after',case when cfg.blocked_until is not null then 300 else 0 end);
   end if;
  end if;
  if p_action='remove_pin' then
   update student_grades_private.locks set pin_hash=null,failures=0,blocked_until=null,token_hash=null,token_expires=null,session_id=null where user_id=u;
   return jsonb_build_object('ok',true,'pin_enabled',false);
  end if;
  if sess is null or length(sess)>100 then return jsonb_build_object('error','session_required');end if;
  tok:=encode(extensions.gen_random_bytes(32),'hex');
  update student_grades_private.locks set pin_hash=case when p_action='set_pin' then extensions.crypt(p_new_pin,extensions.gen_salt('bf',10)) else pin_hash end,
   failures=0,blocked_until=null,token_hash=extensions.digest(tok,'sha256'),token_expires=clock_timestamp()+interval '15 minutes',session_id=sess where user_id=u;
  return jsonb_build_object('ok',true,'pin_enabled',true,'token',tok);
 end if;
 if not valid_token then return jsonb_build_object('error','locked');end if;
 if p_mode is null or not p_mode=any(roles) then raise exception 'grades_mode_forbidden' using errcode='42501';end if;
 if cfg.pin_hash is not null then update student_grades_private.locks set token_expires=clock_timestamp()+interval '15 minutes' where user_id=u;end if;
 keys:=case when p_mode='student' then array['exam1','exam2','exam3','daily','final'] else array['first1','first1_daily','first2','first2_daily','midyear','second1','second1_daily','second2','second2_daily','final','absences'] end;
 select coalesce(jsonb_object_agg(k,100),'{}')||coalesce(cfg.maxima->p_mode,'{}') into v_maxima from unnest(keys) k where k<>'absences';
 if p_action='set_maxima' then
  if p_row is null or jsonb_typeof(p_row)<>'object' or octet_length(p_row::text)>4096 then raise exception 'grades_invalid';end if;
  for item_key,value in select * from jsonb_each(p_row) loop
   if not item_key=any(keys) or item_key='absences' or jsonb_typeof(value)<>'number' then raise exception 'grades_invalid';end if;
   val:=(value::text)::numeric;if val<1 or val>1000 or val<>trunc(val) then raise exception 'grades_invalid';end if;
   if exists(select 1 from student_grades_private.rows where user_id=u and mode=p_mode and (grades->>item_key)::numeric>val) then return jsonb_build_object('error','max_below_existing');end if;
   v_maxima:=v_maxima||jsonb_build_object(item_key,val);
  end loop;
  update student_grades_private.locks set maxima=jsonb_set(cfg.maxima,array[p_mode],v_maxima,true) where user_id=u;
  return jsonb_build_object('ok',true,'maxima',v_maxima);
 end if;
 if p_action='list' then
  return jsonb_build_object('maxima',v_maxima,'rows',coalesce((select jsonb_agg(jsonb_build_object('id',id,'label',label,'section',section,'grades',grades,'version',version,'updated_at',updated_at) order by created_at,id) from student_grades_private.rows where user_id=u and mode=p_mode),'[]'::jsonb));
 end if;
 if p_action not in ('save','delete') or p_row is null or jsonb_typeof(p_row)<>'object' or octet_length(p_row::text)>4096 then raise exception 'grades_invalid';end if;
 if coalesce(p_row->>'id','') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' or coalesce(p_row->>'version','') !~ '^[0-9]{1,9}$' then raise exception 'grades_invalid';end if;
 rowid:=(p_row->>'id')::uuid;expected_version:=(p_row->>'version')::integer;
 if p_action='delete' then
  delete from student_grades_private.rows where user_id=u and id=rowid and mode=p_mode and version=expected_version;
  return jsonb_build_object('ok',found,'error',case when found then null else 'conflict' end);
 end if;
 label_text:=trim(coalesce(p_row->>'label',''));section_text:=trim(coalesce(p_row->>'section',''));
 if char_length(label_text) not between 1 and 120 or char_length(section_text)>120 or jsonb_typeof(p_row->'grades') is distinct from 'object' then raise exception 'grades_invalid';end if;

 for item_key,value in select * from jsonb_each(p_row->'grades') loop
  if not item_key=any(keys) then raise exception 'grades_invalid';end if;
  if value='null'::jsonb then continue;end if;
  if jsonb_typeof(value)<>'number' then raise exception 'grades_invalid';end if;
  val:=(value::text)::numeric;
  if item_key='absences' then if val<0 or val>366 or val<>trunc(val) then raise exception 'grades_invalid';end if;
  elsif val<0 or val>coalesce((v_maxima->>item_key)::numeric,100) or val<>round(val,2) then raise exception 'grades_invalid';end if;
  normalized:=normalized||jsonb_build_object(item_key,val);
 end loop;
 if expected_version=0 then
  if (select count(*) from student_grades_private.rows where user_id=u)>=1000 then raise exception 'grades_limit';end if;
  insert into student_grades_private.rows(user_id,id,mode,label,section,grades) values(u,rowid,p_mode,label_text,section_text,normalized) on conflict(user_id,id) do nothing returning * into outrow;
 else
  update student_grades_private.rows set label=label_text,section=section_text,grades=normalized,version=version+1,updated_at=clock_timestamp()
   where user_id=u and id=rowid and mode=p_mode and version=expected_version returning * into outrow;
 end if;
 if outrow.id is null then return jsonb_build_object('error','conflict');end if;
 return jsonb_build_object('ok',true,'row',jsonb_build_object('id',outrow.id,'label',outrow.label,'section',outrow.section,'grades',outrow.grades,'version',outrow.version,'updated_at',outrow.updated_at));
end $$;
revoke all on function student_grades_private.command(text,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function student_grades_private.command(text,text,text,text,text,jsonb) to authenticated;
create or replace function public.student_private_grades_v1(p_action text,p_token text default null,p_pin text default null,p_new_pin text default null,p_mode text default null,p_row jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
 select student_grades_private.command(p_action,p_token,p_pin,p_new_pin,p_mode,p_row);
$$;
revoke all on function public.student_private_grades_v1(text,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.student_private_grades_v1(text,text,text,text,text,jsonb) to authenticated;
insert into public.student_preview_flags_v1(feature_key,name,description,state,message)
values('private_grades','درجاتي','سجل الدرجات الخاص للطالب والأستاذ وقفل الأمان الاختياري','active','سيتوفر قريباً')
on conflict(feature_key) do nothing;
