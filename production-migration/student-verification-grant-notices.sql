-- Direct, one-off achievement notification only. No update announcement or broadcast.
create unique index if not exists student_verification_grant_notice_once
on public.notifications((metadata->>'verification_grant_key'))
where kind='verification_granted' and metadata ? 'verification_grant_key';

-- Keep both legacy hooks untouched for other categories, but dispatch each
-- verification notice through the primary hook only.
do $$
declare d text;
begin
 select pg_get_triggerdef(oid) into d from pg_trigger where tgrelid='public.notifications'::regclass and tgname='student_notifications_send_push';
 if d is not null and position('verification_granted' in d)=0 and position('new.kind IS DISTINCT FROM ''game_invite''::text' in d)>0 then
  d:=replace(d,'CREATE TRIGGER ','CREATE OR REPLACE TRIGGER ');
  d:=replace(d,'new.kind IS DISTINCT FROM ''game_invite''::text','new.kind IS DISTINCT FROM ''game_invite''::text AND new.kind IS DISTINCT FROM ''verification_granted''::text');
  execute d;
 end if;
end $$;
create or replace function student_preview_admin_private.send_verification_grant_notice(p_user uuid,p_actor uuid,p_time timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare k text:=p_user::text||':'||coalesce(extract(epoch from p_time)::text,'legacy');
begin
 if p_user is null or p_user=p_actor then return;end if;
 insert into public.notifications(user_id,actor_id,type,kind,title,body,audience,is_broadcast,is_read,reference_type,reference_id,metadata)
 values(p_user,p_actor,'general','verification_granted','منحك المدير توثيقاً','تهانينا! تمت إضافة شارة التوثيق الزرقاء إلى حسابك في Student.','user',false,false,'profile',p_user,jsonb_build_object('target_type','profile','target_id',p_user::text,'verification_grant_key',k))
 on conflict do nothing;
end $$;
create or replace function student_preview_admin_private.on_verification_grant_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.is_verified is true and old.is_verified is distinct from true and new.verification_source='admin'
 and lower(coalesce(new.role,'')) not in ('admin','owner') and not exists(select 1 from public.admin_users a where a.user_id=new.id) then
  perform student_preview_admin_private.send_verification_grant_notice(new.id,auth.uid(),new.verified_at);
 end if;
 return new;
exception when others then
 -- A notification transport/storage failure must not roll back a valid grant.
 raise warning 'Student verification notification failed: %',SQLSTATE;return new;
end $$;
create or replace trigger student_verification_grant_notice after update of is_verified on public.profiles
for each row execute function student_preview_admin_private.on_verification_grant_notice();
revoke all on function student_preview_admin_private.send_verification_grant_notice(uuid,uuid,timestamptz),student_preview_admin_private.on_verification_grant_notice() from public,anon,authenticated;
-- Backfill genuine manually verified accounts just once. Already notified
-- grants (including the most recent explicit send) are automatically skipped.
do $$
declare r record; actor uuid;
begin
 select case when count(*)=1 then (array_agg(a.user_id))[1] end into actor from public.admin_users a where a.role='admin';
 for r in select p.id,p.verified_at from public.profiles p where p.is_verified is true and p.verification_source='admin'
  and lower(coalesce(p.role,'')) not in ('admin','owner') and not exists(select 1 from public.admin_users a where a.user_id=p.id)
 loop
  perform student_preview_admin_private.send_verification_grant_notice(r.id,actor,r.verified_at);
 end loop;
end $$;
