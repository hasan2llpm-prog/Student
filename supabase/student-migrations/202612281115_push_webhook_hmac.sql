-- Rotate the stale database webhook to a dedicated server-side HMAC credential.
-- No service-role JWT is stored in webhook arguments or exposed to clients.
create table if not exists student_push_private.webhook_secret (
 singleton boolean primary key default true check(singleton),
 secret bytea not null check(octet_length(secret)=32)
);
alter table student_push_private.webhook_secret enable row level security;
revoke all on student_push_private.webhook_secret from public,anon,authenticated,service_role;
insert into student_push_private.webhook_secret(singleton,secret)
values(true,extensions.gen_random_bytes(32)) on conflict(singleton) do nothing;
create table if not exists student_push_private.webhook_claims (
 notice_id uuid primary key, signed_at timestamptz not null default now()
);
alter table student_push_private.webhook_claims enable row level security;
revoke all on student_push_private.webhook_claims from public,anon,authenticated,service_role;
create or replace function student_push_private.verify_webhook(p_notice uuid,p_timestamp text,p_signature text)
returns boolean language plpgsql security definer set search_path='' as $$
declare key_bytes bytea; expected text; seconds bigint;
begin
 if coalesce(auth.role(),'')<>'service_role' or p_notice is null or coalesce(p_timestamp,'') !~ '^[0-9]{10}$' or coalesce(p_signature,'') !~ '^[0-9a-f]{64}$' then return false;end if;
 seconds:=p_timestamp::bigint;
 if abs(extract(epoch from clock_timestamp())-seconds)>300 then return false;end if;
 select secret into key_bytes from student_push_private.webhook_secret where singleton;
 if key_bytes is null then return false;end if;
 expected:=encode(extensions.hmac(convert_to(p_timestamp||':'||p_notice::text,'UTF8'),key_bytes,'sha256'),'hex');
 if expected is distinct from p_signature then return false;end if;
 -- Prevent replays of a successfully authenticated notification request.
 delete from student_push_private.webhook_claims where signed_at<now()-interval '1 day';
 insert into student_push_private.webhook_claims(notice_id) values(p_notice) on conflict do nothing;
 return found;
end $$;
revoke all on function student_push_private.verify_webhook(uuid,text,text) from public,anon,authenticated;
grant execute on function student_push_private.verify_webhook(uuid,text,text) to service_role;
create or replace function public.student_push_webhook_verify_v1(p_notice uuid,p_timestamp text,p_signature text)
returns boolean language sql security invoker set search_path='' as $$
 select student_push_private.verify_webhook(p_notice,p_timestamp,p_signature)
$$;
revoke all on function public.student_push_webhook_verify_v1(uuid,text,text) from public,anon,authenticated;
grant execute on function public.student_push_webhook_verify_v1(uuid,text,text) to service_role;

create or replace function student_push_private.dispatch_webhook()
returns trigger language plpgsql security definer set search_path='' as $$
declare key_bytes bytea; ts text:=floor(extract(epoch from clock_timestamp()))::bigint::text;sig text;
begin
 select secret into key_bytes from student_push_private.webhook_secret where singleton;
 if key_bytes is null then return new;end if;
 sig:=encode(extensions.hmac(convert_to(ts||':'||new.id::text,'UTF8'),key_bytes,'sha256'),'hex');
 perform net.http_post(url:='https://mlcbixsyizsuxxfjwrym.supabase.co/functions/v1/send-push',
  headers:=jsonb_build_object('Content-Type','application/json','x-student-push-ts',ts,'x-student-push-signature',sig),
  body:=jsonb_build_object('type','INSERT','schema','public','table','notifications','record',jsonb_build_object('id',new.id)),timeout_milliseconds:=5000);
 return new;
end $$;
revoke all on function student_push_private.dispatch_webhook() from public,anon,authenticated,service_role;
drop trigger if exists "notifications-to-push" on public.notifications;
create trigger "notifications-to-push" after insert on public.notifications for each row execute function student_push_private.dispatch_webhook();
