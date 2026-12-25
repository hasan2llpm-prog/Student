-- Preserve existing notification/send semantics while making retries of one tap idempotent.
create schema student_preview_send_private;
revoke all on schema student_preview_send_private from public,anon,authenticated;
create table student_preview_send_private.operations(user_id uuid not null references auth.users(id) on delete cascade,operation_id uuid not null,conversation_id uuid not null,message_id uuid not null references public.chat_messages(id) on delete cascade,request_hash text not null,created_at timestamptz not null default now(),primary key(user_id,operation_id));
alter table student_preview_send_private.operations enable row level security;
create function public.student_preview_send_text_v1(p_conversation uuid,p_body text,p_reply_to uuid,p_operation uuid) returns uuid language plpgsql security definer set search_path='' as $$declare me uuid:=auth.uid();old student_preview_send_private.operations%rowtype;h text;mid uuid;begin
 if me is null or p_operation is null or not public.student_beta_chat_can_interact(p_conversation) then raise exception 'not_chat_member' using errcode='42501';end if;
 h:=md5(jsonb_build_array(p_conversation,trim(coalesce(p_body,'')),p_reply_to)::text);perform pg_advisory_xact_lock(hashtextextended(me::text||':'||p_operation::text,0));
 select * into old from student_preview_send_private.operations where user_id=me and operation_id=p_operation;
 if found then if old.request_hash<>h then raise exception 'operation_conflict';end if;return old.message_id;end if;
 mid:=public.student_send_text_chat_beta_v1(p_conversation,p_body,p_reply_to);
 insert into student_preview_send_private.operations(user_id,operation_id,conversation_id,message_id,request_hash) values(me,p_operation,p_conversation,mid,h);
 return mid;
end$$;
revoke all on function public.student_preview_send_text_v1(uuid,text,uuid,uuid) from public,anon;
grant execute on function public.student_preview_send_text_v1(uuid,text,uuid,uuid) to authenticated;
