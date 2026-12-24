-- Word Duel only: re-check live mutual-friend eligibility when polling/retrying/responding.
-- No changes to time, question generator, score, transport, wallet, or voice/study rooms.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
CREATE OR REPLACE FUNCTION student_duel_private.expire_for(uid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
 if not student_duel_private.feature_enabled() then
   update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp()
   where uid in (inviter_id,invitee_id) and status in ('pending','active');
   return;
 end if;
 update public.student_word_duels_beta_v1
 set status=case when status='pending' then 'expired' else 'finished' end,updated_at=clock_timestamp()
 where uid in (inviter_id,invitee_id) and
   ((status='pending' and invite_expires_at<=clock_timestamp()) or
    (status='active' and ends_at<=clock_timestamp()));
 -- A newly invalidated mutual friendship or block cancels any still-live duel.
 update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp()
 where uid in (inviter_id,invitee_id) and status in ('pending','active')
  and not student_duel_private.pair_allowed(inviter_id,invitee_id);
end $function$
;
CREATE OR REPLACE FUNCTION student_duel_private.state(p_duel uuid, uid uuid, include_question boolean, p_last_correct boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 select jsonb_build_object(
 'id',d.id,'status',d.status,'inviter_id',d.inviter_id,'invitee_id',d.invitee_id,
 'inviter_name',coalesce(i.full_name,i.username,''),'invitee_name',coalesce(e.full_name,e.username,''),
 'inviter_username',coalesce(i.username,''),'invitee_username',coalesce(e.username,''),
 'inviter_score',d.inviter_score,'invitee_score',d.invitee_score,'server_now',statement_timestamp(),
 'my_answered',(select count(*) from student_duel_private.answers a where a.duel_id=d.id and a.player_id=uid),
 'starts_at',d.starts_at,'ends_at',d.ends_at,'invite_expires_at',d.invite_expires_at,
 'last_correct',p_last_correct,
 'question',case when include_question and student_duel_private.feature_enabled() and d.status='active' and statement_timestamp()>=d.starts_at and statement_timestamp()<d.ends_at
    and student_duel_private.pair_allowed(d.inviter_id,d.invitee_id)
    then (select jsonb_build_object('position',q.position,'prompt',q.prompt,'choices',q.choices)
      from student_duel_private.questions q where q.duel_id=d.id
      and q.position=1+(select count(*) from student_duel_private.answers a where a.duel_id=d.id and a.player_id=uid)) else null end
 )
 from public.student_word_duels_beta_v1 d
 join public.profiles i on i.id=d.inviter_id join public.profiles e on e.id=d.invitee_id
 where d.id=p_duel and uid is not null and uid in (d.inviter_id,d.invitee_id)
$function$
;
CREATE OR REPLACE FUNCTION public.student_duel_respond_beta_v1(p_duel uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare uid uuid:=auth.uid(); d public.student_word_duels_beta_v1%rowtype; start_time timestamptz; enabled boolean:=true;
begin
 if p_action='accept' then enabled:=student_duel_private.feature_lock_enabled(); end if;
 select * into d from public.student_word_duels_beta_v1 where id=p_duel and uid in (inviter_id,invitee_id) for update;
 if not found then raise exception 'duel_not_participant' using errcode='42501'; end if;
 if p_action in ('accept','decline') and uid<>d.invitee_id then raise exception 'duel_not_invitee'; end if;
 if p_action='cancel' and uid<>d.inviter_id then raise exception 'duel_not_inviter'; end if;
 if p_action not in ('accept','decline','cancel') or p_action is null then raise exception 'duel_invalid_action'; end if;
 if d.status<>'pending' then return student_duel_private.state(p_duel,uid,true); end if;
 if d.invite_expires_at<=clock_timestamp() then
    update public.student_word_duels_beta_v1 set status='expired',updated_at=clock_timestamp() where id=p_duel;
 elsif p_action='accept' and not enabled then
    update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp() where id=p_duel;
 elsif p_action='accept' then
    if not student_duel_private.pair_allowed(d.inviter_id,d.invitee_id) then
       update public.student_word_duels_beta_v1 set status='cancelled',updated_at=clock_timestamp() where id=p_duel;
       return student_duel_private.state(p_duel,uid,false);
    end if;
    perform student_duel_private.create_questions(p_duel);
    start_time:=clock_timestamp()+interval '4 seconds';
    update public.student_word_duels_beta_v1 set status='active',starts_at=start_time,
      ends_at=start_time+interval '60 seconds',updated_at=clock_timestamp() where id=p_duel;
 else
    update public.student_word_duels_beta_v1 set status=case p_action when 'decline' then 'declined' else 'cancelled' end,
      updated_at=clock_timestamp() where id=p_duel;
 end if;
 return student_duel_private.state(p_duel,uid,true);
end $function$
;
commit;
