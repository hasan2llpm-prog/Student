begin;
set local lock_timeout='3s';
-- v2.11.0 clients use the quote-aware, four-hour RPC. Retain legacy helper for the
-- SECURITY DEFINER implementation; prevent direct client creation of unlimited-lifetime rooms.
revoke execute on function public.student_voice_room_create_v24(text,text) from public,anon,authenticated;
commit;