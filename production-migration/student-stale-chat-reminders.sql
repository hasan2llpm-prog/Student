-- Private stale chat reminders; no automatic message removal.
create table if not exists student_preview_chat_private.stale_chat_state (
 user_id uuid not null, conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
 request_id uuid unique, prompted_at timestamptz, prompt_basis timestamptz, decision_at timestamptz,
 deleted_before timestamptz, primary key(user_id,conversation_id)
);
revoke all on student_preview_chat_private.stale_chat_state from public,anon,authenticated;
insert into public.student_preview_flags_v1(feature_key,name,description,state,message)
values('stale_chat_reminders','تذكير المحادثات القديمة','30','hidden','عدد أيام عدم فتح المحادثة؛ غيّر الوصف إلى عدد من 1 إلى 365.')
on conflict(feature_key) do nothing;
create or replace function student_preview_chat_private.stale_days() returns integer language sql stable security definer set search_path=pg_catalog as $$
 select coalesce((select case when description ~ '^[0-9]{1,3}$' then greatest(1,least(365,description::integer)) else 30 end from public.student_preview_flags_v1 where feature_key='stale_chat_reminders' and state='active'),0)
$$;
create or replace function student_preview_chat_private.stale_visible(p_thread uuid,p_at timestamptz) returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select not exists(select 1 from student_preview_chat_private.stale_chat_state s where s.user_id=auth.uid() and s.conversation_id=p_thread and s.deleted_before is not null and (p_at is null or p_at<=s.deleted_before))
$$;
revoke all on function student_preview_chat_private.stale_days() from public,anon,authenticated;
revoke all on function student_preview_chat_private.stale_visible(uuid,timestamptz) from public,anon;
grant execute on function student_preview_chat_private.stale_visible(uuid,timestamptz) to authenticated;
-- Restrict raw authenticated message reads in addition to SECURITY DEFINER history.
drop policy if exists student_stale_chat_hidden on public.chat_messages;
create policy student_stale_chat_hidden on public.chat_messages as restrictive for select to authenticated using(student_preview_chat_private.stale_visible(conversation_id,created_at));
-- Idempotently amend exact existing history/list functions; abort on unexpected schema drift.
do $patch$ declare p record; d text; old text; begin
 for p in select oid,proname from pg_proc where pronamespace='public'::regnamespace and proname in ('student_preview_chat_history','student_preview_chat_threads','student_get_messages','student_get_messages_beta_v2','student_get_conversations','student_get_conversations_beta_v2') loop
 d:=pg_get_functiondef(p.oid);old:=d;
 if d like '%student_preview_chat_private.stale_visible%' then continue;end if;
 if p.proname='student_preview_chat_history' then
 d:=replace(d,'m.conversation_id=p_thread and m.deleted_at is null','m.conversation_id=p_thread and m.deleted_at is null and student_preview_chat_private.stale_visible(m.conversation_id,m.created_at)');
 elsif p.proname in ('student_get_messages','student_get_messages_beta_v2') then
 d:=replace(d,'where m.conversation_id=p_conversation','where student_preview_chat_private.stale_visible(m.conversation_id,m.created_at) and m.conversation_id=p_conversation');
 d:=replace(d,'on r.id=m.reply_to','on r.id=m.reply_to and student_preview_chat_private.stale_visible(r.conversation_id,r.created_at)');
 else
 d:=replace(d,'where m.conversation_id=c.id order by','where m.conversation_id=c.id and student_preview_chat_private.stale_visible(m.conversation_id,m.created_at) order by');
 d:=replace(d,'where m.conversation_id=c.id and m.deleted_at is null order by','where m.conversation_id=c.id and m.deleted_at is null and student_preview_chat_private.stale_visible(m.conversation_id,m.created_at) order by');
 d:=replace(d,'where me.user_id=auth.uid() and not me.is_banned','where me.user_id=auth.uid() and not me.is_banned and (student_preview_chat_private.stale_visible(c.id,null) or lm.created_at is not null'||
 case when p.proname='student_preview_chat_threads' then ' or (reopened.opened_at is not null and student_preview_chat_private.stale_visible(c.id,reopened.opened_at))' else '' end||')');
 d:=replace(d,'um.deleted_at is null and um.sender_id','um.deleted_at is null and student_preview_chat_private.stale_visible(um.conversation_id,um.created_at) and um.sender_id');
 d:=replace(d,'um.sender_id<>auth.uid() and um.deleted_at is null','um.sender_id<>auth.uid() and um.deleted_at is null and student_preview_chat_private.stale_visible(um.conversation_id,um.created_at)');
 d:=replace(d,'pin.deleted_at is null then pin.id','pin.deleted_at is null and student_preview_chat_private.stale_visible(c.id,pin.created_at) then pin.id');
 d:=replace(d,'pm.deleted_at is null then pm.id','pm.deleted_at is null and student_preview_chat_private.stale_visible(c.id,pm.created_at) then pm.id');
 end if;
 if d=old then raise exception 'stale chat patch mismatch: %',p.proname;end if;execute d;
 end loop;
end $patch$;
create or replace function public.student_stale_chat_reminders_run_v1() returns integer language plpgsql security definer set search_path=pg_catalog as $$
declare days integer:=student_preview_chat_private.stale_days();r record;req uuid;sent integer:=0;
begin
 if days=0 then return 0;end if;
 if not pg_try_advisory_xact_lock(hashtext('student-stale-chat-reminders')) then return 0;end if;
 for r in
 select me.user_id,c.id conversation_id,coalesce(nullif(peer.full_name,''),nullif(peer.username,'')) peer_name,
 greatest(coalesce(me.last_read_at,me.joined_at),coalesce(pr.seen_at,me.joined_at),coalesce(re.opened_at,me.joined_at)) basis
 from public.chat_members me join public.chat_conversations c on c.id=me.conversation_id and c.kind='direct'
 join public.chat_members om on om.conversation_id=c.id and om.user_id<>me.user_id and not om.is_banned
 join public.profiles peer on peer.id=om.user_id join public.profiles self on self.id=me.user_id
 left join public.student_preview_chat_presence pr on pr.conversation_id=c.id and pr.user_id=me.user_id
 left join student_preview_chat_private.reopened_direct re on re.conversation_id=c.id and re.user_id=me.user_id
 left join student_preview_chat_private.stale_chat_state s on s.user_id=me.user_id and s.conversation_id=c.id
 where not me.is_banned and student_preview_chat_private.active(me.user_id) and student_preview_chat_private.active(om.user_id)
 and not student_preview_chat_private.blocked(me.user_id,om.user_id)
 and coalesce(peer.role,'') not in ('bot','education_bot') and coalesce(self.role,'') not in ('bot','education_bot')
 and coalesce(peer.username,'') not like 'edu_bot%' and coalesce(self.username,'') not like 'edu_bot%'
 and coalesce(nullif(peer.full_name,''),nullif(peer.username,'')) is not null
 and (select count(*) from public.chat_members cm where cm.conversation_id=c.id)=2
 and greatest(coalesce(me.last_read_at,me.joined_at),coalesce(pr.seen_at,me.joined_at),coalesce(re.opened_at,me.joined_at),coalesce(s.decision_at,me.joined_at),coalesce(s.prompted_at,me.joined_at))<=now()-make_interval(days=>days)
 and exists(select 1 from public.chat_messages m where m.conversation_id=c.id and m.deleted_at is null and m.created_at>coalesce(s.deleted_before,'epoch'::timestamptz) and m.created_at<=now()-make_interval(days=>days))
 and not exists(select 1 from public.chat_messages m where m.conversation_id=c.id and m.deleted_at is null and m.created_at>now()-make_interval(days=>days))
 order by greatest(coalesce(me.last_read_at,me.joined_at),coalesce(pr.seen_at,me.joined_at)),me.user_id,c.id limit 100
 loop
 -- At most one reminder per person per day, independent of notification retention.
 if exists(select 1 from student_preview_chat_private.stale_chat_state state where state.user_id=r.user_id and state.prompted_at>=date_trunc('day',now() at time zone 'Asia/Baghdad') at time zone 'Asia/Baghdad') then continue;end if;
 req:=gen_random_uuid();
 insert into student_preview_chat_private.stale_chat_state(user_id,conversation_id,request_id,prompted_at,prompt_basis)
 values(r.user_id,r.conversation_id,req,now(),r.basis)
 on conflict(user_id,conversation_id) do update set request_id=excluded.request_id,prompted_at=excluded.prompted_at,prompt_basis=excluded.prompt_basis;
 insert into public.notifications(user_id,type,kind,title,body,audience,is_broadcast,is_read,metadata)
 values(r.user_id,'general','stale_chat_reminder','محادثة قديمة',format('لديك محادثة مع %s لم تفتحها منذ %s يوم. هل تريد حذفها من حسابك أم إبقاءها؟',r.peer_name,greatest(1,floor(extract(epoch from (now()-r.basis))/86400)::integer)),'user',false,false,jsonb_build_object('target_type','stale_chat_request','target_id',req::text));
 sent:=sent+1;
 end loop;
 return sent;
end $$;
revoke all on function public.student_stale_chat_reminders_run_v1() from public,anon,authenticated;
create or replace function public.student_stale_chat_decide_v1(p_request uuid,p_delete boolean) returns text language plpgsql security definer set search_path=pg_catalog as $$
declare s student_preview_chat_private.stale_chat_state%rowtype;uid uuid:=auth.uid();basis timestamptz;peer uuid;d integer;both_cutoff timestamptz;
begin
 if uid is null or p_delete is null then raise exception 'invalid_request' using errcode='42501';end if;
 select * into s from student_preview_chat_private.stale_chat_state where request_id=p_request and user_id=uid;
 if not found then return 'expired';end if;
 perform pg_advisory_xact_lock(hashtextextended(s.conversation_id::text,0));
 select * into s from student_preview_chat_private.stale_chat_state where request_id=p_request and user_id=uid for update;
 if not found then return 'expired';end if;
 select greatest(coalesce(me.last_read_at,me.joined_at),coalesce(pr.seen_at,me.joined_at),coalesce(re.opened_at,me.joined_at)),om.user_id into basis,peer
 from public.chat_members me join public.chat_conversations c on c.id=me.conversation_id and c.kind='direct'
 join public.chat_members om on om.conversation_id=c.id and om.user_id<>uid and not om.is_banned
 left join public.student_preview_chat_presence pr on pr.conversation_id=c.id and pr.user_id=uid
 left join student_preview_chat_private.reopened_direct re on re.conversation_id=c.id and re.user_id=uid
 where c.id=s.conversation_id and me.user_id=uid and not me.is_banned and (select count(*) from public.chat_members cm where cm.conversation_id=c.id)=2;
 d:=student_preview_chat_private.stale_days();
 if not found or d=0 or s.prompted_at<now()-interval '2 days' or basis>s.prompt_basis or not student_preview_chat_private.active(uid) or not student_preview_chat_private.active(peer) or student_preview_chat_private.blocked(uid,peer)
 or exists(select 1 from public.chat_messages m where m.conversation_id=s.conversation_id and m.deleted_at is null and m.created_at>s.prompted_at)
 then p_delete:=false;d:=0;end if;
 update student_preview_chat_private.stale_chat_state set request_id=null,decision_at=now(),deleted_before=case when p_delete then greatest(coalesce(deleted_before,'epoch'::timestamptz),s.prompted_at) else deleted_before end where user_id=uid and conversation_id=s.conversation_id;
 delete from public.notifications where user_id=uid and kind='stale_chat_reminder' and metadata->>'target_id'=p_request::text;
 if p_delete then
  -- No unilateral physical removal. Only unreferenced plain text rows with both confirmed cutoffs.
  select least(s.prompted_at,st.deleted_before) into both_cutoff from student_preview_chat_private.stale_chat_state st where st.user_id=peer and st.conversation_id=s.conversation_id and st.deleted_before is not null;
  if both_cutoff is not null then
   delete from public.chat_messages m where m.conversation_id=s.conversation_id and m.created_at<=both_cutoff and m.message_type='text' and m.media_url is null and m.reply_to is null and m.forwarded_from is null
   and not exists(select 1 from public.chat_messages refs where refs.reply_to=m.id or refs.forwarded_from=m.id)
   and not exists(select 1 from public.chat_conversations c where c.pinned_message_id=m.id)
   and not exists(select 1 from student_preview_send_private.operations o where o.message_id=m.id);
  end if;
 end if;
 return case when d=0 then 'expired' when p_delete then 'deleted' else 'kept' end;
end $$;
revoke all on function public.student_stale_chat_decide_v1(uuid,boolean) from public,anon;
grant execute on function public.student_stale_chat_decide_v1(uuid,boolean) to authenticated;
select cron.schedule('student-stale-chat-reminders','15 6 * * *','select public.student_stale_chat_reminders_run_v1()');
