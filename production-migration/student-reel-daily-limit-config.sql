begin;
alter table student_reels_v2_private.ik_limits add column if not exists daily_user_limit int not null default 5 check(daily_user_limit between 0 and 100);
-- Retain quota, ownership, storage, idempotency and all validation; adjust only the account daily video cap.
CREATE OR REPLACE FUNCTION public.student_reel_v2_reserve(p_user_id uuid, p_request_id uuid, p_title text, p_description text, p_mime text, p_video_bytes bigint, p_thumbnail_bytes bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r student_reels_v2_private.reels%rowtype;i uuid:=gen_random_uuid();prefix text;ext text;used bigint;
begin
 if not student_reels_v2_private.enabled() or not student_reels_v2_private.eligible(p_user_id) or p_request_id is null then raise exception 'reel_unavailable';end if;
 if coalesce(char_length(btrim(p_title)),0) not between 1 and 100 or char_length(coalesce(p_description,''))>500 or p_mime is null or p_mime not in ('video/mp4','video/webm') or coalesce(p_video_bytes,0) not between 1 and 20971520 or coalesce(p_thumbnail_bytes,0) not between 1 and 524288 then raise exception 'reel_invalid';end if;
 if not exists(select 1 from public.profiles where id=p_user_id and account_status='public') then raise exception 'reel_public_profile_required';end if;
 perform pg_advisory_xact_lock(117298723);
 select * into r from student_reels_v2_private.reels where user_id=p_user_id and request_id=p_request_id;
 if found then
 if r.title<>btrim(p_title) or r.description<>coalesce(p_description,'') or r.mime<>p_mime or r.video_bytes<>p_video_bytes or r.thumbnail_bytes<>p_thumbnail_bytes then raise exception 'reel_request_conflict';end if;
 if r.state='deleted' or (r.state in ('pending','verifying') and r.expires_at<=now()) then raise exception 'reel_expired';end if;
 return student_reels_v2_private.upload_json(r);end if;
 if not public.student_is_admin(p_user_id) then
  if (select count(*) from student_reels_v2_private.reels where user_id=p_user_id and created_at>now()-interval '24h' and (published_at is not null or (state in ('pending','verifying') and expires_at>now())))>=coalesce((select daily_user_limit from student_reels_v2_private.ik_limits where singleton),5) then raise exception 'reel_daily_limit';end if;
  if (select count(*) from student_reels_v2_private.reels where user_id=p_user_id and created_at>now()-interval '24h')>=greatest(20,coalesce((select daily_user_limit from student_reels_v2_private.ik_limits where singleton),5)*4) then raise exception 'reel_attempt_limit';end if;
 end if;
 if (select count(*) from student_reels_v2_private.reels where created_at>now()-interval '24h')>=100 then raise exception 'reel_global_daily_limit';end if;
 select coalesce(sum((video_bytes+thumbnail_bytes)*case when staging_cleaned then 1 else 2 end),0) into used from student_reels_v2_private.reels where not all_cleaned;
 if used+2*(p_video_bytes+p_thumbnail_bytes)>6000000000 then raise exception 'reel_storage_full';end if;
 prefix:='student-reels-v2/'||i::text||'/';ext:=case p_mime when 'video/mp4' then '.mp4' else '.webm' end;
 insert into student_reels_v2_private.reels(id,user_id,request_id,title,description,mime,video_bytes,thumbnail_bytes,video_key,thumbnail_key,final_video_key,final_thumbnail_key)
 values(i,p_user_id,p_request_id,btrim(p_title),coalesce(p_description,''),p_mime,p_video_bytes,p_thumbnail_bytes,prefix||'staging-video'||ext,prefix||'staging-thumb.jpg',prefix||'video'||ext,prefix||'thumb.jpg') returning * into r;
 return student_reels_v2_private.upload_json(r);
end $function$;

create or replace function public.student_reel_v2_ik_admin_limits() returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('content');
 return jsonb_build_object('monthly_upload_limit',(select monthly_upload_limit from student_reels_v2_private.ik_limits where singleton),
 'daily_user_limit',(select daily_user_limit from student_reels_v2_private.ik_limits where singleton),
 'month_reserved',(select count(*) from student_reels_v2_private.reels where created_at>=date_trunc('month',now() at time zone 'UTC') at time zone 'UTC'),
 'reserved_bytes',(select coalesce(sum(video_bytes+thumbnail_bytes),0) from student_reels_v2_private.reels where not all_cleaned));
end $$;
create or replace function public.student_reel_v2_ik_admin_set_daily_limit(p_limit integer) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('content');
 if p_limit is null or p_limit not between 0 and 100 then raise exception 'reel_invalid_limit';end if;
 perform pg_advisory_xact_lock(117298723);
 update student_reels_v2_private.ik_limits set daily_user_limit=p_limit where singleton;
 perform student_preview_admin_private.audit('set_imagekit_reel_daily_limit','student_media','reels',jsonb_build_object('daily_user_limit',p_limit));
 return public.student_reel_v2_ik_admin_limits();
end $$;
revoke all on function public.student_reel_v2_ik_admin_set_daily_limit(integer) from public,anon,authenticated;
grant execute on function public.student_reel_v2_ik_admin_set_daily_limit(integer) to authenticated;
commit;
