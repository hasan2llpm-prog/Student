do $$
declare ids uuid[]; candidate uuid; n int; i int; j int; room uuid; x jsonb; q jsonb; mode text; expected text; aa text; unauthorized boolean; nid uuid; push_result jsonb;
begin
 ids:='{}'::uuid[];
 for candidate in select p.id from public.profiles p join auth.users u on u.id=p.id where p.account_status='public' and (u.banned_until is null or u.banned_until<=now()) order by p.id limit 100 loop
  if not exists(select 1 from unnest(ids) a where not student_group_games.compatible(a,candidate)) then ids:=array_append(ids,candidate);end if;
  exit when cardinality(ids)=5;
 end loop;
 if cardinality(ids)<5 then raise exception 'test_accounts_unavailable';end if;
 for i in 1..5 loop insert into student_preview_games_private.presence values(ids[i],gen_random_uuid(),clock_timestamp()+interval '5 minutes');end loop;
 for n in 2..4 loop
  mode:=case n when 2 then 'guess' when 3 then 'context' else 'duel' end;
  perform set_config('request.jwt.claim.sub',ids[1]::text,true);
  x:=public.student_group_game_action_v1('create',null,mode);room:=(x->>'id')::uuid;
  if jsonb_array_length(x->'players')<>1 then raise exception 'create_failed';end if;
  for i in 2..n loop
   x:=public.student_group_game_action_v1('invite',room,null,ids[i]);
   if jsonb_array_length(x->'players')<>i then raise exception 'invite_failed';end if;
   select id into nid from public.notifications where kind='game_invite' and reference_type='game_group' and reference_id=room and user_id=ids[i] and actor_id=ids[1];
   if nid is null then raise exception 'missing_invite_notice';end if;
   perform set_config('request.jwt.claim.role','service_role',true);
   push_result:=student_push_private.resolve(nid);
   if push_result is null or push_result->>'link'<>'game_group/'||room or push_result->>'user_id'<>ids[i]::text then raise exception 'invite_push_failed';end if;
   perform set_config('request.jwt.claim.role','authenticated',true);
  end loop;
  if n=2 then x:=public.student_group_game_action_v1('invite',room,null,ids[3]);end if;
  if n=4 then
   unauthorized:=false;begin x:=public.student_group_game_action_v1('invite',room,null,ids[5]);exception when others then unauthorized:=sqlerrm='game_room_full';end;
   if not unauthorized then raise exception 'cap_failed';end if;
  end if;
  perform set_config('request.jwt.claim.sub',ids[5]::text,true);
  unauthorized:=false;begin x:=public.student_group_game_action_v1('snapshot',room);exception when insufficient_privilege then unauthorized:=true;end;
  if not unauthorized then raise exception 'privacy_failed';end if;
  for i in 2..n loop
   perform set_config('request.jwt.claim.sub',ids[i]::text,true);
   x:=public.student_group_game_action_v1('join',room);
   if x->>'status'<>'waiting' or x->>'my_state'<>'joined' then raise exception 'join_failed';end if;
  end loop;
  for i in 1..n loop
   perform set_config('request.jwt.claim.sub',ids[i]::text,true);
   x:=public.student_group_game_action_v1('ready',room);
   if i<n and x->>'status'<>'waiting' then raise exception 'premature_start';end if;
  end loop;
  if x->>'status'<>'active' or jsonb_array_length(x->'players')<>n or jsonb_array_length(x->'questions')<>10 then raise exception 'start_failed';end if;
  if (x->'questions'->0) ? 'correct' or (x->'questions'->0) ? 'word' then raise exception 'answer_key_exposed';end if;
  for i in 1..n loop
   perform set_config('request.jwt.claim.sub',ids[i]::text,true);
   for j in 0..9 loop
    select question into q from student_group_games.questions where room_id=room and position=j;
    aa:=case when q->>'kind'='letters' then q->>'word' else q->>'correct' end;
    x:=public.student_group_game_action_v1('answer',room,null,null,j,aa);
    if jsonb_array_length(x->'my_answers')<>j+1 then raise exception 'answer_failed';end if;
    if j=0 then
     x:=public.student_group_game_action_v1('answer',room,null,null,j,aa);
     if jsonb_array_length(x->'my_answers')<>1 then raise exception 'idempotence_failed';end if;
    end if;
   end loop;
  end loop;
  if x->>'status'<>'finished' or exists(select 1 from jsonb_array_elements(x->'players') p where (p->>'score')::int<>10) then raise exception 'scoring_failed';end if;
  if n=2 then
   perform set_config('request.jwt.claim.sub',ids[3]::text,true);
   x:=public.student_group_game_action_v1('snapshot',room);
   if x->>'status'<>'cancelled' or jsonb_array_length(x->'questions')<>0 then raise exception 'pending_invite_leak';end if;
  end if;
 end loop;
 if has_function_privilege('anon','public.student_group_game_action_v1(text,uuid,text,uuid,int,text)','execute') or has_table_privilege('authenticated','student_group_games.questions','select') or has_table_privilege('authenticated','public.student_group_game_signal_v1','update') then raise exception 'acl_failed';end if;
end $$;
