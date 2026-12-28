create schema if not exists student_login_private;
revoke all on schema student_login_private from public, anon, authenticated;
grant usage on schema student_login_private to service_role;
create table if not exists student_login_private.attempt_windows(
 key text not null, bucket bigint not null, attempts integer not null default 1,
 primary key(key,bucket)
);
alter table student_login_private.attempt_windows enable row level security;
revoke all on table student_login_private.attempt_windows from public,anon,authenticated;
create index if not exists student_login_windows_bucket on student_login_private.attempt_windows(bucket);
create or replace function student_login_private.prepare_username(p_username text,p_ip_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare bucket_now bigint:=floor(extract(epoch from clock_timestamp())/300); n integer; target_email text; ip_key text; user_key text;
begin
 if p_username is null or p_username !~ '^[a-z0-9_.]{1,64}$' or p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then return jsonb_build_object('allowed',false);end if;
 ip_key:='ip:'||p_ip_hash; user_key:='user:'||pg_catalog.md5(p_username);
 insert into student_login_private.attempt_windows as w(key,bucket,attempts) values(ip_key,bucket_now,1)
 on conflict(key,bucket) do update set attempts=least(w.attempts+1,1000) returning attempts into n;
 if n>50 then return jsonb_build_object('allowed',false);end if;
 insert into student_login_private.attempt_windows as w(key,bucket,attempts) values(user_key,bucket_now,1)
 on conflict(key,bucket) do update set attempts=least(w.attempts+1,1000) returning attempts into n;
 if n>10 then return jsonb_build_object('allowed',false);end if;
 delete from student_login_private.attempt_windows where (key,bucket) in(select w.key,w.bucket from student_login_private.attempt_windows w where w.bucket<bucket_now-12 limit 100);
 select u.email into target_email from public.profiles p join auth.users u on u.id=p.id where lower(p.username)=p_username and (u.banned_until is null or u.banned_until<=now());
 return jsonb_build_object('allowed',true,'email',target_email);
end $$;
revoke all on function student_login_private.prepare_username(text,text) from public,anon,authenticated;
grant execute on function student_login_private.prepare_username(text,text) to service_role;
create or replace function public.student_username_login_prepare_v1(p_username text,p_ip_hash text)
returns jsonb language sql security invoker set search_path='' as $$select student_login_private.prepare_username(p_username,p_ip_hash)$$;
revoke all on function public.student_username_login_prepare_v1(text,text) from public,anon,authenticated;
grant execute on function public.student_username_login_prepare_v1(text,text) to service_role;
