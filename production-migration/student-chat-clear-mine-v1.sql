CREATE OR REPLACE FUNCTION public.student_preview_chat_clear_mine_v1(p_thread uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE uid uuid:=auth.uid(); k text; t timestamptz;
BEGIN
 IF uid IS NULL OR NOT student_preview_chat_private.active(uid) THEN RAISE EXCEPTION 'not_direct_member' USING errcode='42501'; END IF;
 k:=student_preview_chat_private.lock_thread(p_thread);
 IF k IS DISTINCT FROM 'direct' OR student_preview_chat_private.member_role(p_thread,uid) IS NULL OR (SELECT count(*) FROM public.chat_members WHERE conversation_id=p_thread)<>2 THEN RAISE EXCEPTION 'not_direct_member' USING errcode='42501'; END IF;
 t:=clock_timestamp();
 INSERT INTO student_preview_chat_private.stale_chat_state(user_id,conversation_id,decision_at,deleted_before)
 VALUES(uid,p_thread,t,t)
 ON CONFLICT(user_id,conversation_id) DO UPDATE SET request_id=NULL,decision_at=excluded.decision_at,deleted_before=greatest(coalesce(student_preview_chat_private.stale_chat_state.deleted_before,'epoch'::timestamptz),excluded.deleted_before);
END
$function$;
REVOKE ALL ON FUNCTION public.student_preview_chat_clear_mine_v1(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.student_preview_chat_clear_mine_v1(uuid) TO authenticated;
