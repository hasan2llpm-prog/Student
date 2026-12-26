// Keep server scoring key identical to the device's static bank.
import {placementBank} from '../src/placementBank.v2.ts'
import {writeFileSync} from 'node:fs'
const bank=JSON.stringify(placementBank.map(({id,level,skill,accepted})=>({id,level,skill,accepted})))
const sql=`-- Student diagnostic assessment v2. Server recalculates the score from known question IDs.
-- v1 is deliberately preserved for older installed clients; no existing learning data is reset.
create or replace function public.student_preview_save_placement_v2(p_answers jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 bank constant jsonb:='$BANK$';
 bands text[]:=array['A1','A2','B1','B2','C1','C2'];
 q jsonb; a jsonb; id text; v text; s text; band int; hit int; i int; group_key text;
 seen jsonb:='{}'::jsonb; total int:=0; attempted int:=0; correct_band int[]:=array[0,0,0,0,0,0]; attempted_band int[]:=array[0,0,0,0,0,0];
 grammars int[]:=array[0,0,0,0,0,0]; vocabs int[]:=array[0,0,0,0,0,0]; best int:=1; gb int:=1; vb int:=1; active boolean:=true; ga boolean:=true; va boolean:=true; p record;
begin
 if auth.uid() is null then raise exception 'auth_required';end if;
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
  total:=total+hit; attempted:=attempted+1;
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
 return to_jsonb(p);
end $$;
revoke all on function public.student_preview_save_placement_v2(jsonb) from public,anon;
grant execute on function public.student_preview_save_placement_v2(jsonb) to authenticated;
`.replace('$BANK$',bank.replace(/'/g,"''"))
writeFileSync(new URL('../../production-migration/student-placement-diagnostic-v2.sql',import.meta.url),sql)
