-- Student diagnostic assessment v2. Server recalculates the score from known question IDs.
-- v1 is deliberately preserved for older installed clients; no existing learning data is reset.
create or replace function public.student_preview_save_placement_v2(p_answers jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 bank constant jsonb:='[{"id":"v2-001","level":"A1","skill":"grammar","accepted":["is"]},{"id":"v2-002","level":"A1","skill":"grammar","accepted":["are"]},{"id":"v2-003","level":"A1","skill":"vocabulary","accepted":["late"]},{"id":"v2-004","level":"A1","skill":"vocabulary","accepted":["full"]},{"id":"v2-005","level":"A1","skill":"reading","accepted":["The market"]},{"id":"v2-006","level":"A1","skill":"reading","accepted":["Tea"]},{"id":"v2-007","level":"A1","skill":"listening","accepted":["Nine"]},{"id":"v2-008","level":"A1","skill":"listening","accepted":["Blue"]},{"id":"v2-009","level":"A1","skill":"writing","accepted":["study"]},{"id":"v2-010","level":"A1","skill":"writing","accepted":["plays"]},{"id":"v2-011","level":"A2","skill":"grammar","accepted":["yet"]},{"id":"v2-012","level":"A2","skill":"grammar","accepted":["farther"]},{"id":"v2-013","level":"A2","skill":"vocabulary","accepted":["repair"]},{"id":"v2-014","level":"A2","skill":"vocabulary","accepted":["start"]},{"id":"v2-015","level":"A2","skill":"reading","accepted":["The weather was bad"]},{"id":"v2-016","level":"A2","skill":"reading","accepted":["Show their tickets"]},{"id":"v2-017","level":"A2","skill":"listening","accepted":["To cancel an appointment"]},{"id":"v2-018","level":"A2","skill":"listening","accepted":["An umbrella"]},{"id":"v2-019","level":"A2","skill":"writing","accepted":["missed"]},{"id":"v2-020","level":"A2","skill":"writing","accepted":["larger"]},{"id":"v2-021","level":"B1","skill":"grammar","accepted":["will stay"]},{"id":"v2-022","level":"B1","skill":"grammar","accepted":["were having"]},{"id":"v2-023","level":"B1","skill":"vocabulary","accepted":["dependable"]},{"id":"v2-024","level":"B1","skill":"vocabulary","accepted":["Unwilling to act"]},{"id":"v2-025","level":"B1","skill":"reading","accepted":["Take short breaks"]},{"id":"v2-026","level":"B1","skill":"reading","accepted":["To help students revise"]},{"id":"v2-027","level":"B1","skill":"listening","accepted":["The train was cancelled"]},{"id":"v2-028","level":"B1","skill":"listening","accepted":["The conclusion"]},{"id":"v2-029","level":"B1","skill":"writing","accepted":["would cycle","''d cycle"]},{"id":"v2-030","level":"B1","skill":"writing","accepted":["have finished","''ve finished"]},{"id":"v2-031","level":"B2","skill":"grammar","accepted":["had been checked"]},{"id":"v2-032","level":"B2","skill":"grammar","accepted":["had paid"]},{"id":"v2-033","level":"B2","skill":"vocabulary","accepted":["mitigate"]},{"id":"v2-034","level":"B2","skill":"vocabulary","accepted":["credible"]},{"id":"v2-035","level":"B2","skill":"reading","accepted":["How tools are used matters"]},{"id":"v2-036","level":"B2","skill":"reading","accepted":["The survey might not represent everyone"]},{"id":"v2-037","level":"B2","skill":"listening","accepted":["Wait for more evidence"]},{"id":"v2-038","level":"B2","skill":"listening","accepted":["It lacked a realistic timetable"]},{"id":"v2-039","level":"B2","skill":"writing","accepted":["had been prepared"]},{"id":"v2-040","level":"B2","skill":"writing","accepted":["would submit"]},{"id":"v2-041","level":"C1","skill":"grammar","accepted":["do we encounter"]},{"id":"v2-042","level":"C1","skill":"grammar","accepted":["be"]},{"id":"v2-043","level":"C1","skill":"vocabulary","accepted":["Apparently"]},{"id":"v2-044","level":"C1","skill":"vocabulary","accepted":["Cursory"]},{"id":"v2-045","level":"C1","skill":"reading","accepted":["Between intention and actual effect"]},{"id":"v2-046","level":"C1","skill":"reading","accepted":["The author favors cautious interpretation"]},{"id":"v2-047","level":"C1","skill":"listening","accepted":["Necessary but insufficient"]},{"id":"v2-048","level":"C1","skill":"listening","accepted":["The evidence may not support the broad conclusion"]},{"id":"v2-049","level":"C1","skill":"writing","accepted":["did they notice"]},{"id":"v2-050","level":"C1","skill":"writing","accepted":["should you reveal"]},{"id":"v2-051","level":"C2","skill":"grammar","accepted":["to be"]},{"id":"v2-052","level":"C2","skill":"grammar","accepted":["is"]},{"id":"v2-053","level":"C2","skill":"vocabulary","accepted":["Uncompromising"]},{"id":"v2-054","level":"C2","skill":"vocabulary","accepted":["specious"]},{"id":"v2-055","level":"C2","skill":"reading","accepted":["The reform’s apparent success concealed a shift in inequality"]},{"id":"v2-056","level":"C2","skill":"reading","accepted":["The measure creates the behavior it claims to evaluate"]},{"id":"v2-057","level":"C2","skill":"listening","accepted":["It wrongly presents two potentially compatible aims as mutually exclusive"]},{"id":"v2-058","level":"C2","skill":"listening","accepted":["A useful model is not necessarily a literal description"]},{"id":"v2-059","level":"C2","skill":"writing","accepted":["would have reconsidered"]},{"id":"v2-060","level":"C2","skill":"writing","accepted":["had she left"]},{"id":"v2-img-1","level":"A1","skill":"image","accepted":["apple"]},{"id":"v2-img-2","level":"A1","skill":"image","accepted":["bicycle"]},{"id":"v2-img-3","level":"A1","skill":"image","accepted":["umbrella"]},{"id":"v2-img-4","level":"A1","skill":"image","accepted":["clock"]},{"id":"v2-img-5","level":"A2","skill":"image","accepted":["scissors"]},{"id":"v2-img-6","level":"A2","skill":"image","accepted":["lighthouse"]}]';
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
