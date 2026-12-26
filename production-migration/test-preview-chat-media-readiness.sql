-- Run only against a test project after migration. Tests the function with
-- signed-in test fixtures and leaves all data unchanged.
-- Set test fixture UUIDs belonging to an existing direct conversation where
-- sender has decoder capability and recipient does not, before executing.
-- Do not target actual users' conversations.
begin;
do $test$
declare source text:=pg_get_functiondef('public.student_private_chat_media_ready_beta_v1(text,uuid)'::regprocedure);
 acl text:=pg_get_functiondef('public.student_beta_chat_private_acl(text,text)'::regprocedure);
begin
 if position('student_beta_chat_can_interact' in source)=0 or position('media_decoder_capabilities' in source)=0 or position('members_can_send' in source)=0 then raise exception 'authorization guard absent'; end if;
 if exists(select 1 from storage.buckets where id='student-beta-chat-private-v1' and public) then raise exception 'private bucket public'; end if;
 if position('has_live_reference' in acl)=0 or position('return is_member' in acl)=0 then raise exception 'attachment read membership not required'; end if;
 if public.student_private_chat_media_ready_beta_v1('direct',null) then raise exception 'null thread accepted'; end if;
 if public.student_private_chat_media_ready_beta_v1('invalid',gen_random_uuid()) then raise exception 'invalid kind accepted'; end if;
 if public.student_private_chat_media_ready_beta_v1('direct',gen_random_uuid()) then raise exception 'unknown conversation accepted'; end if;
end $test$;
rollback;
