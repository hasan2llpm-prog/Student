begin;
set local lock_timeout='3s';
create or replace function public.student_study_rooms_list_beta(p_query text default '',p_limit int default 80)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) from (
 select r.id,r.title,r.description,r.owner_id,coalesce(p.full_name,'مستخدم') owner_name,p.avatar_url owner_avatar_url,
    (select count(*)::int from public.student_voice_room_members m where m.room_id=r.id
      and (not r.study_room_beta or student_study_private.live_member(r.id,m.user_id))) member_count,
    r.capacity,r.is_locked,r.is_active,r.created_at,r.unlocked_mics,r.study_room_beta,r.expires_at,
    coalesce(nullif(r.custom_background_url,''),b.image_url) background_url,
    exists(select 1 from public.student_voice_room_saved s where s.room_id=r.id and s.user_id=auth.uid()) is_saved
 from public.student_voice_rooms r left join public.profiles p on p.id=r.owner_id
 left join public.student_voice_room_backgrounds b on b.id=r.background_id
 where auth.uid() is not null and r.is_active and r.study_room_beta and r.expires_at>now()
    and (coalesce(p_query,'')='' or r.title ilike '%'||left(p_query,80)||'%' or r.description ilike '%'||left(p_query,80)||'%')
 order by r.created_at desc limit greatest(1,least(coalesce(p_limit,80),200))
 ) x;
$$;
do $$ begin
 if not exists(select 1 from student_study_private.production_worker_state where id and last_probe_at is not null and last_health_at>clock_timestamp()-interval '4 minutes') then
 raise exception 'study provider probe and reconciler must be healthy before enabling';
 end if;
 update public.student_voice_room_settings set creation_price_diamonds=0,updated_at=now() where id=1;
 if not found then raise exception 'rooms settings missing'; end if;
 update public.student_beta_feature_controls_v1 set availability='ACTIVE',custom_message='',launch_at=null,updated_at=clock_timestamp() where feature_key='rooms' and scope='beta';
 if not found then raise exception 'rooms control missing'; end if;
end $$;
select cron.schedule('student-study-production-audio-reconcile','* * * * *','select student_study_private.call_production_worker(''reconcile'');');
commit;