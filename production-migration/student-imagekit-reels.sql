-- Additive: preserves existing legacy reels and leaves educational_reels hidden until rollout.
create table if not exists student_reels_v2_private.ik_limits(
 singleton boolean primary key default true check(singleton),
 monthly_upload_limit integer not null default 100 check(monthly_upload_limit between 0 and 100)
);
insert into student_reels_v2_private.ik_limits values(true,100) on conflict do nothing;
alter table student_reels_v2_private.ik_limits enable row level security;
revoke all on table student_reels_v2_private.ik_limits from public,anon,authenticated;
create or replace function public.student_reel_v2_ik_reserve(p_user_id uuid,p_request_id uuid,p_title text,p_description text,p_mime text,p_video_bytes bigint,p_thumbnail_bytes bigint) returns jsonb language plpgsql security definer set search_path='' as $$
declare used bigint;
begin
 if coalesce(p_video_bytes,0) not between 1 and 3145728 or coalesce(p_thumbnail_bytes,0) not between 1 and 131072 or p_mime is distinct from 'video/mp4' then raise exception 'reel_invalid_media';end if;
 perform pg_advisory_xact_lock(117298723);
 if not exists(select 1 from student_reels_v2_private.reels where user_id=p_user_id and request_id=p_request_id) then
  if (select count(*) from student_reels_v2_private.reels where created_at>=date_trunc('month',now() at time zone 'UTC') at time zone 'UTC')>=(select monthly_upload_limit from student_reels_v2_private.ik_limits where singleton) then raise exception 'reel_monthly_limit';end if;
  select coalesce(sum(video_bytes+thumbnail_bytes),0) into used from student_reels_v2_private.reels where not all_cleaned;
  if used+p_video_bytes+p_thumbnail_bytes>1500000000 then raise exception 'reel_storage_full';end if;
 end if;
 return public.student_reel_v2_reserve(p_user_id,p_request_id,p_title,p_description,p_mime,p_video_bytes,p_thumbnail_bytes);
end $$;
create or replace function public.student_reel_v2_ik_finalize(p_user_id uuid,p_id uuid,p_duration_seconds numeric,p_width int,p_height int,p_video_bytes bigint,p_thumbnail_bytes bigint) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 update student_reels_v2_private.reels set state='verifying' where id=p_id and user_id=p_user_id and state='pending' and expires_at>now();
 result:=public.student_reel_v2_finalize(p_user_id,p_id,p_duration_seconds,p_width,p_height,p_video_bytes,p_thumbnail_bytes);
 -- ImageKit direct-upload tokens deny overwrites; published asset is the validated immutable file.
 update student_reels_v2_private.reels set staging_cleaned=true where id=p_id and user_id=p_user_id and state='ready';
 return result;
end $$;
revoke all on function public.student_reel_v2_ik_reserve(uuid,uuid,text,text,text,bigint,bigint),public.student_reel_v2_ik_finalize(uuid,uuid,numeric,int,int,bigint,bigint) from public,anon,authenticated;
grant execute on function public.student_reel_v2_ik_reserve(uuid,uuid,text,text,text,bigint,bigint),public.student_reel_v2_ik_finalize(uuid,uuid,numeric,int,int,bigint,bigint) to service_role;

create or replace function public.student_reel_v2_ik_admin_limits() returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('content');
 return jsonb_build_object('monthly_upload_limit',(select monthly_upload_limit from student_reels_v2_private.ik_limits where singleton),
 'month_reserved',(select count(*) from student_reels_v2_private.reels where created_at>=date_trunc('month',now() at time zone 'UTC') at time zone 'UTC'),
 'reserved_bytes',(select coalesce(sum(video_bytes+thumbnail_bytes),0) from student_reels_v2_private.reels where not all_cleaned));
end $$;
create or replace function public.student_reel_v2_ik_admin_set_limit(p_limit integer) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform student_preview_admin_private.require('content');
 if p_limit is null or p_limit not between 0 and 100 then raise exception 'reel_invalid_limit';end if;
 perform pg_advisory_xact_lock(117298723);
 update student_reels_v2_private.ik_limits set monthly_upload_limit=p_limit where singleton;
 perform student_preview_admin_private.audit('set_imagekit_reel_limit','student_media','reels',jsonb_build_object('monthly_upload_limit',p_limit));
 return public.student_reel_v2_ik_admin_limits();
end $$;
revoke all on function public.student_reel_v2_ik_admin_limits(),public.student_reel_v2_ik_admin_set_limit(integer) from public,anon,authenticated;
grant execute on function public.student_reel_v2_ik_admin_limits(),public.student_reel_v2_ik_admin_set_limit(integer) to authenticated;
