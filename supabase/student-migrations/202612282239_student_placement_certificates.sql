-- Student certificates contain only verified objective outcomes, never raw answers,
-- audio, email or free writing. The score is educational, not formal CEFR certification.
create schema if not exists student_placement_private;
revoke all on schema student_placement_private from public,anon,authenticated;
create table if not exists student_placement_private.certificates(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,
 attempt_id uuid not null, learner text not null,cefr text not null check(cefr in ('A1','A2','B1','B2','C1','C2')),
 score int not null check(score between 0 and 100),skills jsonb not null check(jsonb_typeof(skills)='object'),
 completed_at timestamptz not null,result_snapshot jsonb not null,
 public_token uuid unique, published_at timestamptz,
 unique(user_id,attempt_id)
);
alter table student_placement_private.certificates enable row level security;
revoke all on student_placement_private.certificates from public,anon,authenticated;
create index if not exists placement_certificate_owner_date on student_placement_private.certificates(user_id,completed_at desc);
create index if not exists placement_certificate_published on student_placement_private.certificates(published_at desc) where published_at is not null;
create unique index if not exists placement_certificate_one_published on student_placement_private.certificates(user_id) where published_at is not null;
insert into public.student_preview_flags_v1(feature_key,name,description,state)
 values('placement_certificate','شهادة Student','شهادة تقييم تعليمية قابلة للتنزيل مع رمز تحقق','active'),
 ('placement_certificate_achievements','إنجازات تقييم اللغة','شريط إنجازات الشهادات المنشورة بموافقة الطالب','active')
 on conflict(feature_key) do nothing;
-- Student diagnostic assessment v2. Server recalculates the score from known question IDs.
-- v1 is deliberately preserved for older installed clients; no existing learning data is reset.
create or replace function public.student_preview_save_placement_certificate_v1(p_answers jsonb,p_attempt uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 bank constant jsonb:='[{"id":"v2-001","level":"A1","skill":"grammar","accepted":["is"]},{"id":"v2-002","level":"A1","skill":"grammar","accepted":["are"]},{"id":"v2-003","level":"A1","skill":"vocabulary","accepted":["late"]},{"id":"v2-004","level":"A1","skill":"vocabulary","accepted":["full"]},{"id":"v2-005","level":"A1","skill":"reading","accepted":["The market"]},{"id":"v2-006","level":"A1","skill":"reading","accepted":["Tea"]},{"id":"v2-007","level":"A1","skill":"listening","accepted":["Nine"]},{"id":"v2-008","level":"A1","skill":"listening","accepted":["Blue"]},{"id":"v2-009","level":"A1","skill":"writing","accepted":["study"]},{"id":"v2-010","level":"A1","skill":"writing","accepted":["plays"]},{"id":"v2-011","level":"A2","skill":"grammar","accepted":["yet"]},{"id":"v2-012","level":"A2","skill":"grammar","accepted":["farther"]},{"id":"v2-013","level":"A2","skill":"vocabulary","accepted":["repair"]},{"id":"v2-014","level":"A2","skill":"vocabulary","accepted":["start"]},{"id":"v2-015","level":"A2","skill":"reading","accepted":["The weather was bad"]},{"id":"v2-016","level":"A2","skill":"reading","accepted":["Show their tickets"]},{"id":"v2-017","level":"A2","skill":"listening","accepted":["To cancel an appointment"]},{"id":"v2-018","level":"A2","skill":"listening","accepted":["An umbrella"]},{"id":"v2-019","level":"A2","skill":"writing","accepted":["missed"]},{"id":"v2-020","level":"A2","skill":"writing","accepted":["larger"]},{"id":"v2-021","level":"B1","skill":"grammar","accepted":["will stay"]},{"id":"v2-022","level":"B1","skill":"grammar","accepted":["were having"]},{"id":"v2-023","level":"B1","skill":"vocabulary","accepted":["dependable"]},{"id":"v2-024","level":"B1","skill":"vocabulary","accepted":["Unwilling to act"]},{"id":"v2-025","level":"B1","skill":"reading","accepted":["Take short breaks"]},{"id":"v2-026","level":"B1","skill":"reading","accepted":["To help students revise"]},{"id":"v2-027","level":"B1","skill":"listening","accepted":["The train was cancelled"]},{"id":"v2-028","level":"B1","skill":"listening","accepted":["The conclusion"]},{"id":"v2-029","level":"B1","skill":"writing","accepted":["would cycle","''d cycle"]},{"id":"v2-030","level":"B1","skill":"writing","accepted":["have finished","''ve finished"]},{"id":"v2-031","level":"B2","skill":"grammar","accepted":["had been checked"]},{"id":"v2-032","level":"B2","skill":"grammar","accepted":["had paid"]},{"id":"v2-033","level":"B2","skill":"vocabulary","accepted":["mitigate"]},{"id":"v2-034","level":"B2","skill":"vocabulary","accepted":["credible"]},{"id":"v2-035","level":"B2","skill":"reading","accepted":["How tools are used matters"]},{"id":"v2-036","level":"B2","skill":"reading","accepted":["The survey might not represent everyone"]},{"id":"v2-037","level":"B2","skill":"listening","accepted":["Wait for more evidence"]},{"id":"v2-038","level":"B2","skill":"listening","accepted":["It lacked a realistic timetable"]},{"id":"v2-039","level":"B2","skill":"writing","accepted":["had been prepared"]},{"id":"v2-040","level":"B2","skill":"writing","accepted":["would submit"]},{"id":"v2-041","level":"C1","skill":"grammar","accepted":["do we encounter"]},{"id":"v2-042","level":"C1","skill":"grammar","accepted":["be"]},{"id":"v2-043","level":"C1","skill":"vocabulary","accepted":["Apparently"]},{"id":"v2-044","level":"C1","skill":"vocabulary","accepted":["Cursory"]},{"id":"v2-045","level":"C1","skill":"reading","accepted":["Between intention and actual effect"]},{"id":"v2-046","level":"C1","skill":"reading","accepted":["The author favors cautious interpretation"]},{"id":"v2-047","level":"C1","skill":"listening","accepted":["Necessary but insufficient"]},{"id":"v2-048","level":"C1","skill":"listening","accepted":["The evidence may not support the broad conclusion"]},{"id":"v2-049","level":"C1","skill":"writing","accepted":["did they notice"]},{"id":"v2-050","level":"C1","skill":"writing","accepted":["should you reveal"]},{"id":"v2-051","level":"C2","skill":"grammar","accepted":["to be"]},{"id":"v2-052","level":"C2","skill":"grammar","accepted":["is"]},{"id":"v2-053","level":"C2","skill":"vocabulary","accepted":["Uncompromising"]},{"id":"v2-054","level":"C2","skill":"vocabulary","accepted":["specious"]},{"id":"v2-055","level":"C2","skill":"reading","accepted":["The reform’s apparent success concealed a shift in inequality"]},{"id":"v2-056","level":"C2","skill":"reading","accepted":["The measure creates the behavior it claims to evaluate"]},{"id":"v2-057","level":"C2","skill":"listening","accepted":["It wrongly presents two potentially compatible aims as mutually exclusive"]},{"id":"v2-058","level":"C2","skill":"listening","accepted":["A useful model is not necessarily a literal description"]},{"id":"v2-059","level":"C2","skill":"writing","accepted":["would have reconsidered"]},{"id":"v2-060","level":"C2","skill":"writing","accepted":["had she left"]},{"id":"v2-img-1","level":"A1","skill":"image","accepted":["apple"]},{"id":"v2-img-2","level":"A1","skill":"image","accepted":["bicycle"]},{"id":"v2-img-3","level":"A1","skill":"image","accepted":["umbrella"]},{"id":"v2-img-4","level":"A1","skill":"image","accepted":["clock"]},{"id":"v2-img-5","level":"A2","skill":"image","accepted":["scissors"]},{"id":"v2-img-6","level":"A2","skill":"image","accepted":["lighthouse"]}]';
 bands text[]:=array['A1','A2','B1','B2','C1','C2'];
 q jsonb; a jsonb; id text; v text; s text; band int; hit int; i int; group_key text;
 seen jsonb:='{}'::jsonb; total int:=0; attempted int:=0; correct_band int[]:=array[0,0,0,0,0,0]; attempted_band int[]:=array[0,0,0,0,0,0];
 grammars int[]:=array[0,0,0,0,0,0]; vocabs int[]:=array[0,0,0,0,0,0]; best int:=1; gb int:=1; vb int:=1; active boolean:=true; ga boolean:=true; va boolean:=true; p record; credential uuid; learner text; skill_hits jsonb:='{}'; existing jsonb;
begin
 if auth.uid() is null then raise exception 'auth_required';end if;
 if p_attempt is null then raise exception 'invalid_attempt';end if;
 if not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='placement' and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp()))) then raise exception 'placement_disabled';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text,82001));
 select result_snapshot into existing from student_placement_private.certificates where user_id=auth.uid() and attempt_id=p_attempt;
 if found then return existing;end if;
 if jsonb_typeof(p_answers) is distinct from 'array' then raise exception 'invalid_assessment';end if;
 if jsonb_array_length(p_answers)<>32 then raise exception 'invalid_assessment';end if;
 for a in select value from jsonb_array_elements(p_answers) loop
  if jsonb_typeof(a) is distinct from 'object' or not(a ? 'id' and a ? 'value') or jsonb_typeof(a->'id') is distinct from 'string' then raise exception 'invalid_answer';end if;
  id:=a->>'id';
  select b.value into q from jsonb_array_elements(bank) b where b.value->>'id'=id;
  if q is null then raise exception 'invalid_answer';end if;
  s:=q->>'skill'; band:=array_position(bands,q->>'level');
  group_key:=q->>'level'||':'||s;
  if seen ? group_key then raise exception 'invalid_assessment';end if;
  seen:=seen||jsonb_build_object(group_key,true);
  -- Null answers are permitted only for unavailable listening playback.
  if jsonb_typeof(a->'value')='null' and s='listening' then continue;end if;
  if jsonb_typeof(a->'value') is distinct from 'string' or length(a->>'value')>200 then raise exception 'invalid_answer';end if;
  v:=lower(btrim(regexp_replace(replace(replace(a->>'value','‘',chr(39)),'’',chr(39)),'[[:space:]]+',' ','g')));
  hit:=exists(select 1 from jsonb_array_elements_text(q->'accepted') x where lower(btrim(regexp_replace(replace(replace(x,'‘',chr(39)),'’',chr(39)),'[[:space:]]+',' ','g')))=v)::int;
  total:=total+hit; attempted:=attempted+1; skill_hits:=jsonb_set(skill_hits,array[s],to_jsonb(coalesce((skill_hits->>s)::int,0)+hit),true);
  if s<>'image' then
   correct_band[band]:=correct_band[band]+hit;
   attempted_band[band]:=attempted_band[band]+1;
   if s='grammar' then grammars[band]:=hit;elsif s='vocabulary' then vocabs[band]:=hit;end if;
  end if;
 end loop;
 for i in 1..6 loop
  if not(seen ? (bands[i]||':grammar') and seen ? (bands[i]||':vocabulary') and seen ? (bands[i]||':reading') and seen ? (bands[i]||':listening') and seen ? (bands[i]||':writing')) then raise exception 'invalid_assessment';end if;
  if active and correct_band[i]>=ceil(attempted_band[i]*0.7) then best:=i;else active:=false;end if;
  if ga and grammars[i]=1 then gb:=i;else ga:=false;end if;
  if va and vocabs[i]=1 then vb:=i;else va:=false;end if;
 end loop;
 if not(seen ? 'A1:image' and seen ? 'A2:image') then raise exception 'invalid_assessment';end if;
 perform public.student_save_placement_result(bands[best],bands[gb],bands[vb],round(total*100.0/attempted)::int);
 select * into p from public.student_get_my_english_profile();
 -- A skipped listening question yields a useful partial result, but no complete certificate.
 if attempted<>32 or not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='placement_certificate' and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp()))) then return to_jsonb(p);end if;
 select coalesce(nullif(trim(pr.full_name),''),nullif(trim(pr.username),'')) into learner from public.profiles pr where pr.id=auth.uid();
 if learner is null then return to_jsonb(p);end if;
 credential:=gen_random_uuid();
 existing:=to_jsonb(p)||jsonb_build_object('certificate_id',credential);
 insert into student_placement_private.certificates(id,user_id,attempt_id,learner,cefr,score,skills,completed_at,result_snapshot)
 values(credential,auth.uid(),p_attempt,left(learner,180),bands[best],round(total*100.0/32)::int,skill_hits,p.placement_completed_at,existing);
 return existing;
end $$;
revoke all on function public.student_preview_save_placement_certificate_v1(jsonb,uuid) from public,anon;
grant execute on function public.student_preview_save_placement_certificate_v1(jsonb,uuid) to authenticated;

create or replace function student_placement_private.rating_v1(p_score integer)
returns text language sql immutable strict set search_path='' as $$
 select case when p_score>=90 then 'امتياز' when p_score>=80 then 'جيد جداً' when p_score>=70 then 'جيد' when p_score>=60 then 'متوسط' else 'ضعيف' end
$$;
create or replace function student_placement_private.owner_certificate_v1(c student_placement_private.certificates)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',c.id,'token',c.public_token,'name',c.learner,'level',c.cefr,'score',c.score,'rating',student_placement_private.rating_v1(c.score),'skills',c.skills,'date',c.completed_at,'published_at',c.published_at)
$$;
revoke all on function student_placement_private.rating_v1(integer),student_placement_private.owner_certificate_v1(student_placement_private.certificates) from public,anon,authenticated;

create or replace function public.student_certificate_my_v1(p_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select student_placement_private.owner_certificate_v1(c) from student_placement_private.certificates c
 where auth.uid() is not null and c.user_id=auth.uid() and (p_id is null or c.id=p_id)
 order by c.completed_at desc,c.id limit 1
$$;
create or replace function public.student_share_placement_certificate_public_v1(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c student_placement_private.certificates;
begin
 if auth.uid() is null then raise exception 'auth_required';end if;
 if not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='placement_certificate' and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp()))) then raise exception 'certificate_disabled';end if;
 update student_placement_private.certificates set public_token=coalesce(public_token,gen_random_uuid()) where id=p_id and user_id=auth.uid() returning * into c;
 if not found then raise exception 'certificate_unavailable';end if;
 return student_placement_private.owner_certificate_v1(c);
end $$;
create or replace function public.student_unshare_placement_certificate_v1(p_id uuid)
returns void language sql security definer set search_path='' as $$
 update student_placement_private.certificates set public_token=null where id=p_id and user_id=auth.uid();
$$;
-- No directory/list endpoint: only an unguessable opt-in code can resolve a record.
create or replace function public.student_verify_placement_certificate_public_v1(p_token uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('name',c.learner,'level',c.cefr,'score',c.score,'rating',student_placement_private.rating_v1(c.score),'skills',c.skills,'date',c.completed_at,'token',c.public_token)
 from student_placement_private.certificates c where c.public_token=p_token and p_token is not null
$$;
create or replace function public.student_certificate_publish_v1(p_id uuid,p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_enabled is null then raise exception 'auth_required';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text,82002));
 if not exists(select 1 from student_placement_private.certificates where id=p_id and user_id=auth.uid()) then raise exception 'certificate_unavailable';end if;
 if not p_enabled then
  update student_placement_private.certificates set published_at=null where id=p_id and user_id=auth.uid() and published_at is not null;
  return;
 end if;
 if not exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='placement_certificate_achievements' and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp()))) then raise exception 'achievement_disabled';end if;
 update student_placement_private.certificates set published_at=null where user_id=auth.uid() and id<>p_id and published_at is not null;
 update student_placement_private.certificates set published_at=coalesce(published_at,clock_timestamp()) where id=p_id and user_id=auth.uid() and published_at is null;
end $$;
create or replace function public.student_certificate_recent_v1()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('certificate_id',q.id,'user_id',q.user_id,'full_name',q.learner,'level',q.cefr,'score',q.score,'rating',student_placement_private.rating_v1(q.score),'published_at',q.published_at) order by q.published_at desc),'[]'::jsonb) from (
 select c.id,c.user_id,c.learner,c.cefr,c.score,c.published_at from student_placement_private.certificates c
 where auth.uid() is not null and c.published_at>statement_timestamp()-interval '7 days'
 and (c.user_id=auth.uid() or (not coalesce(public.student_is_blocked_with(c.user_id),true) and public.student_preview_community_visible_v1(c.user_id)))
 and exists(select 1 from public.student_preview_flags_v1 f where f.feature_key='placement_certificate_achievements' and (f.state='active' or (f.state='scheduled' and f.launch_at<=statement_timestamp())))
 order by c.published_at desc limit 15) q
$$;
revoke all on function public.student_certificate_my_v1(uuid),public.student_share_placement_certificate_public_v1(uuid),public.student_unshare_placement_certificate_v1(uuid),public.student_verify_placement_certificate_public_v1(uuid),public.student_certificate_publish_v1(uuid,boolean),public.student_certificate_recent_v1() from public,anon,authenticated;
grant execute on function public.student_certificate_my_v1(uuid),public.student_share_placement_certificate_public_v1(uuid),public.student_unshare_placement_certificate_v1(uuid),public.student_certificate_publish_v1(uuid,boolean),public.student_certificate_recent_v1() to authenticated;
grant execute on function public.student_verify_placement_certificate_public_v1(uuid) to anon,authenticated;

-- A singleton invalidation event; no names, user ids or certificate contents in realtime.
create table if not exists public.student_certificate_activity_signal_v1(singleton boolean primary key default true check(singleton),revision bigint not null default 0);
insert into public.student_certificate_activity_signal_v1(singleton) values(true) on conflict do nothing;
alter table public.student_certificate_activity_signal_v1 enable row level security;
revoke all on public.student_certificate_activity_signal_v1 from public,anon,authenticated;
grant select on public.student_certificate_activity_signal_v1 to authenticated;
create policy student_certificate_signal_read on public.student_certificate_activity_signal_v1 for select to authenticated using((select auth.uid()) is not null);
create or replace function student_placement_private.invalidate_certificate_feed_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (tg_op='UPDATE' and old.published_at is distinct from new.published_at)
 or (tg_op='DELETE' and old.published_at is not null) then
 update public.student_certificate_activity_signal_v1 set revision=revision+1 where singleton;end if;
 return null;
end $$;
revoke all on function student_placement_private.invalidate_certificate_feed_v1() from public,anon,authenticated;
create trigger student_certificate_invalidate after update of published_at or delete on student_placement_private.certificates for each row execute function student_placement_private.invalidate_certificate_feed_v1();
do $$begin
 if exists(select 1 from pg_catalog.pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='student_certificate_activity_signal_v1') then alter publication supabase_realtime add table public.student_certificate_activity_signal_v1;end if;
end $$;
